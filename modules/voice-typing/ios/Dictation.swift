import Foundation

/// The models in memory. The recognizer of a language loads when that language is heard.
final class VoiceModels {
  /// The languages that Auto chooses from. More would make each guess worse.
  static let languages = ["ru", "en", "es"]

  let detector: SpokenLanguageDetector
  private let voiceDetector: Data
  private var recognizers: [String: TinyASRModel] = [:]

  init() throws {
    voiceDetector = try VoiceFiles.unpacked(VoiceFiles.voiceDetector)
    detector = try SpokenLanguageDetector(
      model: VoiceFiles.unpacked(VoiceFiles.languageDetector), voiceDetector: voiceDetector)
  }

  func recognizer(for language: String) throws -> TinyASRModel {
    let file = language == "es" ? VoiceFiles.spanish : VoiceFiles.russianEnglish
    if let loaded = recognizers[file.name] { return loaded }
    let loaded = try TinyASRModel(recognizer: VoiceFiles.unpacked(file), voiceDetector: voiceDetector, threadCount: 2)
    recognizers[file.name] = loaded
    return loaded
  }
}

/// One recording and its text. It keeps the sound in memory until it is forgotten, so that the same words can be
/// written again in another language. Every call comes on one queue, and recognition blocks it.
final class Dictation {
  /// Less speech than this makes the guess of the language worse.
  private static let speechNeeded = 3.0
  /// A cough or a click. With less speech than this, nobody said a word.
  private static let leastSpeech = 0.2
  private static let samplesPerCheck = TinyASRModel.sampleRate / 4
  /// The detector listens to 30 seconds at most.
  private static let detectionSampleCount = 30 * TinyASRModel.sampleRate

  private let models: VoiceModels
  /// The words that the recognizer prefers.
  private let context: String
  private var samples: [Float] = []
  private var checkedAt = 0
  private var live: TinyASRLiveRecognition?
  private(set) var language: String?

  init(models: VoiceModels, context: String) {
    self.models = models
    self.context = context
  }

  var sampleCount: Int { samples.count }

  /// The text so far and how many of its last UTF-16 units can still change, when this sound changed it.
  func hear(_ next: [Float]) throws -> (text: String, soft: Int)? {
    samples += next
    if let live { return try live.push(next) ? (live.text, live.softCount) : nil }
    guard samples.count - checkedAt >= Self.samplesPerCheck else { return nil }
    checkedAt = samples.count
    let recent = Array(samples.suffix(Self.detectionSampleCount))
    guard models.detector.secondsOfSpeech(in: recent) >= Self.speechNeeded else { return nil }
    let live = try begin()
    return (live.text, live.softCount)
  }

  /// The whole text, or "" when nobody spoke.
  func finish() throws -> String {
    if let live { return try live.finish() }
    guard models.detector.secondsOfSpeech(in: samples) >= Self.leastSpeech else { return "" }
    return try begin().finish()
  }

  /// The same recording, written in another language.
  func rewritten(in language: String) throws -> String {
    let recognition = try TinyASRFileRecognition(
      model: models.recognizer(for: language), samples: samples, language: language, context: context)
    var pieces: [String] = []
    while let piece = try recognition.next() { pieces.append(piece) }
    self.language = language
    return pieces.filter { !$0.isEmpty }.joined(separator: " ")
  }

  /// Settles the language from what was heard, and recognizes it from the first word.
  private func begin() throws -> TinyASRLiveRecognition {
    let heard = models.detector.language(
      in: Array(samples.suffix(Self.detectionSampleCount)), among: VoiceModels.languages)
    guard let heard else { throw VoiceFailure("The language detector gave no answer") }
    let live = try TinyASRLiveRecognition(model: models.recognizer(for: heard), language: heard, context: context)
    _ = try live.push(samples)
    self.live = live
    language = heard
    return live
  }
}
