import AVFoundation
import ExpoModulesCore
import Speech

public final class PrivateAIDictationModule: Module {
  @MainActor private var current: Any?

  public func definition() -> ModuleDefinition {
    Name("PrivateAIDictation")
    Events("dictationEvent")

    Function("isAvailable") {
      if #available(iOS 26.0, *) { return SpeechTranscriber.isAvailable }
      return false
    }
    AsyncFunction("start") { (id: String, locale: String) async throws in
      try await self.start(id: id, locale: locale)
    }
    AsyncFunction("stop") { (id: String) async in
      await self.stop(id: id)
    }
    AsyncFunction("cancel") { (id: String) async in
      await self.cancel(id: id)
    }
    OnDestroy {
      Task { @MainActor in
        if #available(iOS 26.0, *) { (self.current as? DictationSession)?.cancel() }
      }
    }
  }

  @MainActor private func start(id: String, locale: String) throws {
    guard #available(iOS 26.0, *), SpeechTranscriber.isAvailable else {
      throw DictationIssue("On-device dictation requires a supported iPhone running iOS 26 or later.")
    }
    (current as? DictationSession)?.cancel()
    let session = DictationSession(id: id) { [weak self] type, details in
      self?.sendEvent("dictationEvent", details.merging(["id": id, "type": type]) { value, _ in value })
    }
    current = session
    session.start(locale: locale)
  }

  @MainActor private func stop(id: String) {
    if #available(iOS 26.0, *), let session = current as? DictationSession, session.id == id { session.stop() }
  }

  @MainActor private func cancel(id: String) {
    if #available(iOS 26.0, *), let session = current as? DictationSession, session.id == id { session.cancel() }
  }
}

private struct DictationIssue: LocalizedError {
  let errorDescription: String?
  init(_ message: String) { errorDescription = message }
}

@available(iOS 26.0, *)
@MainActor
private final class DictationSession {
  let id: String
  private let emit: (String, [String: Any]) -> Void
  private let engine = AVAudioEngine()
  private var analyzer: SpeechAnalyzer?
  private var continuation: AsyncStream<AnalyzerInput>.Continuation?
  private var setup: Task<Void, Never>?
  private var results: Task<Void, Never>?
  private var finalization: Task<Void, Never>?
  private var progress: NSKeyValueObservation?
  private var observers: [NSObjectProtocol] = []
  private var ownsAudioSession = false
  private var installedTap = false
  private var ended = false
  private var confirmed = ""
  private var volatile = ""

  init(id: String, emit: @escaping (String, [String: Any]) -> Void) {
    self.id = id
    self.emit = emit
  }

  func start(locale identifier: String) {
    setup = Task { [weak self] in
      guard let self else { return }
      do {
        try await prepare(locale: Locale(identifier: identifier))
      } catch {
        fail((error as? DictationIssue)?.errorDescription ?? "Dictation could not start. Check your language assets and try again.")
      }
    }
  }

