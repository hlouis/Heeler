import Foundation
import Testing
import HeelerCore
import HeelerChatCore
@testable import HeelerDomain

/// A file a row shows or opens that is no longer on the Host, and a file a
/// row opens without a picture.
@MainActor
@Suite("Chat thumbnails for missing and opened files")
struct ChatImageThumbnailsMissingTests {
    /// A Host whose files are the given sizes; every other path is missing.
    private static func store(_ sizes: [String: UInt64]) -> ChatImageThumbnails {
        ChatImageThumbnails(
            source: .init(
                stamp: { path in
                    guard let size = sizes[path] else { throw ChatImagePreviewError.missing }
                    guard size <= UInt64(ChatImagePreviewReader.maximumBytes) else { throw ChatImagePreviewError.tooLarge }
                    return ChatImageStamp(size: size, modificationTime: 1)
                },
                read: { _, _ in throw ChatImagePreviewError.invalidImage }),
            cache: ChatImageThumbnailCache())
    }

    @Test("A missing image reads as missing, and comes back so while it is checked again")
    func missingImage() async {
        let thumbnails = Self.store([:])
        thumbnails.appear("/tmp/gone.png")
        await thumbnails.settled()
        #expect(thumbnails.phase(of: "/tmp/gone.png") == .missing)

        thumbnails.disappear("/tmp/gone.png")
        thumbnails.appear("/tmp/gone.png")
        #expect(thumbnails.phase(of: "/tmp/gone.png") == .missing)
        await thumbnails.settled()
        #expect(thumbnails.phase(of: "/tmp/gone.png") == .missing)
    }

    @Test("A file opened without a picture is only checked for")
    func openedFile() async {
        let thumbnails = Self.store([
            "/tmp/report.md": 120, "/tmp/big.pdf": UInt64(ChatImagePreviewReader.maximumBytes) + 1,
        ])
        for path in ["/tmp/report.md", "/tmp/big.pdf", "/tmp/gone.html"] {
            thumbnails.appear(path, showsPicture: false)
        }
        await thumbnails.settled()
        #expect(thumbnails.phase(of: "/tmp/report.md") == .found)
        #expect(thumbnails.phase(of: "/tmp/big.pdf") == .found)
        #expect(thumbnails.phase(of: "/tmp/gone.html") == .missing)
    }

    @Test("A missing file stays missing while the Host is away")
    func missingOffline() async {
        let thumbnails = Self.store([:])
        thumbnails.appear("/tmp/gone.md", showsPicture: false)
        await thumbnails.settled()
        thumbnails.disappear("/tmp/gone.md")
        thumbnails.hostConnectionChanged(false)
        thumbnails.appear("/tmp/gone.md", showsPicture: false)
        #expect(thumbnails.phase(of: "/tmp/gone.md") == .missing)
    }
}
