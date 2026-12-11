import CryptoKit
import Foundation
import Network
import Security

// Both paths pin the certificate from the QR code before sending the session key.
final class Channel: @unchecked Sendable {
  private let queue = DispatchQueue(label: "Dropdock.Wire")
  private var peer: NWConnection?
  private var session: URLSession?
  private var web: URLSessionWebSocketTask?
  private var timeout: DispatchWorkItem?
  let link: Pairing
  init(_ link: Pairing) { self.link = link }
  func close() {
    timeout?.cancel()
    peer?.cancel()
    web?.cancel(with: .goingAway, reason: nil)
    session?.invalidateAndCancel()
  }
  func connect(preview: Data) async throws {
    if link.endpoint.host != "127.0.0.1" {
      do {
        let client = URLSession(
          configuration: .ephemeral, delegate: Pin(link.pin), delegateQueue: nil)
        session = client
        var request = URLRequest(url: link.endpoint, timeoutInterval: 4)
        request.setValue("Bearer " + link.token, forHTTPHeaderField: "Authorization")
        let task = client.webSocketTask(with: request)
        web = task
        task.resume()
        try await send(preview)
        try await expect("ready")
        return
      } catch {
        close()
        web = nil
        session = nil
      }
    }
    let tls = NWProtocolTLS.Options()
    let pin = link.pin
    sec_protocol_options_set_verify_block(
      tls.securityProtocolOptions,
      { _, trust, complete in
        let ref = sec_trust_copy_ref(trust).takeRetainedValue()
        guard let leaf = (SecTrustCopyCertificateChain(ref) as? [SecCertificate])?.first else {
          complete(false)
          return
        }
        let hash = SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map {
          String(format: "%02x", $0)
        }.joined()
        complete(pin == hash)
      }, queue)
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    let config = NWParameters(tls: tls, tcp: tcp)
    config.includePeerToPeer = true
    let options = NWProtocolWebSocket.Options()
    options.autoReplyPing = true
    options.setAdditionalHeaders([("Authorization", "Bearer " + link.token)])
    config.defaultProtocolStack.applicationProtocols.insert(options, at: 0)
    let endpoint = NWEndpoint.service(
      name: "dd-" + String(pin.prefix(12)), type: "_dropdock._tcp", domain: "local.", interface: nil
    )
    let conn = NWConnection(to: endpoint, using: config)
    peer = conn
    let limit = DispatchWorkItem { [weak conn] in conn?.cancel() }
    timeout = limit
    queue.asyncAfter(deadline: .now() + 18, execute: limit)
    conn.start(queue: queue)
    try await send(preview)
    try await expect("ready")
    limit.cancel()
  }
  func send(_ bytes: Data, text: Bool = false) async throws {
    if let web {
      if text {
        try await web.send(.string(String(decoding: bytes, as: UTF8.self)))
      } else {
        try await web.send(.data(bytes))
      }
      return
    }
    guard let peer else { throw URLError(.notConnectedToInternet) }
    let meta = NWProtocolWebSocket.Metadata(opcode: text ? .text : .binary)
    let ctx = NWConnection.ContentContext(identifier: "message", metadata: [meta])
    try await withCheckedThrowingContinuation { (cc: CheckedContinuation<Void, Error>) in
      peer.send(
        content: bytes, contentContext: ctx, isComplete: true,
        completion: .contentProcessed { error in
          if let error { cc.resume(throwing: error) } else { cc.resume() }
        })
    }
  }
  func text(_ value: String) async throws { try await send(Data(value.utf8), text: true) }
  func expect(_ wanted: String) async throws {
    if let web {
      guard case .string(let value) = try await web.receive(), value == wanted else {
        throw URLError(.badServerResponse)
      }
      return
    }
    guard let peer else { throw URLError(.notConnectedToInternet) }
    try await withCheckedThrowingContinuation { (cc: CheckedContinuation<Void, Error>) in
      peer.receiveMessage { data, _, _, error in
        if let error {
          cc.resume(throwing: error)
        } else if let data, String(decoding: data, as: UTF8.self) == wanted {
          cc.resume()
        } else {
          cc.resume(throwing: URLError(.badServerResponse))
        }
      }
    }
  }
  func upload(_ file: URL, progress: @escaping @MainActor (Double) -> Void) async throws {
    let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    let metadata = try JSONSerialization.data(withJSONObject: [
      "name": file.lastPathComponent, "size": size,
    ])
    try await send(metadata, text: true)
    try await expect("next")
    let handle = try FileHandle(forReadingFrom: file)
    defer { try? handle.close() }
    var sent = 0
    while let data = try handle.read(upToCount: 512 * 1024), !data.isEmpty {
      try Task.checkCancellation()
      try await send(data)
      try await expect("next")
      sent += data.count
      await progress(Double(sent) / Double(max(1, size)))
    }
    try await text("end")
    try await expect("saved")
  }
}
