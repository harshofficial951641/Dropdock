import Shared
import SwiftUI
import UIKit
import UniformTypeIdentifiers

@objc(DropdockShareController)
final class ShareController: UIViewController {
  private let staging = FileManager.default.temporaryDirectory.appendingPathComponent(
    UUID().uuidString)
  private let spinner = UIActivityIndicatorView(style: .large)
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
    let providers = items.flatMap { $0.attachments ?? [] }
    guard let link = Pairing.saved else {
      fail("Open Dropdock and pair your PC first.")
      return
    }
    spinner.center = view.center
    spinner.color = .white
    view.addSubview(spinner)
    spinner.startAnimating()
    Task { [self] in
      do {
        var files = [URL]()
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        if providers.isEmpty, let text = items.first?.attributedContentText?.string {
          let out = staging.appendingPathComponent("Shared text.txt")
          try Data(text.utf8).write(to: out)
          files.append(out)
        }
        guard providers.count <= 100 else { throw CocoaError(.fileReadTooLarge) }
        for p in providers { files.append(try await prepare(p)) }
        guard let first = files.first else { throw CocoaError(.fileReadUnknown) }
        var sample = Data()
        if let type = UTType(filenameExtension: first.pathExtension), type.conforms(to: .image) {
          sample = (try? Data(contentsOf: first, options: .alwaysMapped)) ?? Data()
        }
        spinner.stopAnimating()
        embed(FlickView(data: sample, link: link, files: files) { [weak self] in self?.finish() })
      } catch {
        fail("Could not prepare this selection. Try sharing the original files from Files.")
      }
    }
  }
  func prepare(_ p: NSItemProvider) async throws -> URL {
    let folder = staging.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let types = p.registeredTypeIdentifiers.compactMap { UTType($0) }
    guard
      let type = types.first(where: {
        $0.conforms(to: .image) || $0.conforms(to: .movie) || $0.conforms(to: .audio)
          || $0.conforms(to: .pdf)
      }) ?? types.first(where: { $0.conforms(to: .fileURL) }) ?? types.first(where: {
        $0.conforms(to: .url)
      }) ?? types.first(where: { $0.conforms(to: .data) })
    else { throw CocoaError(.fileReadUnsupportedScheme) }
    let suggested = p.suggestedName
    return try await withCheckedThrowingContinuation { cc in
      if type.conforms(to: .url) {
        p.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, _ in
          do {
            guard let url = item as? URL else { throw CocoaError(.fileReadUnknown) }
            if url.isFileURL {
              let access = url.startAccessingSecurityScopedResource()
              defer { if access { url.stopAccessingSecurityScopedResource() } }
              let target = folder.appendingPathComponent(url.lastPathComponent)
              try FileManager.default.copyItem(at: url, to: target)
              cc.resume(returning: target)
            } else {
              let target = folder.appendingPathComponent("Shared link.txt")
              try Data(url.absoluteString.utf8).write(to: target)
              cc.resume(returning: target)
            }
          } catch { cc.resume(throwing: error) }
        }
        return
      }
      p.loadFileRepresentation(forTypeIdentifier: type.identifier) { source, _ in
        do {
          guard let source else { throw CocoaError(.fileReadUnknown) }
          let raw = suggested?.isEmpty == false ? suggested! : source.lastPathComponent
          var name = String(
            raw.components(
              separatedBy: CharacterSet(charactersIn: "/:*?<>|\\\"").union(.controlCharacters)
            ).joined(separator: "-").prefix(142))
          if name.isEmpty || name == "." || name == ".." { name = "Shared file" }
          if (name as NSString).pathExtension.isEmpty, let ext = type.preferredFilenameExtension {
            name += "." + ext
          }
          let target = folder.appendingPathComponent(name)
          try FileManager.default.copyItem(at: source, to: target)
          guard try target.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
            throw CocoaError(.fileReadUnknown)
          }
          cc.resume(returning: target)
        } catch { cc.resume(throwing: error) }
      }
    }
  }
  func finish() {
    try? FileManager.default.removeItem(at: staging)
    extensionContext?.completeRequest(returningItems: nil)
  }
  func fail(_ message: String) {
    spinner.stopAnimating()
    embed(
      VStack {
        Text(message).padding()
        Button("Close") { [weak self] in self?.finish() }
      }.foregroundStyle(.white))
  }
  func embed<V: View>(_ content: V) {
    let host = UIHostingController(rootView: content)
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    host.view.backgroundColor = .black
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }
}
