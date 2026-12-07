# Contributing to Heeler

Run `make help` for build, test, and invariant checks. Commit messages and PRs follow Conventional Commits and the attribution hook (`.github/scripts/check-commit-msg.sh`).

To install on your own device under your own Apple team, create `Config/Local.xcconfig` (gitignored) with `DEVELOPMENT_TEAM` and `HEELER_BUNDLE_ID_PREFIX`; the bundle IDs and the App Group follow the prefix (`Config/Base.xcconfig`). Notifications through the public Push Relay reach only the published bundle ID, so such a build needs its own relay for them.

Licensed under Apache License 2.0 ([LICENSE](LICENSE)).
