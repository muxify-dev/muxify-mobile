import AVFoundation

/// The sound of one recording, as the 16 kHz mono samples that TinyASR takes.
final class Microphone {
  private let engine = AVAudioEngine()
  private var observers: [NSObjectProtocol] = []
  private var isOpen = false

  static func isAllowed() async -> Bool {
    await withCheckedContinuation { answer in
      if #available(iOS 17, *) {
        AVAudioApplication.requestRecordPermission { answer.resume(returning: $0) }
      } else {
        AVAudioSession.sharedInstance().requestRecordPermission { answer.resume(returning: $0) }
      }
    }
  }

  /// `onLost` is called once when iOS takes the microphone away: a call, or a headset that goes.
  func start(onSamples: @escaping ([Float]) -> Void, onLost: @escaping () -> Void) throws {
    #if DEBUG
    if try playTestSpeech(onSamples) { return }
    #endif
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.record, mode: .default, options: [.allowBluetoothHFP])
    try session.setActive(true)
    isOpen = true

    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    // A tap with an empty format stops the whole app.
    guard format.sampleRate > 0, format.channelCount > 0,
          let wanted = AVAudioFormat(standardFormatWithSampleRate: Double(TinyASRModel.sampleRate), channels: 1),
          let converter = AVAudioConverter(from: format, to: wanted)
    else { throw VoiceFailure("There is no microphone") }
    input.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in
      let samples = Self.samples(of: buffer, through: converter)
      if !samples.isEmpty { onSamples(samples) }
    }
    engine.prepare()
    try engine.start()

    let center = NotificationCenter.default
    observers = [
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { note in
        let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
        if type == AVAudioSession.InterruptionType.began.rawValue { onLost() }
      },
      center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { _ in onLost() },
    ]
  }

  func stop() {
    #if DEBUG
    testSpeech?.cancel()
    #endif
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    guard isOpen else { return }
    isOpen = false
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    // Music that the recording stopped plays again.
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  /// The converter keeps its state from one buffer to the next, so the edge of two buffers does not click.
  private static func samples(of buffer: AVAudioPCMBuffer, through converter: AVAudioConverter) -> [Float] {
    let ratio = converter.outputFormat.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64
    guard let output = AVAudioPCMBuffer(pcmFormat: converter.outputFormat, frameCapacity: capacity) else { return [] }
    var given = false
    converter.convert(to: output, error: nil) { _, status in
      status.pointee = given ? .noDataNow : .haveData
      defer { given = true }
      return given ? nil : buffer
    }
    guard let channel = output.floatChannelData?[0] else { return [] }
    return Array(UnsafeBufferPointer(start: channel, count: Int(output.frameLength)))
  }

  #if DEBUG
  private var testSpeech: DispatchSourceTimer?

  /// An e2e suite puts a 16 kHz mono file in Documents, and the Debug app hears it in place of the microphone, at the
  /// speed of speech. The simulator's microphone is the Mac's, which a test cannot control.
  private func playTestSpeech(_ onSamples: @escaping ([Float]) -> Void) throws -> Bool {
    let url = URL.documentsDirectory.appending(path: "muxify-voice-test.wav")
    guard FileManager.default.fileExists(atPath: url.path) else { return false }
    let file = try AVAudioFile(forReading: url, commonFormat: .pcmFormatFloat32, interleaved: false)
    guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length))
    else { return false }
    try file.read(into: buffer)
    let all = Array(UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength)))
    let step = TinyASRModel.sampleRate / 10
    var at = 0
    let timer = DispatchSource.makeTimerSource(queue: .global(qos: .userInitiated))
    timer.schedule(deadline: .now(), repeating: 0.1)
    timer.setEventHandler {
      let end = min(at + step, all.count)
      onSamples(at < end ? Array(all[at..<end]) : [Float](repeating: 0, count: step))
      at = end
    }
    timer.resume()
    testSpeech = timer
    return true
  }
  #endif
}
