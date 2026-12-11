import ExpoModulesCore
import MetricKit

private final class DiagnosticReports: NSObject, MXMetricManagerSubscriber {
  static let shared = DiagnosticReports()
  private let lock = NSLock()
  private var started = false
  private var storageError: String?
  private let maximumBytes = 2 * 1024 * 1024

  func start() {
    guard !started else { return }
    started = true
    MXMetricManager.shared.add(self)
  }

  private func directory() throws -> URL {
    var url = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                         appropriateFor: nil, create: true)
      .appendingPathComponent("MuxifyDiagnostics", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
    return url
  }

  private func reportFiles(_ directory: URL) throws -> [URL] {
    try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
      .filter { $0.pathExtension == "json" }
      .sorted { $0.lastPathComponent > $1.lastPathComponent }
  }

  func didReceive(_ payloads: [MXDiagnosticPayload]) {
    lock.lock()
    defer { lock.unlock() }
    do {
      let folder = try directory()
      for payload in payloads {
        let data = payload.jsonRepresentation()
        guard data.count <= maximumBytes else {
          storageError = "An iOS report exceeded the storage limit."
          continue
        }
        let id = "\(Int64(Date().timeIntervalSince1970 * 1000))-\(UUID().uuidString)"
        try data.write(to: folder.appendingPathComponent(id + ".json"), options: .atomic)
      }
      for file in try reportFiles(folder).dropFirst(10) {
        try FileManager.default.removeItem(at: file)
      }
    } catch {
      storageError = "iOS diagnostic reports could not be saved."
    }
  }

  func reports() -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }
    var reports: [[String: String]] = []
    do {
      for file in try reportFiles(directory()).prefix(10) {
        let data = try Data(contentsOf: file)
        guard data.count <= maximumBytes, let text = String(data: data, encoding: .utf8) else { continue }
        reports.append(["id": file.deletingPathExtension().lastPathComponent, "text": text])
      }
    } catch {
      storageError = "iOS diagnostic reports could not be read."
    }
    var result: [String: Any] = ["reports": reports]
    if let storageError { result["error"] = storageError }
    return result
  }
}

public class DiagnosticsAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication,
                          didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    DiagnosticReports.shared.start()
    return true
  }
}

/// Tells the Log when the app stopped answering, so a freeze in an e2e run or
/// on a device names itself. Two clocks, on a queue of its own:
/// - a tick each second; a tick that comes more than 3 s late means the whole
///   process did not run (the simulator or iOS held it), and
/// - a ping to the main thread each second; an answer more than 1 s late means
///   the main thread was busy, while the process ran.
/// The JS side adds the third: its own timer, for a busy JS thread.
/// A report goes out when the stall ends, with its length. The watch starts
/// with the module at launch, before JS listens. In the background iOS
/// suspends the app, so the watch stops there.
private final class StallWatch {
  private let queue = DispatchQueue(label: "dev.muxify.stall-watch", qos: .utility)
  private var timer: DispatchSourceTimer?
  private var lastTick: UInt64?
  private var pingSentAt: UInt64?
  private let report: (String) -> Void

  init(report: @escaping (String) -> Void) { self.report = report }

  private static func now() -> UInt64 { DispatchTime.now().uptimeNanoseconds }
  private static func seconds(_ nanoseconds: UInt64) -> String {
    String(format: "%.1f", Double(nanoseconds) / 1_000_000_000)
  }

  func start() {
    queue.async { [self] in
      guard timer == nil else { return }
      lastTick = nil
      pingSentAt = nil
      let source = DispatchSource.makeTimerSource(queue: queue)
      source.schedule(deadline: .now() + 1, repeating: 1, leeway: .milliseconds(100))
      source.setEventHandler { [weak self] in self?.tick() }
      timer = source
      source.resume()
    }
  }

  func stop() {
    queue.async { [self] in
      timer?.cancel()
      timer = nil
    }
  }

  private func tick() {
    let now = Self.now()
    if let lastTick, now - lastTick > 3_000_000_000 {
      report("the app did not run for \(Self.seconds(now - lastTick - 1_000_000_000)) s")
    }
    lastTick = now
    guard pingSentAt == nil else { return }
    pingSentAt = now
    DispatchQueue.main.async { [weak self] in
      let answered = Self.now()
      self?.queue.async {
        guard let self, let sent = self.pingSentAt else { return }
        self.pingSentAt = nil
        if answered - sent > 1_000_000_000 {
          self.report("main thread late by \(Self.seconds(answered - sent)) s")
        }
      }
    }
  }
}

public class DiagnosticsModule: Module {
  private lazy var stallWatch = StallWatch { [weak self] text in
    self?.sendEvent("onStall", ["text": text])
  }
  private let uiStateWatch = UiStateWatch.make()

  public func definition() -> ModuleDefinition {
    Name("MuxifyDiagnostics")
    Events("onStall")
    Function("reports") { DiagnosticReports.shared.reports() }
    OnCreate {
      self.stallWatch.start()
      self.uiStateWatch?.start()
    }
    OnDestroy {
      self.stallWatch.stop()
      self.uiStateWatch?.stop()
    }
    OnAppEntersBackground { self.stallWatch.stop() }
    OnAppEntersForeground { self.stallWatch.start() }
  }
}
