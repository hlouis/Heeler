// What the Helper keeps for Usage reads. A user service does not start with the
// core's environment, so it reads the named variables from the core process at
// the pid `server.status` reported, on every connection (ADR 0033). A core that
// launchd started has launchd's bare PATH while its Terminals' login shells find
// the programs, so the record takes PATH from a running Agent whose PATH finds
// more of them. It never logs a value.

import { homedir, userInfo } from "node:os";

import { REX_SESSION } from "../rex/socket.js";
import { noteAgentDirectory } from "../shared/usage/agent-directories.js";
import { readProcessEnvironment } from "../shared/usage/process-environment.js";
import { ACCOUNT_PROGRAMS } from "../shared/usage/programs.js";
import { agySearchPath, ENVIRONMENT_NAMES, executableOnPath, writeUsageRuntime } from "../shared/usage/runtime-record.js";
import { accountAgentOf } from "./account-agent.js";
import { helperStateDirectory, rexRuntimeDirectory, sessionRuntimeDirectory, tmuxRuntimeDirectory } from "./layout.js";
import { readTmuxGlobalEnvironment } from "./tmux-environment.js";

const READ_TIME_LIMIT_MS = 3000;
// What can put an Agent in a Terminal the inventory already holds.
const AGENT_EVENTS = new Set(["created", "restarted", "foreground", "status"]);

const PROGRAMS_ON_PATH = [
  (environment) => executableOnPath("claude", environment.PATH),
  (environment) => executableOnPath("codex", environment.PATH),
  (environment) => executableOnPath("agy", agySearchPath(environment)),
];

/** How many of Claude Code, Codex and Antigravity CLI `environment` finds. */
function programsFound(environment) {
  return PROGRAMS_ON_PATH.filter((find) => find(environment) !== null).length;
}

/** A listener for `followCoreSession`, recording under the Helper's `directory`. */
export function usageListener({ directory, log = () => {} }) {
  const currentPid = new Map();
  // Per session: the core's environment as recorded, how many programs its PATH
  // finds, and the Agent pids already read.
  const records = new Map();
  const say = (session, line) => log(`core session ${JSON.stringify(session)}: ${line}`);

  const write = (session, environment) => writeUsageRuntime(environment, {
    configDir: sessionRuntimeDirectory(directory, session),
    stateDir: helperStateDirectory(directory),
    node: process.execPath,
    herdr: null,
  });

  const recordCore = async (session, pid) => {
    const environment = await readProcessEnvironment(pid, ENVIRONMENT_NAMES, Date.now() + READ_TIME_LIMIT_MS);
    // A newer connection's read decides.
    if (currentPid.get(session) !== pid) return;
    if (typeof environment?.HOME !== "string") {
      say(session, `cannot read the environment of core pid ${pid}, so Usage keeps its last record`);
      return;
    }
    write(session, environment);
    records.set(session, { pid, environment, found: programsFound(environment), read: new Set() });
    say(session, `recorded the Usage environment of core pid ${pid}`);
  };

  // Only PATH comes from an Agent: one started with a Launch Preset Account
  // carries that Account's directory, which is not the Host's default.
  const recordAgentPaths = async (session, pids) => {
    for (const pid of pids) {
      const record = records.get(session);
      if (record === undefined || record.found === PROGRAMS_ON_PATH.length) return;
      if (record.read.has(pid)) continue;
      record.read.add(pid);
      const agent = await readProcessEnvironment(pid, ["PATH"], Date.now() + READ_TIME_LIMIT_MS);
      if (records.get(session) !== record) return;
      if (typeof agent?.PATH !== "string") continue;
      const environment = { ...record.environment, PATH: agent.PATH };
      const found = programsFound(environment);
      if (found <= record.found) continue;
      write(session, environment);
      Object.assign(record, { environment, found });
      say(session, `recorded the PATH of Agent pid ${pid}, which finds more programs than core pid ${record.pid}'s`);
    }
  };

  // One at a time, so the core's record is in place before an Agent's PATH joins it.
  let recording = Promise.resolve();
  const scheduleAgentPaths = (session, terminals) => {
    const pids = terminals.map((terminal) => accountAgentOf(terminal)?.pid).filter((pid) => pid !== undefined);
    if (pids.length === 0) return;
    recording = recording
      .then(() => recordAgentPaths(session, pids))
      .catch(() => say(session, "could not save an Agent's PATH for Usage"));
  };

  // One at a time, since each note rewrites the file the last one wrote.
  let notes = Promise.resolve();
  const noteAgent = (session, address, record) => {
    const agent = accountAgentOf(record);
    if (agent === null) return;
    const { program, pid } = agent;
    notes = notes
      .then(() => noteAgentDirectory({
        stateDir: helperStateDirectory(directory),
        session,
        // A new process in the same Terminal is a new Agent to look at.
        paneId: `${address}:${pid}`,
        program,
        pidOf: async () => pid,
      }))
      .catch(() => say(session, `could not note the ${program} directory of ${JSON.stringify(address)}`));
  };
  const noteAgents = (session, inventory) => {
    for (const [address, record] of inventory) noteAgent(session, address, record);
  };

  return {
    connected({ session, pid, inventory }) {
      currentPid.set(session, pid);
      records.delete(session);
      recording = recording
        .then(() => recordCore(session, pid))
        .catch(() => say(session, `could not save the Usage environment of core pid ${pid}`));
      scheduleAgentPaths(session, [...inventory.values()]);
      noteAgents(session, inventory);
    },
    inventoryReplaced({ session, inventory }) {
      scheduleAgentPaths(session, [...inventory.values()]);
      noteAgents(session, inventory);
    },
    event({ session, event, inventory }) {
      if (!AGENT_EVENTS.has(event.type)) return;
      scheduleAgentPaths(session, [inventory.get(event.terminal)]);
      noteAgent(session, event.terminal, inventory.get(event.terminal));
    },
  };
}

