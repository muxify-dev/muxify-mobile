import CTinyASR
import Foundation

/// Tells how likely each language is, from the audio alone. An accent misleads
/// it, so `Dictation` also looks at the words.
public final class SpokenLanguageDetector: @unchecked Sendable {
    private let handle: OpaquePointer

    /// Loads the detector and the voice detector it listens through, from the
    /// bytes of their unpacked files, which are copied.
    public init(model: Data, voiceDetector: Data) throws {
        let loaded = model.withUnsafeBytes {
            tinylid_load($0.bindMemory(to: UInt8.self).baseAddress, $0.count)
        }
        guard let loaded else {
            throw TinyASRError(reason: "The language detector's file is not valid")
        }
        handle = loaded
        let result = voiceDetector.withUnsafeBytes {
            tinylid_set_vad(loaded, $0.bindMemory(to: UInt8.self).baseAddress, $0.count)
        }
        guard result == 0 else {
            throw TinyASRError(reason: "The voice detector's file is not valid")
        }
    }

    deinit {
        tinylid_free(handle)
    }

    /// How much of `samples` is speech, in seconds.
    public func secondsOfSpeech(in samples: [Float]) -> Double {
        var speech = [Float](repeating: 0, count: samples.count)
        let count = tinylid_speech(handle, samples, samples.count, &speech)
        return Double(max(0, count)) / Double(TinyASRModel.sampleRate)
    }

    /// How likely each of `candidates` is, together 1. Listens to the first 30 seconds of speech, and to all of the
    /// audio when it holds too little speech to count as any, so one short word still gets an answer.
    func shares(in samples: [Float], among candidates: [String]) -> [String: Double] {
        var speech = [Float](repeating: 0, count: samples.count)
        let count = Int(tinylid_speech(handle, samples, samples.count, &speech))
        let heard = count > 0 ? Array(speech.prefix(count)) : samples
        var probabilities = [Float](repeating: 0, count: Int(tinylid_num_languages(handle)))
        // Padded to 30 seconds, which is how the detector was trained.
        let isPadded: Int32 = 1
        tinylid_predict(handle, heard, heard.count, UInt32(TinyASRModel.sampleRate), isPadded, &probabilities)
        var shares: [String: Double] = [:]
        for (index, probability) in probabilities.enumerated() {
            guard let code = tinylid_language(handle, UInt32(index)).map({ String(cString: $0) }), candidates.contains(code)
            else { continue }
            shares[code] = Double(probability)
        }
        let total = shares.values.reduce(0, +)
        return total > 0 ? shares.mapValues { $0 / total } : shares
    }
}
