import ExpoModulesCore
import Foundation
import Network

/// The answer of JavaScript to one `onConnect`: where the connection goes.
struct WebProxyRoute: Record {
  /// `tunnel`, `direct` or `refuse`.
  @Field var kind: String = "refuse"
  /// For `tunnel`: the loopback port of the SSH forward.
  @Field var port: Int? = nil
  @Field var reason: String? = nil
}

/// One SOCKS5 proxy for each Host, on the phone's loopback. The Web View of a
/// Host loads its pages through it. The proxy decides nothing: for each
/// CONNECT it tells JavaScript the host and port the page asked for, and
/// JavaScript answers with where the bytes go (see `src/browser/host-routes.ts`).
public class WebProxyModule: Module {
  private let queue = DispatchQueue(label: "dev.muxify.web-proxy")
  private var servers: [String: SocksServer] = [:]
  /// Each CONNECT that waits for its route, by request id.
  private var waiting: [String: SocksSession] = [:]
  private var nextRequest = 0

  public func definition() -> ModuleDefinition {
    Name("WebProxy")
    Events("onConnect", "onPort")

    /// The loopback port of the Host's proxy. A second call for the same Host gives the same port.
    AsyncFunction("start") { (hostId: String, promise: Promise) in
      self.queue.async {
        if let known = self.servers[hostId], let port = known.port {
          promise.resolve(Int(port))
          return
        }
        let server = SocksServer(queue: self.queue) { [weak self] session, host, port in
          self?.asked(hostId: hostId, session: session, host: host, port: port)
        }
        server.onLost = { [weak self, weak server] reason in
          guard let self, let server else { return }
          self.listenAgain(hostId: hostId, server: server, reason: reason)
        }
        self.servers[hostId] = server
        server.listen(on: nil) { port in
          if let port {
            promise.resolve(Int(port))
          } else {
            self.servers[hostId] = nil
            promise.reject("ERR_WEB_PROXY", "The proxy could not listen on the loopback.")
          }
        }
      }
    }

    Function("stop") { (hostId: String) in
      self.queue.async {
        self.servers.removeValue(forKey: hostId)?.stop()
      }
    }

    Function("route") { (requestId: String, route: WebProxyRoute) in
      self.queue.async {
        guard let session = self.waiting.removeValue(forKey: requestId) else { return }
        switch route.kind {
        case "tunnel":
          if let port = route.port, let endpoint = NWEndpoint.Port(rawValue: UInt16(clamping: port)) {
            session.connect(to: .hostPort(host: "127.0.0.1", port: endpoint))
          } else {
            session.fail(.refused)
          }
        case "direct":
          session.connect(to: session.requested)
        default:
          session.fail(.notAllowed)
        }
      }
    }

    // iOS takes back the listening socket of an app that is suspended while the
    // phone is locked, and the listener still says it is ready: a connection to
    // its port is refused. So each proxy tries its own port when the app comes back.
    OnAppEntersForeground {
      self.queue.async {
        for (hostId, server) in self.servers {
          server.check { [weak self, weak server] dead in
            guard let self, let server, let dead, self.servers[hostId] === server else { return }
            self.listenAgain(hostId: hostId, server: server, reason: dead)
          }
        }
      }
    }

    OnDestroy {
      self.queue.async {
        for server in self.servers.values { server.stop() }
        self.servers = [:]
        self.waiting = [:]
      }
    }
  }

  /// Runs on `queue`. The Web Views of the Host have the port in their data
  /// store, so the proxy listens on the same port again when it can.
  /// `onPort` tells JavaScript the port it has now, or null when it has none.
  private func listenAgain(hostId: String, server: SocksServer, reason: String) {
    let before = server.port
    server.listenAgain { [weak self] port in
      guard let self else { return }
      if port == nil, self.servers[hostId] === server {
        self.servers[hostId] = nil
        server.stop()
      }
      var event: [String: Any] = ["hostId": hostId, "reason": reason]
      event["port"] = port.map { Int($0) }
      event["before"] = before.map { Int($0) }
      self.sendEvent("onPort", event)
    }
  }

  /// Runs on `queue`.
  private func asked(hostId: String, session: SocksSession, host: String, port: Int) {
    nextRequest += 1
    let requestId = "\(nextRequest)"
    waiting[requestId] = session
    sendEvent("onConnect", ["hostId": hostId, "requestId": requestId, "host": host, "port": port])
    // JavaScript that does not answer must not hold the page's connection for ever.
    queue.asyncAfter(deadline: .now() + 10) { [weak self] in
      guard let session = self?.waiting.removeValue(forKey: requestId) else { return }
      session.fail(.hostUnreachable)
    }
  }
}

