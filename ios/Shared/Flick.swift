import CryptoKit
import Foundation
import ImageIO
import Security
import SwiftUI

public struct Pairing {
  public let name: String
  let url: URL
  let pin: String
  let token: String
  let endpoint: URL
  private static var key: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "com.harshjain.Dropdock.pairing", kSecAttrAccount as String: "PC",
    ]
  }
  public static var saved: Pairing? {
    var q = key
    q[kSecReturnData as String] = true
    var value: CFTypeRef?
    if SecItemCopyMatching(q as CFDictionary, &value) == errSecSuccess, let bytes = value as? Data,
      let url = URL(string: String(decoding: bytes, as: UTF8.self))
    {
      return Pairing(url)
    }
    if Bundle.main.bundleURL.pathExtension != "appex",
      let old = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)
        .first?.appendingPathComponent("pc.txt"),
      let text = try? String(contentsOf: old, encoding: .utf8), let url = URL(string: text),
      let p = Pairing(url), p.save()
    {
      try? FileManager.default.removeItem(at: old)
      return p
    }
    return nil
  }
  public func save() -> Bool {
    var q = Self.key
    let data = Data(url.absoluteString.utf8)
    let attrs = [kSecValueData as String: data]
    let status = SecItemUpdate(q as CFDictionary, attrs as CFDictionary)
    if status == errSecSuccess { return true }
    guard status == errSecItemNotFound else { return false }
    q[kSecValueData as String] = data
    q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
  }
  public static func forget() { SecItemDelete(key as CFDictionary) }
  public init?(_ url: URL) {
    guard url.scheme == "dropdock", url.host == "pair",
      let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
    else { return nil }
    func field(_ key: String) -> String? { query.first { $0.name == key }?.value }
    guard let host = field("host"), let port = UInt16(field("port") ?? ""), let pin = field("pin"),
      let token = field("token"), let name = field("name"),
      pin.count == 64, token.count == 64, (pin + token).allSatisfy({ $0.isHexDigit }),
      host.allSatisfy({ $0.isNumber || $0 == "." }),
      let endpoint = URL(string: "wss://\(host):\(port)/")
    else { return nil }
    let octets = host.components(separatedBy: ".").compactMap { UInt8($0) }
    guard octets.count == 4, octets.map({ String($0) }).joined(separator: ".") == host,
      host == "127.0.0.1" || octets[0] == 10 || (octets[0] == 192 && octets[1] == 168)
        || (octets[0] == 172 && (16...31).contains(octets[1]))
    else { return nil }
    self.name = name
    self.pin = pin
    self.token = token
    self.url = url
    self.endpoint = endpoint
  }
}
final class Pin: NSObject, URLSessionDelegate, @unchecked Sendable {
  let value: String
  init(_ value: String) { self.value = value }
  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    guard let trust = challenge.protectionSpace.serverTrust,
      let cert = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
      SHA256.hash(data: SecCertificateCopyData(cert) as Data).map({ String(format: "%02x", $0) })
        .joined() == value
    else {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    completionHandler(.useCredential, URLCredential(trust: trust))
  }
}
@MainActor final class Sender: ObservableObject {
  @Published var message = "Connecting…"
  @Published var ready = false
  @Published var sending = false
  @Published var picture: UIImage?
  private var socket: Channel?
  private var last = Date.distantPast
  func disconnect() {
    socket?.close()
    socket = nil
    ready = false
  }
  func connect(_ data: Data, _ link: Pairing, files: [URL]) async {
    disconnect()
    if let source = CGImageSourceCreateWithData(data as CFData, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(
        source, 0,
        [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceThumbnailMaxPixelSize: 800,
        ] as CFDictionary)
    {
      picture = UIImage(cgImage: image)
    } else if let file = files.first {
      let fmt = UIGraphicsImageRendererFormat()
      fmt.scale = 1
      picture = UIGraphicsImageRenderer(size: CGSize(width: 640, height: 480), format: fmt).image {
        ctx in
        UIColor(white: 0.94, alpha: 1).setFill()
        ctx.fill(CGRect(x: 0, y: 0, width: 640, height: 480))
        let title =
          files.count > 1
          ? String(files.count) + " FILES" : String(file.pathExtension.uppercased().prefix(8))
        (title as NSString).draw(
          at: CGPoint(x: 32, y: 38),
          withAttributes: [
            .font: UIFont.boldSystemFont(ofSize: 74), .foregroundColor: UIColor.black,
          ])
        (file.lastPathComponent as NSString).draw(
          in: CGRect(x: 32, y: 170, width: 580, height: 200),
          withAttributes: [
            .font: UIFont.monospacedSystemFont(ofSize: 29, weight: .medium),
            .foregroundColor: UIColor.black,
          ])
      }
    } else {
      message = "Could not read this image."
      return
    }
    guard let jpg = picture?.jpegData(compressionQuality: 0.5), jpg.count < 512000 else {
      message = "Preview is too large."
      return
    }
    let ws = Channel(link)
    socket = ws
    do {
      try await ws.connect(preview: jpg)
      message = ""
      ready = true
    } catch {
      if socket === ws {
        message = "Could not reach your PC. Check Flick in Settings."
        disconnect()
      }
    }
  }
  func drag(_ p: CGFloat) {
    guard let socket, ready, !sending, Date().timeIntervalSince(last) > 0.025 else { return }
    last = Date()
    Task { try? await socket.text(String(Double(min(0.96, max(0, p))))) }
  }
  func submit(_ data: Data, files: [URL], done: @escaping () -> Void) {
    guard let ws = socket, ready, !sending else { return }
    sending = true
    message = "Sending…"
    Task {
      do {
        try await ws.text("commit")
        if files.isEmpty {
          try await ws.send(data)
          try await ws.expect("saved")
        } else {
          for (index, file) in files.enumerated() {
            try await ws.upload(file) { fraction in
              self.message =
                String(index + 1) + " of " + String(files.count) + " · "
                + String(Int(fraction * 100)) + "%"
            }
          }
        }
        disconnect()
        message = "Saved on PC"
        try? await Task.sleep(for: .milliseconds(500))
        done()
      } catch {
        message = "Save unconfirmed. Check Library before retrying."
        disconnect()
        sending = false
      }
    }
  }
}
public struct FlickView: View {
  let files: [URL]
  let data: Data
  let link: Pairing
  let done: () -> Void
  @StateObject private var sender = Sender()
  @State private var lift: CGFloat = 0
  @Environment(\.accessibilityReduceMotion) var reduced
  public init(data: Data, link: Pairing, files: [URL] = [], done: @escaping () -> Void) {
    self.files = files
    self.data = data
    self.link = link
    self.done = done
  }
  public var body: some View {
    GeometryReader { geo in
      VStack(spacing: 12) {
        if let image = sender.picture {
          Image(uiImage: image).resizable().scaledToFill().frame(
            width: geo.size.width - 28, height: geo.size.height * 0.49
          ).clipped()
            .mask(
              LinearGradient(
                stops: [.init(color: .black, location: 0.65), .init(color: .clear, location: 1)],
                startPoint: .top, endPoint: .bottom)
            )
            .offset(y: reduced ? 0 : -lift).rotationEffect(
              .degrees(reduced ? 0 : Double(lift) * (-0.04))
            )
            .gesture(
              DragGesture().onChanged { g in
                guard sender.ready, !sender.sending else { return }
                lift = max(0, -g.translation.height)
                sender.drag(lift / 250)
              }.onEnded { g in
                if lift > 55 && -g.predictedEndTranslation.height > 170 {
                  submit()
                } else {
                  sender.drag(0)
                  withAnimation(.spring) { lift = 0 }
                }
              })
        }
        Spacer()
        Image(systemName: "arrow.up.square").font(.largeTitle)
        Text("Flick up").font(.system(size: 46, weight: .bold)).tracking(-1.6)
        Text("TO " + link.name.uppercased()).font(.system(.body, design: .monospaced)).tracking(2)
        Text(sender.message).font(.footnote).multilineTextAlignment(.center)
        Spacer()
        Divider().overlay(.white)
        HStack(spacing: 14) {
          Button("Cancel") {
            sender.disconnect()
            done()
          }.frame(maxWidth: .infinity, minHeight: 48).overlay(Rectangle().stroke(.white)).disabled(
            sender.sending)
          Button("Send") { submit() }.frame(maxWidth: .infinity, minHeight: 48).background(
            Color(white: 0.94)
          ).foregroundStyle(.black).disabled(!sender.ready || sender.sending).opacity(
            sender.ready ? 1 : 0.5)
        }.font(.headline).padding(.bottom, 8)
      }.padding(.horizontal, 14).foregroundStyle(.white).background(Color(white: 0.035))
    }.task { await sender.connect(data, link, files: files) }.onDisappear { sender.disconnect() }
  }
  func submit() {
    guard sender.ready else { return }
    withAnimation(.easeOut(duration: 0.24)) { lift = 850 }
    sender.submit(data, files: files, done: done)
  }
}
