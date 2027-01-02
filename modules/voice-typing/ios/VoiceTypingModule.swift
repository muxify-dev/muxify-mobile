import ExpoModulesCore

/// Turns speech into text on the device. JS owns what the text does; this owns the sound, the models and the files.
/// Nothing here is saved or sent: the sound lives in memory until `forget`, `cancel` or the next `start`.
public class VoiceTypingModule: Module {
  /// Longer than any message, and a forgotten microphone ends.
  private static let longestSampleCount = 10 * 60 * TinyASRModel.sampleRate

  /// Recognition blocks, and its calls must come one after the other.
  private let queue = DispatchQueue(label: "dev.muxify.voice-typing", qos: .userInitiated)
  // On `queue` only.
  private var dictation: Dictation?
  private var failure: Error?
  // On the main queue only.
  private var microphone: Microphone?

  public func definition() -> ModuleDefinition {
    Name("VoiceTyping")
    Events("onText", "onLevel", "onLost", "onDownload")

    AsyncFunction("missingBytes") { () -> Double in Double(VoiceFiles.missingByteCount) }

    AsyncFunction("download") { () async throws in
      try await VoiceFiles.download { [weak self] in self?.sendEvent("onDownload", ["fraction": $0]) }
    }

    AsyncFunction("askMicrophone") { () async -> Bool in await Microphone.isAllowed() }

    AsyncFunction("start") { (context: String, promise: Promise) in
      self.closeMicrophone()
      self.queue.async {
        // The models load while the microphone already hears: the sound waits in this queue for them.
        self.dictation = nil
        self.failure = nil
        do {
          self.dictation = Dictation(models: try VoiceModels(), context: context)
        } catch {
          self.failure = error
          VoiceFiles.discardDamaged()
        }
      }
      let microphone = Microphone()
      do {
        try microphone.start(
          onSamples: { [weak self] samples in self?.hear(samples) },
          onLost: { [weak self] in self?.sendEvent("onLost") })
        self.microphone = microphone
        promise.resolve()
      } catch {
        microphone.stop()
        promise.reject("VOICE_MICROPHONE", error.localizedDescription)
      }
    }.runOnQueue(.main)

    AsyncFunction("finish") { (promise: Promise) in
      self.closeMicrophone()
      self.answer(promise) { dictation in
        let text = try dictation.finish()
        return ["text": text, "language": dictation.language ?? ""]
      }
    }.runOnQueue(.main)

    AsyncFunction("rewrite") { (language: String, promise: Promise) in
      self.answer(promise) { try $0.rewritten(in: language) }
    }

    AsyncFunction("forget") { () in
      self.closeMicrophone()
      self.queue.async { self.dictation = nil }
    }.runOnQueue(.main)

    OnDestroy {
      DispatchQueue.main.async { self.closeMicrophone() }
    }
  }

  private func closeMicrophone() {
    microphone?.stop()
    microphone = nil
  }

  private func answer(_ promise: Promise, _ work: @escaping (Dictation) throws -> Any) {
    queue.async {
      do {
        if let failure = self.failure { throw failure }
        guard let dictation = self.dictation else { throw VoiceFailure("There is no recording") }
        promise.resolve(try work(dictation))
      } catch {
        promise.reject("VOICE_RECOGNITION", error.localizedDescription)
      }
    }
  }

  private func hear(_ samples: [Float]) {
    let loudness = (samples.reduce(0) { $0 + $1 * $1 } / Float(samples.count)).squareRoot()
    // −50 dB is a quiet room and −10 dB is a loud voice.
    let level = min(max((20 * log10(max(loudness, 1e-6)) + 50) / 40, 0), 1)
    sendEvent("onLevel", ["level": Double(level)])
    queue.async {
      guard self.failure == nil, let dictation = self.dictation else { return }
      do {
        if let heard = try dictation.hear(samples) { self.sendEvent("onText", ["text": heard.text, "soft": heard.soft]) }
        if dictation.sampleCount >= Self.longestSampleCount { self.sendEvent("onLost") }
      } catch {
        self.failure = error
        self.sendEvent("onLost")
      }
    }
  }
}