/// The listener of one Host.
final class SocksServer {
  private let queue: DispatchQueue
  private let onRequest: (SocksSession, String, Int) -> Void
  private var listener: NWListener?
  private var sessions = Set<SocksSession>()
  private(set) var port: UInt16?

  init(queue: DispatchQueue, onRequest: @escaping (SocksSession, String, Int) -> Void) {
    self.queue = queue
    self.onRequest = onRequest
  }

  /// Called on `queue` when the listener fails after it was ready.
  var onLost: ((String) -> Void)?

  /// Listens on `port`, or on any free port when it is nil. `done` gets the
  /// port once the listener is ready, or nil when it cannot listen.
  func listen(on port: UInt16?, done: @escaping (UInt16?) -> Void) {
    let parameters = NWParameters.tcp
    parameters.allowLocalEndpointReuse = true
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port.flatMap(NWEndpoint.Port.init) ?? .any)
    guard let listener = try? NWListener(using: parameters) else {
      done(nil)
      return
    }
    self.listener = listener
    var reported = false
    listener.stateUpdateHandler = { [weak self] state in
      // A listener that `listenAgain` or `stop` replaced says nothing more.
      guard let self, self.listener === listener else { return }
      switch state {
      case .ready:
        self.port = listener.port?.rawValue
        if !reported {
          reported = true
          done(self.port)
        }
      case .failed(let error):
        if reported {
          self.onLost?("the listener failed: \(error)")
        } else {
          reported = true
          listener.cancel()
          done(nil)
        }
      case .cancelled:
        if !reported {
          reported = true
          done(nil)
        }
      default:
        break
      }
    }
    listener.newConnectionHandler = { [weak self] connection in
      guard let self else { return connection.cancel() }
      let session = SocksSession(connection: connection, queue: self.queue)
      self.sessions.insert(session)
      session.onEnd = { [weak self, weak session] in
        if let session { self?.sessions.remove(session) }
      }
      session.onRequest = { [weak self, weak session] host, port in
        guard let self, let session else { return }
        self.onRequest(session, host, port)
      }
      session.begin()
    }
    listener.start(queue: queue)
  }

  /// A new listener in place of the old one, on the old port when it is free,
  /// else on any port. The connections that are open stay as they are.
  func listenAgain(done: @escaping (UInt16?) -> Void) {
    let before = port
    listener?.cancel()
    listener = nil
    port = nil
    listen(on: before) { [weak self] port in
      guard let self else { return }
      if port != nil || before == nil { return done(port) }
      self.listen(on: nil, done: done)
    }
  }

  /// Connects to the listener's own port. `done` gets nil when it answers,
  /// or why it does not.
  func check(done: @escaping (String?) -> Void) {
    guard let port, let endpoint = NWEndpoint.Port(rawValue: port) else { return }
    let probe = NWConnection(to: .hostPort(host: "127.0.0.1", port: endpoint), using: .tcp)
    var answered = false
    let answer = { (dead: String?) in
      if answered { return }
      answered = true
      probe.cancel()
      done(dead)
    }
    probe.stateUpdateHandler = { state in
      switch state {
      case .ready: answer(nil)
      case .waiting(let error), .failed(let error): answer("127.0.0.1:\(port) refused a connection: \(error)")
      default: break
      }
    }
    probe.start(queue: queue)
    queue.asyncAfter(deadline: .now() + 2) { answer("127.0.0.1:\(port) did not answer in 2 s") }
  }

  func stop() {
    let listener = self.listener
    self.listener = nil
    listener?.cancel()
    for session in sessions { session.cancel() }
    sessions = []
  }
}

/// How a CONNECT that is refused is answered (RFC 1928, section 6).
enum SocksFailure: UInt8 {
  case notAllowed = 0x02
  case hostUnreachable = 0x04
  case refused = 0x05
  case commandNotSupported = 0x07
  case addressNotSupported = 0x08
}

/// One client connection: the SOCKS5 handshake, then a pipe to where the route says.
final class SocksSession: Hashable {
  private let client: NWConnection
  private let queue: DispatchQueue
  private var upstream: NWConnection?
  private var buffer = Data()
  private var finished = false
  /// The host and port the page asked for, as an endpoint.
  private(set) var requested: NWEndpoint = .hostPort(host: "0.0.0.0", port: .any)
  var onRequest: ((String, Int) -> Void)?
  var onEnd: (() -> Void)?

  private enum Step { case greeting, request, routing, piping }
  private var step = Step.greeting

  init(connection: NWConnection, queue: DispatchQueue) {
    self.client = connection
    self.queue = queue
  }

  static func == (a: SocksSession, b: SocksSession) -> Bool { a === b }
  func hash(into hasher: inout Hasher) { hasher.combine(ObjectIdentifier(self)) }

