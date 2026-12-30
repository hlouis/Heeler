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
                files: ChatHostFiles(
                    status: { path in
                        sizes[path].map { RemoteFileStatus(kind: .regular, size: $0, modificationTime: 1) }
                    },
                    list: { _ in nil },
                    read: { _ in throw ChatImagePreviewError.invalidImage },
                    home: { "/tmp" })),
            cache: ChatImageThumbnailCache())
    }

    /// Files are checked one at a time in order, so once `path` has its
    /// result, so has every file that appeared before it.
    private static func checked(_ path: String, in thumbnails: ChatImageThumbnails) async {
        while thumbnails.phase(of: path) == .loading {
            await Task.yield()
        }
    }

    @Test("A missing image reads as missing, and comes back so while it is checked again")
    func missingImage() async {
        let thumbnails = Self.store([:])
        thumbnails.appear("/tmp/gone.png")
        await Self.checked("/tmp/gone.png", in: thumbnails)
        #expect(thumbnails.phase(of: "/tmp/gone.png") == .missing)

        thumbnails.disappear("/tmp/gone.png")
        thumbnails.appear("/tmp/gone.png")
        #expect(thumbnails.phase(of: "/tmp/gone.png") == .missing)
        thumbnails.appear("/tmp/next.png")
        await Self.checked("/tmp/next.png", in: thumbnails)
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
        await Self.checked("/tmp/gone.html", in: thumbnails)
        #expect(thumbnails.phase(of: "/tmp/report.md") == .found)
        #expect(thumbnails.phase(of: "/tmp/big.pdf") == .found)
        #expect(thumbnails.phase(of: "/tmp/gone.html") == .missing)
    }

    @Test("A missing file stays missing while the Host is away")
    func missingOffline() async {
        let thumbnails = Self.store([:])
        thumbnails.appear("/tmp/gone.md", showsPicture: false)
        await Self.checked("/tmp/gone.md", in: thumbnails)
        thumbnails.disappear("/tmp/gone.md")
        thumbnails.hostConnectionChanged(false)
        thumbnails.appear("/tmp/gone.md", showsPicture: false)
        #expect(thumbnails.phase(of: "/tmp/gone.md") == .missing)
    }
}