/** A listener for `followTmuxServer`, recording under `tmux/<socket>/` (ADR 0046). */
export function tmuxUsageListener({ directory, log = () => {} }) {
  const currentInstance = new Map();
  const notedBySocket = new Map();
  const say = (socket, line) => log(`tmux socket ${JSON.stringify(socket)}: ${line}`);

  const recordRuntime = async (socket, instance, serverPid, paths) => {
    const environment = await readTmuxGlobalEnvironment(paths);
    if (currentInstance.get(socket) !== instance) return;
    if (typeof environment?.HOME !== "string") {
      say(socket, `cannot read the environment of tmux server pid ${serverPid}, so Usage keeps its last record`);
      return;
    }
    writeUsageRuntime(environment, {
      configDir: tmuxRuntimeDirectory(directory, socket),
      stateDir: helperStateDirectory(directory),
      node: process.execPath,
      herdr: null,
    });
    say(socket, `recorded the Usage environment of tmux server pid ${serverPid}`);
  };

  let notes = Promise.resolve();
  const notePanes = (socket, instance, panes) => {
    let seen = notedBySocket.get(socket);
    if (!seen || seen.instance !== instance) {
      seen = { instance, keys: new Set() };
      notedBySocket.set(socket, seen);
    }
    for (const pane of panes) {
      if (pane.isDead) continue;
      const program = pane.agentKind;
      if (!ACCOUNT_PROGRAMS.includes(program)) continue;
      const pid = pane.foregroundPid ?? pane.panePid;
      if (!Number.isSafeInteger(pid) || pid <= 0) continue;
      const key = `${pane.paneID}:${pid}:${program}`;
      if (seen.keys.has(key)) continue;
      seen.keys.add(key);
      notes = notes
        .then(() =>
          noteAgentDirectory({
            stateDir: helperStateDirectory(directory),
            session: `tmux/${socket}`,
            paneId: `${instance}:${pane.paneID}:${pid}`,
            program,
            pidOf: async () => pid,
          }),
        )
        .catch(() => say(socket, `could not note the ${program} directory of ${JSON.stringify(pane.paneID)}`));
    }
  };

  return {
    serverStarted({ socket, instance, serverPid, paths, panes }) {
      currentInstance.set(socket, instance);
      notedBySocket.set(socket, { instance, keys: new Set() });
      recordRuntime(socket, instance, serverPid, paths).catch(() =>
        say(socket, `could not save the Usage environment of tmux server pid ${serverPid}`),
      );
      notePanes(socket, instance, panes);
    },
    serverEnded({ socket, instance }) {
      if (currentInstance.get(socket) === instance) currentInstance.delete(socket);
      if (notedBySocket.get(socket)?.instance === instance) notedBySocket.delete(socket);
    },
    panesUpdated({ socket, instance, panes }) {
      notePanes(socket, instance, panes);
    },
  };
}

