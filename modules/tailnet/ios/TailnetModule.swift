import ExpoModulesCore
import TailnetKit
import UIKit

/// The in-app Tailscale node. It reaches the tailnet for Muxify's own SSH
/// Connections only; the phone's other traffic never goes through it.
enum Tailnet {
  static let queue = DispatchQueue(label: "dev.muxify.tailnet", attributes: .concurrent)

  static func directory() throws -> URL {
    var url = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                         appropriateFor: nil, create: true)
      .appendingPathComponent("Tailnet", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    // The node key is this install's. A restored backup must sign in again.
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
    return url
  }

  /// Signed in since the last Sign out. The Go node writes this marker when it
  /// is first Running; tsnet's own state file is there after any start.
  static var signedInBefore: Bool {
    guard let dir = try? directory() else { return false }
    return FileManager.default.fileExists(atPath: dir.appendingPathComponent("signed-in").path)
  }

  static func hostname() -> String {
    let name = UIDevice.current.name.lowercased()
      .map { $0.isASCII && ($0.isLetter || $0.isNumber) ? String($0) : "-" }.joined()
      .split(separator: "-").joined(separator: "-")
    return "muxify-" + (name.isEmpty ? "ios" : name)
  }

  /// Takes ownership of a C string Go returned.
  static func take(_ pointer: UnsafeMutablePointer<CChar>?) -> String? {
    guard let pointer else { return nil }
    defer { free(pointer) }
    return String(cString: pointer)
  }

  static func check(_ pointer: UnsafeMutablePointer<CChar>?) throws {
    if let message = take(pointer) { throw TailnetException(message) }
  }

  static func start() throws {
    let dir = strdup(try directory().path)
    let host = strdup(hostname())
    defer { free(dir); free(host) }
    try check(TailnetStart(dir, host))
  }

  static func json(_ pointer: UnsafeMutablePointer<CChar>?) -> [String: Any] {
    guard let text = take(pointer), let data = text.data(using: .utf8),
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
    return object
  }
}

final class TailnetException: GenericException<String> {
  override var reason: String { param }
}

public class TailnetAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication,
                          didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    // Come up in the background when signed in before, so the first
    // Connection over Tailscale does not wait for the node to start.
    if Tailnet.signedInBefore {
      Tailnet.queue.async { try? Tailnet.start() }
    }
    return true
  }
}

public class TailnetModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Tailnet")

    AsyncFunction("status") { (promise: Promise) in
      Tailnet.queue.async {
        var status = Tailnet.json(TailnetStatus())
        status["signedInBefore"] = Tailnet.signedInBefore
        promise.resolve(status)
      }
    }

    AsyncFunction("login") { (promise: Promise) in
      Tailnet.queue.async {
        do { try Tailnet.start(); try Tailnet.check(TailnetLogin()); promise.resolve(nil) } catch { promise.reject(error) }
      }
    }

    AsyncFunction("logout") { (promise: Promise) in
      Tailnet.queue.async {
        do { try Tailnet.check(TailnetLogout()); promise.resolve(nil) } catch { promise.reject(error) }
      }
    }

    AsyncFunction("forward") { (host: String, port: Int, timeoutMs: Int, promise: Promise) in
      Tailnet.queue.async {
        do {
          try Tailnet.start()
          let cHost = strdup(host)
          defer { free(cHost) }
          let result = Tailnet.json(TailnetForward(cHost, Int32(port), Int32(timeoutMs)))
          if result["port"] is Int {
            promise.resolve(result)
          } else {
            promise.reject(TailnetException(result["error"] as? String ?? "Tailscale could not forward the Connection"))
          }
        } catch {
          promise.reject(error)
        }
      }
    }

    AsyncFunction("route") { (ip: String, timeoutMs: Int, promise: Promise) in
      Tailnet.queue.async {
        let cIP = strdup(ip)
        defer { free(cIP) }
        let result = Tailnet.json(TailnetRoute(cIP, Int32(timeoutMs)))
        if result["path"] is String {
          promise.resolve(result)
        } else {
          promise.reject(TailnetException(result["error"] as? String ?? "Tailscale could not ping the Host"))
        }
      }
    }
  }
}
