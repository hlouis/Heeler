import Foundation
import Testing

@testable import HeelerCore
@testable import HeelerChatCore
import HeelerCoreTestSupport
import HeelerChatCoreTestSupport

/// Calls to the show-your-work plugin, in the shape Claude Code records
/// them: the input names the Host file and its title, the result only says
/// it was shown.
@Suite("Claude show-your-work rows")
struct ClaudeShowYourWorkTests {
    private static func row(
        tool: String, input: String, result: String = "Shown: A page (1280×800). #dfbd16.", isError: Bool = false
    ) -> ChatToolActivity? {
        let jsonl = #"""
            {"type":"user","uuid":"p1","parentUuid":null,"message":{"role":"user","content":"Show me"},"promptSource":"typed","origin":{"kind":"human"}}
            {"type":"assistant","uuid":"a1","parentUuid":"p1","message":{"id":"m1","role":"assistant","content":[{"type":"tool_use","id":"toolu_show","name":"mcp__show-your-work__\#(tool)","input":\#(input)}]},"apiBlockIndex":0}
            {"type":"user","uuid":"r1","parentUuid":"a1","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_show","is_error":\#(isError),"content":"\#(result)"}]},"toolUseResult":"\#(result)"}
            {"type":"system","subtype":"turn_duration","uuid":"t1","parentUuid":"r1","durationMs":900}
            """#
        let transcript = ClaudeSample.reducer(ClaudeSample.lines(jsonl))
            .transcript(ChatProjectionContext(activity: .idle))
        guard case .tool(let row) = ClaudeSample.entry("tool:toolu_show", in: transcript) else { return nil }
        return row
    }

    @Test("An image shows under the call's title")
    func image() {
        let row = Self.row(
            tool: "show_image",
            input: #"{"path":"/tmp/shots/list.png","title":"连接页","changes":[{"title":"新增连接页"}]}"#)
        #expect(row?.kind == .image)
        #expect(row?.title == "连接页")
        #expect(row?.imagePath == "/tmp/shots/list.png")
        #expect(row?.shownFilePath == nil)
    }

    @Test(
        "A document, page or recording opens from the row",
        arguments: [
            ("show_document", "/tmp/report.md"), ("show_html", "/work/design.html"),
            ("show_audio", "/tmp/clip.mp3"),
        ])
    func shownFile(tool: String, path: String) {
        let row = Self.row(tool: tool, input: #"{"path":"\#(path)","title":"Report"}"#)
        #expect(row?.kind == .mcp)
        #expect(row?.title == "Report")
        #expect(row?.shownFilePath == path)
        #expect(row?.imagePath == nil)
    }

    @Test("Without a title the row reads as the file's name")
    func untitled() {
        let row = Self.row(tool: "show_document", input: #"{"path":"/tmp/plenty-report.md","title":"  "}"#)
        #expect(row?.title == "plenty-report.md")
    }

    @Test("A video stays an ordinary tool row")
    func video() {
        let row = Self.row(tool: "show_video", input: #"{"path":"/tmp/demo.mp4","title":"Demo"}"#)
        #expect(row?.kind == .mcp)
        #expect(row?.title == "show-your-work.show_video")
        #expect(row?.imagePath == nil)
        #expect(row?.shownFilePath == nil)
    }

    @Test("A failed call or a relative path offers no file")
    func noFile() {
        let failed = Self.row(
            tool: "show_image", input: #"{"path":"/tmp/missing.png"}"#, result: "File not found", isError: true)
        #expect(failed?.imagePath == nil)
        let relative = Self.row(tool: "show_html", input: #"{"path":"design.html"}"#)
        #expect(relative?.shownFilePath == nil)
        #expect(relative?.title == "show-your-work.show_html")
    }

    @Test("A row with a file stays out of folded groups")
    func ungrouped() throws {
        let row = try #require(Self.row(tool: "show_html", input: #"{"path":"/work/design.html"}"#))
        let chatRow = ChatRow(id: .entry(ChatEntryID("tool:toolu_show")), content: .tool(row), revision: 1, topSpacing: 0)
        #expect(!ChatTimelineProjection.isGroupable(chatRow))
        #expect(chatRow.hasInnerControls)
    }
}