export function rexUsageListener({ directory, log = () => {} }) {
  let currentInstance = null;
  let recorded = null;
  let triedPids = new Set();
  let noted = { instance: null, keys: new Set() };
  const say = (line) => log(`rex: ${line}`);

  const fallbackEnvironment = () => {
    const env = {};
    for (const name of ENVIRONMENT_NAMES) {
      if (typeof process.env[name] === "string") env[name] = process.env[name];
    }
    if (typeof env.HOME !== "string" || env.HOME === "") {
      const home = homedir();
      if (typeof home === "string" && home !== "") env.HOME = home;
    }
    if (typeof env.USER !== "string" || env.USER === "") {
      try {
        const user = userInfo().username;
        if (typeof user === "string" && user !== "") env.USER = user;
      } catch {}
    }
    return env;
  };

  const recordEnvironment = (environment, source) => {
    if (typeof environment?.HOME !== "string" || environment.HOME === "") return false;
    writeUsageRuntime(environment, {
      configDir: rexRuntimeDirectory(directory),
      stateDir: helperStateDirectory(directory),
      node: process.execPath,
      herdr: null,
    });
    say(`recorded the Usage environment from ${source}`);
    return true;
  };

  const recordRuntime = async (instanceId, serverPid, inventory) => {
    const agentPids = [];
    const otherPids = [];
    for (const pane of inventory.values()) {
      if (!Number.isSafeInteger(pane.pid) || pane.pid <= 0) continue;
      (ACCOUNT_PROGRAMS.includes(pane.agentKind) ? agentPids : otherPids).push(pane.pid);
    }
    const serverPids = Number.isSafeInteger(serverPid) && serverPid > 0 ? [serverPid] : [];
    const candidatePids = [...new Set([...agentPids, ...serverPids, ...otherPids])]
      .filter((pid) => !triedPids.has(pid));
    for (const pid of candidatePids) triedPids.add(pid);
    let partial = null;
    for (const pid of candidatePids) {
      const environment = await readProcessEnvironment(pid, ENVIRONMENT_NAMES, Date.now() + READ_TIME_LIMIT_MS);
      if (currentInstance !== instanceId || recorded === "programs") return;
      if (typeof environment?.HOME !== "string" || environment.HOME === "") continue;
      if (programsFound(environment) > 0) {
        recordEnvironment(environment, `pid ${pid}`);
        recorded = "programs";
        return;
      }
      partial ??= { environment, source: `pid ${pid}` };
    }
    if (currentInstance !== instanceId || recorded !== null) return;
    if (partial !== null) {
      recordEnvironment(partial.environment, `${partial.source}, whose PATH finds no Claude Code, Codex or Antigravity`);
      recorded = "partial";
    } else if (recordEnvironment(fallbackEnvironment(), "Host Helper environment")) {
      recorded = "partial";
    } else {
      say("cannot determine HOME for Usage, so Usage keeps its last record");
    }
  };

  let recording = Promise.resolve();
  const scheduleRecord = (instanceId, serverPid, inventory) => {
    recording = recording
      .then(() => recordRuntime(instanceId, serverPid, inventory))
      .catch(() => say("could not save the Usage environment"));
  };

  let notes = Promise.resolve();
  const notePanes = (instanceId, inventory) => {
    if (noted.instance !== instanceId) {
      noted = { instance: instanceId, keys: new Set() };
    }
    for (const [paneID, pane] of inventory) {
      const program = pane.agentKind;
      if (!ACCOUNT_PROGRAMS.includes(program)) continue;
      const pid = pane.pid;
      if (!Number.isSafeInteger(pid) || pid <= 0) continue;
      const key = `${paneID}:${pid}:${program}`;
      if (noted.keys.has(key)) continue;
      noted.keys.add(key);
      notes = notes
        .then(() =>
          noteAgentDirectory({
            stateDir: helperStateDirectory(directory),
            session: REX_SESSION,
            paneId: `${instanceId}:${paneID}:${pid}`,
            program,
            pidOf: async () => pid,
          }),
        )
        .catch(() => say(`could not note the ${program} directory of ${JSON.stringify(paneID)}`));
    }
  };

  return {
    connected({ instanceId, serverPid, inventory }) {
      currentInstance = instanceId;
      recorded = null;
      triedPids = new Set();
      noted = { instance: instanceId, keys: new Set() };
      scheduleRecord(instanceId, serverPid, inventory);
      notePanes(instanceId, inventory);
    },
    updated({ instanceId, serverPid, inventory }) {
      if (currentInstance !== instanceId) {
        currentInstance = instanceId;
        recorded = null;
        triedPids = new Set();
      }
      if (recorded !== "programs") scheduleRecord(instanceId, serverPid, inventory);
      notePanes(instanceId, inventory);
    },
    ended({ instanceId }) {
      if (currentInstance === instanceId) {
        currentInstance = null;
        recorded = null;
        triedPids = new Set();
      }
      if (noted.instance === instanceId) noted = { instance: null, keys: new Set() };
    },
  };
}
