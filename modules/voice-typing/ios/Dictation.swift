import Foundation

/// The models in memory. All of them load at once, while the user says the first words.
final class VoiceModels {
  /// The languages that Auto chooses from. More would make each guess worse.
  static let languages = ["ru", "en", "es"]

  let detector: SpokenLanguageDetector
  private let russian: TinyASRModel
  private let english: TinyASRModel
  private let spanish: TinyASRModel

  init() throws {
    let voiceDetector = try VoiceFiles.unpacked(VoiceFiles.voiceDetector)
    detector = try SpokenLanguageDetector(
      model: VoiceFiles.unpacked(VoiceFiles.languageDetector), voiceDetector: voiceDetector)
    func recognizer(_ file: VoiceFile) throws -> TinyASRModel {
      try TinyASRModel(recognizer: VoiceFiles.unpacked(file), voiceDetector: voiceDetector, threadCount: 2)
    }
    russian = try recognizer(VoiceFiles.russian)
    english = try recognizer(VoiceFiles.english)
    spanish = try recognizer(VoiceFiles.spanish)
  }

  func recognizer(for language: String) -> TinyASRModel {
    switch language {
    case "ru": russian
    case "en": english
    default: spanish
    }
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
    let live = try begin(.opening) { $0.text }.live
    return live.text.isEmpty ? nil : (live.text, live.softCount)
  }

  /// The whole text, or "" when nobody spoke.
  func finish() throws -> String {
    if let live { return try live.finish() }
    guard models.detector.secondsOfSpeech(in: samples) >= Self.leastSpeech else { return "" }
    return try begin(.shortPhrase) { try $0.finish() }.text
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

  /// Settles the language, for the whole recording. Each language writes what was heard, and the one that wrote real
  /// words goes on. The sound alone misleads: with an accent, Spanish sounds like another language.
  private func begin(
    _ trust: Trust, reading read: (TinyASRLiveRecognition) throws -> String
  ) throws -> (live: TinyASRLiveRecognition, text: String) {
    let shares = models.detector.shares(
      in: Array(samples.suffix(Self.detectionSampleCount)), among: VoiceModels.languages)
    var best: (score: Double, language: String, live: TinyASRLiveRecognition, text: String)?
    for language in VoiceModels.languages {
      let live = try TinyASRLiveRecognition(model: models.recognizer(for: language), language: language, context: context)
      _ = try live.push(samples)
      let text = try read(live)
      let letters = KnownWords.letterCount(in: text, language: language) ?? 0
      let score = log((shares[language] ?? 0) + trust.doubtOfSound) + trust.weightOfWords * log(Double(letters) + 2)
      if score > best?.score ?? -.infinity { best = (score, language, live, text) }
    }
    guard let best else { throw VoiceFailure("There is no language to choose") }
    live = best.live
    language = best.language
    return (best.live, best.text)
  }

  /// How the sound and the words count against each other. Measured on native speech, on accents and on Russian with
  /// English code words, where these weights helped accents and lost no native clip.
  private struct Trust {
    let doubtOfSound: Double
    let weightOfWords: Double

    static let opening = Trust(doubtOfSound: 0.2, weightOfWords: 3)
    /// One or two words look real in a wrong language too, so the sound counts for more.
    static let shortPhrase = Trust(doubtOfSound: 0.01, weightOfWords: 1)
  }
}