  private func prepare(locale: Locale) async throws {
    guard let supported = await SpeechTranscriber.supportedLocale(equivalentTo: locale) else {
      throw DictationIssue("On-device dictation does not support this language. Try EN or DE, or keep typing.")
    }
    try Task.checkCancellation()
    guard await AVAudioApplication.requestRecordPermission() else {
      throw DictationIssue("Microphone access is off. Allow it in Settings or keep typing.")
    }
    try Task.checkCancellation()
    let transcriber = SpeechTranscriber(locale: supported, preset: .progressiveLiveTranscription)
    if let download = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
      try Task.checkCancellation()
      emit("assets", ["fraction": 0])
      progress = download.progress.observe(\.fractionCompleted, options: [.new]) { [weak self] progress, _ in
        let fraction = progress.fractionCompleted
        Task { @MainActor in
          guard let self, !self.ended, self.progress != nil else { return }
          self.emit("assets", ["fraction": fraction])
        }
      }
      do {
        try await download.downloadAndInstall()
      } catch {
        throw DictationIssue("Could not install speech assets. Connect to the internet and try again.")
      }
      progress = nil
    }
    try Task.checkCancellation()
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    self.analyzer = analyzer
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
      throw DictationIssue("No compatible on-device audio format is available.")
    }
    try await analyzer.prepareToAnalyze(in: format)
    try Task.checkCancellation()

    let (input, continuation) = AsyncStream<AnalyzerInput>.makeStream(bufferingPolicy: .bufferingNewest(64))
    self.continuation = continuation
    results = Task { [weak self] in
      do {
        for try await result in transcriber.results {
          guard let self, !self.ended else { return }
          let text = String(result.text.characters)
          if result.isFinal {
            self.confirmed += text
            self.volatile = ""
          } else {
            self.volatile = text
          }
          self.emit("transcript", ["text": self.confirmed + self.volatile])
        }
        if let self, self.finalization == nil { self.fail("Dictation ended unexpectedly. Try again.") }
      } catch {
        self?.fail("Dictation was interrupted. Your draft was kept.")
      }
    }
    try await analyzer.start(inputSequence: input)
    try Task.checkCancellation()
    try startCapture(format: format, continuation: continuation)
    emit("recording", [:])
  }

  private func startCapture(format: AVAudioFormat, continuation: AsyncStream<AnalyzerInput>.Continuation) throws {
    let audio = AVAudioSession.sharedInstance()
    try audio.setCategory(.record, mode: .measurement, options: [.allowBluetoothHFP])
    try audio.setActive(true)
    ownsAudioSession = true
    observeInterruptions(on: audio)
    let input = engine.inputNode
    let source = input.outputFormat(forBus: 0)
    guard source.sampleRate > 0, source.channelCount > 0,
      let converter = AudioInputConverter(from: source, to: format) else {
      throw DictationIssue("No working microphone input is available.")
    }
    input.installTap(onBus: 0, bufferSize: 2048, format: source) { [weak self] buffer, _ in
      do {
        guard let converted = try converter.convert(buffer) else { return }
        if case .dropped = continuation.yield(AnalyzerInput(buffer: converted)) {
          throw DictationIssue("The device could not keep up with microphone input.")
        }
      } catch {
        continuation.finish()
        Task { @MainActor in self?.fail("Dictation could not read microphone input. Try again.") }
      }
    }
    installedTap = true
    engine.prepare()
    try engine.start()
  }

  private func observeInterruptions(on audio: AVAudioSession) {
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: audio, queue: nil) { [weak self] note in
      guard note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue else { return }
      Task { @MainActor in self?.fail("Dictation was interrupted. Your draft was kept.") }
    })
    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: audio, queue: nil) { [weak self] note in
      guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
        let reason = AVAudioSession.RouteChangeReason(rawValue: raw),
        [.oldDeviceUnavailable, .newDeviceAvailable, .noSuitableRouteForCategory, .routeConfigurationChange].contains(reason) else { return }
      Task { @MainActor in self?.fail("The microphone changed. Try dictation again.") }
    })
  }

  func stop() {
    guard !ended, finalization == nil, installedTap, let analyzer else { return }
    closeCapture()
    finalization = Task { [weak self] in
      do {
        try await analyzer.finalizeAndFinishThroughEndOfInput()
        await self?.results?.value
        guard let self, !self.ended else { return }
        self.ended = true
        self.emit("finished", ["text": self.confirmed])
      } catch {
        self?.fail("Dictation could not finish. Your draft was kept.")
      }
    }
  }

  func cancel() {
    guard !ended else { return }
    ended = true
    setup?.cancel()
    results?.cancel()
    finalization?.cancel()
    progress = nil
    closeCapture()
    if let analyzer { Task { await analyzer.cancelAndFinishNow() } }
  }

  private func fail(_ message: String) {
    guard !ended else { return }
    cancel()
    emit("error", ["message": message])
  }

  private func closeCapture() {
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers.removeAll()
    if installedTap {
      engine.inputNode.removeTap(onBus: 0)
      installedTap = false
      engine.stop()
    }
    continuation?.finish()
    continuation = nil
    if ownsAudioSession {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      ownsAudioSession = false
    }
  }
}

@available(iOS 26.0, *)
private final class AudioInputConverter: @unchecked Sendable {
  private let converter: AVAudioConverter
  private let outputFormat: AVAudioFormat

  init?(from input: AVAudioFormat, to output: AVAudioFormat) {
    guard let converter = AVAudioConverter(from: input, to: output) else { return nil }
    self.converter = converter
    outputFormat = output
  }

  func convert(_ input: AVAudioPCMBuffer) throws -> AVAudioPCMBuffer? {
    let capacity = AVAudioFrameCount(ceil(Double(input.frameLength) * outputFormat.sampleRate / input.format.sampleRate)) + 64
    guard let output = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity) else {
      throw DictationIssue("Could not allocate microphone buffer.")
    }
    var providedInput = false
    var error: NSError?
    let status = converter.convert(to: output, error: &error) { _, status in
      status.pointee = providedInput ? .noDataNow : .haveData
      if providedInput { return nil }
      providedInput = true
      return input
    }
    if status == .error { throw DictationIssue("Could not convert microphone input.") }
    return output.frameLength > 0 ? output : nil
  }
}
