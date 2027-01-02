import CryptoKit
import Foundation

/// One published file: its name, and what it must weigh and hash to once it is here.
struct VoiceFile {
  let name: String
  let byteCount: Int64
  let sha256: String
}

/// TinyASR's published files. They stay packed on disk, as published, so their hashes stay true. Each load unpacks
/// them into memory.
enum VoiceFiles {
  /// Writes English words in Russian speech too.
  static let russian = VoiceFile(
    name: "en-ru-uk.tzf.gz", byteCount: 33_400_935,
    sha256: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53")
  static let english = VoiceFile(
    name: "en.tzf.gz", byteCount: 35_370_459,
    sha256: "90099a89382206519d84202a902d818cac6779187932e2b1f4571c48ba314574")
  static let spanish = VoiceFile(
    name: "en-es-it-pt.tzf.gz", byteCount: 32_201_841,
    sha256: "7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20")
  static let voiceDetector = VoiceFile(
    name: "silero_vad.onnx.gz", byteCount: 1_936_861,
    sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13")
  static let languageDetector = VoiceFile(
    name: "tinylid.bin.gz", byteCount: 3_877_996,
    sha256: "40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876")
  static let all = [russian, english, spanish, voiceDetector, languageDetector]

  /// Pinned to one revision, so the hashes stay true.
  private static let source = URL(
    string: "https://huggingface.co/TelegramMessenger/TinyASR/resolve/c9188f4fb1fc75333a4e3141d91e841c4d7965c9/models")!

  static let directory = URL.applicationSupportDirectory.appending(path: "VoiceTyping")

  /// What is not here yet, in bytes. 0 when voice typing can start.
  static var missingByteCount: Int64 {
    all.filter { !isInPlace($0) }.reduce(0) { $0 + $1.byteCount }
  }

  static func unpacked(_ file: VoiceFile) throws -> Data {
    try GzipData.unpacked(Data(contentsOf: directory.appending(path: file.name), options: .mappedIfSafe))
  }

  /// Fetches what is missing. Each file is checked against its hash before it moves into the folder, so a file in
  /// there arrived whole, and a download that stopped goes on at the first missing file.
  static func download(onProgress: @escaping @Sendable (Double) -> Void) async throws {
    var folder = directory
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try folder.setResourceValues(values)

    let missing = all.filter { !isInPlace($0) }
    let total = Double(missing.reduce(0) { $0 + $1.byteCount })
    var arrived = 0.0
    for file in missing {
      let before = arrived
      try await fetch(file) { onProgress((before + $0 * Double(file.byteCount)) / total) }
      arrived += Double(file.byteCount)
    }
  }

  /// Deletes each file whose content is not what was published, so the next download fetches it again.
  static func discardDamaged() {
    for file in all where isInPlace(file) {
      let location = directory.appending(path: file.name)
      if (try? sha256(of: location)) != file.sha256 { try? FileManager.default.removeItem(at: location) }
    }
  }

  private static func isInPlace(_ file: VoiceFile) -> Bool {
    let path = directory.appending(path: file.name).path
    return (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? Int64) == file.byteCount
  }

  private static func fetch(_ file: VoiceFile, onProgress: @escaping @Sendable (Double) -> Void) async throws {
    let (download, response) = try await URLSession.shared.download(
      from: source.appending(path: file.name), delegate: DownloadProgress(onProgress))
    defer { try? FileManager.default.removeItem(at: download) }
    guard (response as? HTTPURLResponse)?.statusCode == 200, try sha256(of: download) == file.sha256 else {
      throw VoiceFailure("The download of \(file.name) is not what was published")
    }
    let destination = directory.appending(path: file.name)
    try? FileManager.default.removeItem(at: destination)
    try FileManager.default.moveItem(at: download, to: destination)
  }

  private static func sha256(of url: URL) throws -> String {
    SHA256.hash(data: try Data(contentsOf: url, options: .mappedIfSafe)).map { String(format: "%02x", $0) }.joined()
  }
}

struct VoiceFailure: LocalizedError {
  let errorDescription: String?
  init(_ reason: String) { errorDescription = reason }
}

/// The async download API never calls the delegate's byte-count methods, so this watches the task's own `Progress`.
private final class DownloadProgress: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  private let onProgress: @Sendable (Double) -> Void
  /// Written once, before the task starts.
  private var observation: NSKeyValueObservation?

  init(_ onProgress: @escaping @Sendable (Double) -> Void) { self.onProgress = onProgress }

  func urlSession(_ session: URLSession, didCreateTask task: URLSessionTask) {
    observation = task.progress.observe(\.fractionCompleted) { [onProgress] progress, _ in
      onProgress(progress.fractionCompleted)
    }
  }
}
