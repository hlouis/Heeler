import Foundation

/// A call to the show-your-work plugin, which shows the user a Host file
/// inline in their terminal. Its result only says that the file was shown,
/// so the row shows the file its input names. `show_video` is not taken:
/// Chat has no frame to show for a video yet.
package struct ClaudeShowYourWork: Sendable, Equatable {
    package enum Tool: String, Sendable {
        case image = "show_image"
        case document = "show_document"
        case html = "show_html"
        case audio = "show_audio"
    }

    private static let prefix = "mcp__show-your-work__"

    package let tool: Tool
    /// The file's absolute path on the Host.
    package let path: String
    /// What the call titled the file, or its name.
    package let title: String

    package init?(_ use: ClaudeToolUse) {
        guard use.name.hasPrefix(Self.prefix),
            let tool = Tool(rawValue: String(use.name.dropFirst(Self.prefix.count))),
            let path = use.input.path, RemoteHostPath.isAbsolute(path)
        else { return nil }
        self.tool = tool
        self.path = path
        let title = use.input.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        self.title = title.isEmpty ? RemoteHostPath.lastComponent(of: path) : title
    }

    package var summary: ClaudeToolSummary {
        ClaudeToolSummary(kind: tool == .image ? .image : .mcp, title: title)
    }

    /// Hands the file to a row whose call succeeded: an image shows under
    /// the title, any other file opens from it.
    package func show(in row: inout ChatToolActivity) {
        if tool == .image {
            row.imagePath = path
        } else {
            row.shownFilePath = path
        }
    }
}