  func begin() {
    client.stateUpdateHandler = { [weak self] state in
      switch state {
      case .failed, .cancelled: self?.cancel()
      default: break
      }
    }
    client.start(queue: queue)
    readHandshake()
  }

  func cancel() {
    if finished { return }
    finished = true
    client.cancel()
    upstream?.cancel()
    onEnd?()
    onEnd = nil
    onRequest = nil
  }

  // MARK: handshake

  private func readHandshake() {
    client.receive(minimumIncompleteLength: 1, maximumLength: 512) { [weak self] data, _, complete, error in
      guard let self, !self.finished else { return }
      if let data { self.buffer.append(data) }
      if error != nil || (complete && data == nil) { return self.cancel() }
      self.parse()
    }
  }

  private func parse() {
    switch step {
    case .greeting:
      guard buffer.count >= 2 else { return readHandshake() }
      let count = Int(buffer[buffer.startIndex + 1])
      guard buffer.count >= 2 + count else { return readHandshake() }
      guard buffer[buffer.startIndex] == 5 else { return cancel() }
      buffer.removeFirst(2 + count)
      step = .request
      // No authentication.
      client.send(content: Data([5, 0]), completion: .contentProcessed { [weak self] error in
        if error != nil { self?.cancel() } else { self?.parse() }
      })
    case .request:
      parseRequest()
    default:
      break
    }
  }

  private func parseRequest() {
    guard buffer.count >= 5 else { return readHandshake() }
    let bytes = [UInt8](buffer)
    guard bytes[0] == 5 else { return cancel() }
    guard bytes[1] == 1 else { return fail(.commandNotSupported) }
    let host: String
    var at: Int
    switch bytes[3] {
    case 1:
      guard bytes.count >= 10 else { return readHandshake() }
      host = bytes[4..<8].map(String.init).joined(separator: ".")
      at = 8
    case 3:
      let length = Int(bytes[4])
      guard bytes.count >= 5 + length + 2 else { return readHandshake() }
      host = String(decoding: bytes[5..<(5 + length)], as: UTF8.self)
      at = 5 + length
    case 4:
      guard bytes.count >= 22 else { return readHandshake() }
      guard let address = IPv6Address(Data(bytes[4..<20])) else { return fail(.addressNotSupported) }
      host = "\(address)"
      at = 20
    default:
      return fail(.addressNotSupported)
    }
    let port = Int(bytes[at]) << 8 | Int(bytes[at + 1])
    guard let endpointPort = NWEndpoint.Port(rawValue: UInt16(port)) else { return fail(.refused) }
    requested = .hostPort(host: NWEndpoint.Host(host), port: endpointPort)
    buffer = Data()
    step = .routing
    onRequest?(host, port)
  }

  // MARK: route

  func fail(_ reason: SocksFailure) {
    reply(reason.rawValue) { [weak self] in self?.cancel() }
  }

  /// Connects to where the route says, then answers the client and pipes.
  func connect(to endpoint: NWEndpoint) {
    if finished { return }
    let connection = NWConnection(to: endpoint, using: .tcp)
    upstream = connection
    connection.stateUpdateHandler = { [weak self] state in
      guard let self, !self.finished else { return }
      switch state {
      case .ready:
        if self.step != .piping {
          self.step = .piping
          self.reply(0) { [weak self] in self?.pipe() }
        }
      case .failed, .waiting:
        if self.step == .routing {
          self.fail(.hostUnreachable)
        } else {
          self.cancel()
        }
      case .cancelled:
        self.cancel()
      default:
        break
      }
    }
    connection.start(queue: queue)
  }

  private func reply(_ code: UInt8, then: @escaping () -> Void) {
    // VER, REP, RSV, ATYP IPv4, BND.ADDR, BND.PORT: the bound address is of no use to the page.
    client.send(content: Data([5, code, 0, 1, 0, 0, 0, 0, 0, 0]), completion: .contentProcessed { _ in then() })
  }

  // MARK: pipe

  private func pipe() {
    guard let upstream else { return cancel() }
    var open = 2
    let closeHalf = { [weak self] in
      open -= 1
      if open == 0 { self?.cancel() }
    }
    copy(from: client, to: upstream, done: closeHalf)
    copy(from: upstream, to: client, done: closeHalf)
  }

  private func copy(from source: NWConnection, to sink: NWConnection, done: @escaping () -> Void) {
    source.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, complete, error in
      guard let self, !self.finished else { return }
      if error != nil { return self.cancel() }
      let next = { [weak self] in
        if complete {
          sink.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in done() })
        } else {
          self?.copy(from: source, to: sink, done: done)
        }
      }
      if let data, !data.isEmpty {
        sink.send(content: data, completion: .contentProcessed { [weak self] error in
          if error != nil { self?.cancel() } else { next() }
        })
      } else {
        next()
      }
    }
  }
}
