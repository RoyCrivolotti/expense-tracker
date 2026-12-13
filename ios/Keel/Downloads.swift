import UIKit
import UniformTypeIdentifiers
import WebKit

/// Saves the files Keel hands out (the data export, the import template, the expense report, a receipt) and offers
/// each in the share sheet, where the person can save it to Files, send it or open it in another app. Keel stays on
/// screen underneath.
@MainActor
final class Downloads: NSObject, WKDownloadDelegate {
    private weak var presenter: UIViewController?
    private var running: Set<ObjectIdentifier> = []
    private var destinations: [ObjectIdentifier: URL] = [:]
    /// Sheets and alerts waiting for the one on screen to close: UIKit shows one at a time and refuses the rest.
    private var waiting: [UIViewController] = []
    private weak var showing: UIViewController?
    /// Between the tap and the share sheet, which takes a moment for a large export on a slow connection.
    private lazy var progress: UIView = Self.makeProgress()

    init(presenter: UIViewController) {
        self.presenter = presenter
    }

    func track(_ download: WKDownload) {
        download.delegate = self
        running.insert(ObjectIdentifier(download))
        showProgress()
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String
    ) async -> URL? {
        // A folder of its own per file, so the name the page gave it reaches the share sheet unchanged.
        let folder = Self.folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            return nil
        }
        let destination = folder.appendingPathComponent(Self.name(suggestedFilename, type: response.mimeType))
        destinations[ObjectIdentifier(download)] = destination
        return destination
    }

    /// WebKit names a file the page built without naming it "Unknown", which is what the share sheet would show and
    /// save. Such a file is named for the app and its type instead.
    nonisolated static func name(
        _ suggested: String,
        type: String?
    ) -> String {
        let stem = (suggested as NSString).deletingPathExtension
        if !suggested.isEmpty && stem != "Unknown" { return shortened(suggested) }
        let fileExtension = type.flatMap { UTType(mimeType: $0)?.preferredFilenameExtension }
            ?? (suggested as NSString).pathExtension
        return fileExtension.isEmpty ? "Keel" : "Keel.\(fileExtension)"
    }

    /// The longest name, in bytes, a file is saved under: the file system takes 255, and copies the share sheet makes
    /// add to a name.
    nonisolated static let longestName = 200

    /// The longest extension a shortened name keeps whole.
    nonisolated static let longestExtension = 16

    /// A name too long to save loses the end of its stem and keeps its extension, if the extension is a real one (up to
    /// `longestExtension` bytes); otherwise the whole name loses its end. An expense report is named after its title,
    /// which has no length limit. The stem is first cut to `longestName` characters, each at least a byte, so the work
    /// is the same however long a name the page sends.
    nonisolated private static func shortened(_ name: String) -> String {
        if name.utf8.count <= longestName { return name }
        let fileExtension = (name as NSString).pathExtension
        let keepsExtension = !fileExtension.isEmpty && fileExtension.utf8.count <= longestExtension
        let suffix = keepsExtension ? "." + fileExtension : ""
        var stem = Substring(keepsExtension ? (name as NSString).deletingPathExtension : name).prefix(longestName)
        while !stem.isEmpty && stem.utf8.count + suffix.utf8.count > longestName { stem = stem.dropLast() }
        return stem.isEmpty ? "Keel" + suffix : String(stem) + suffix
    }

    /// Where every download goes, one folder per file.
    nonisolated static var folder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("Downloads", isDirectory: true)
    }

    /// Removes files left by a share sheet the app was closed under. A shared receipt is personal, and iOS empties a
    /// temporary folder only when it chooses to. Called at launch, before any download.
    nonisolated static func clearLeftovers(in folder: URL = Downloads.folder) {
        try? FileManager.default.removeItem(at: folder)
    }

    func downloadDidFinish(_ download: WKDownload) {
        finished(download)
        guard let file = destinations.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { [weak self] _, _, _, _ in
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            self?.showNext()
        }
        present(sheet)
    }

    func download(
        _ download: WKDownload,
        didFailWithError error: Error,
        resumeData: Data?
    ) {
        finished(download)
        if let file = destinations.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        let alert = UIAlertController(
            title: "The file could not be saved",
            message: "Try again in a moment.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in self?.showNext() })
        present(alert)
    }

    private func finished(_ download: WKDownload) {
        running.remove(ObjectIdentifier(download))
        if running.isEmpty { progress.removeFromSuperview() }
    }

    private func present(_ controller: UIViewController) {
        waiting.append(controller)
        if showing == nil { showNext() }
    }

    private func showNext() {
        showing = nil
        guard let presenter, !waiting.isEmpty else { return }
        let next = waiting.removeFirst()
        // Whatever else is on screen (the page's own photo picker, say), the sheet goes on top of it.
        var top = presenter
        while let presented = top.presentedViewController, !presented.isBeingDismissed { top = presented }
        // On a phone the sheet rises from the bottom; this only places it where a popover is used instead.
        next.popoverPresentationController?.sourceView = top.view
        next.popoverPresentationController?.sourceRect = CGRect(
            x: top.view.bounds.midX,
            y: top.view.bounds.midY,
            width: 0,
            height: 0
        )
        showing = next
        top.present(next, animated: true)
    }

    private func showProgress() {
        guard let view = presenter?.view, progress.superview == nil else { return }
        view.addSubview(progress)
        NSLayoutConstraint.activate([
            progress.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            progress.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])
    }

    private static func makeProgress() -> UIView {
        let box = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))
        box.translatesAutoresizingMaskIntoConstraints = false
        box.layer.cornerRadius = 16
        box.clipsToBounds = true
        box.isAccessibilityElement = true
        box.accessibilityLabel = "Preparing the file"
        let spinner = UIActivityIndicatorView(style: .large)
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.startAnimating()
        box.contentView.addSubview(spinner)
        NSLayoutConstraint.activate([
            box.widthAnchor.constraint(equalToConstant: 88),
            box.heightAnchor.constraint(equalToConstant: 88),
            spinner.centerXAnchor.constraint(equalTo: box.contentView.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: box.contentView.centerYAnchor),
        ])
        return box
    }
}
