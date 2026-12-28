// stepinside-listen: hold-to-talk for Step Inside, using the Mac's own speech recognition.
//
// The app starts it once and talks to it over stdin and stdout, a line at a time.
//   in:  start | stop | quit
//   out: {"type":"ready"} | {"type":"partial","text":"…"} | {"type":"final","text":"…"}
//        {"type":"error","message":"…","denied":true?}
// Speech is turned into words on this Mac when the Mac can (most can); otherwise by Apple, as with
// the Mac's own dictation. Nothing is kept. Built by desktop/scripts/build.mjs with swiftc.
import AVFoundation
import Foundation
import Speech

setvbuf(stdout, nil, _IOLBF, 0)

func say(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object), let line = String(data: data, encoding: .utf8) else { return }
  print(line)
  fflush(stdout)
}

final class Listener {
  private let engine = AVAudioEngine()
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var best = ""
  private var finished = true
  private let recognizer: SFSpeechRecognizer? = {
    let r = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
    return r
  }()

  func authorize(_ then: @escaping (Bool) -> Void) {
    SFSpeechRecognizer.requestAuthorization { status in
      guard status == .authorized else {
        say(["type": "error", "denied": true, "message": "Step Inside may not use speech recognition. Allow it in System Settings › Privacy & Security › Speech Recognition."])
        return then(false)
      }
      AVCaptureDevice.requestAccess(for: .audio) { ok in
        if !ok {
          say(["type": "error", "denied": true, "message": "Step Inside may not use the microphone. Allow it in System Settings › Privacy & Security › Microphone."])
        }
        then(ok)
      }
    }
  }

  func start() {
    guard finished else { return }
    guard let recognizer, recognizer.isAvailable else {
      say(["type": "error", "message": "Speech recognition is not available on this Mac right now."])
      return
    }
    authorize { ok in
      guard ok else { return }
      DispatchQueue.main.async { self.begin(recognizer) }
    }
  }

  private func begin(_ recognizer: SFSpeechRecognizer) {
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
    if #available(macOS 13, *) { request.addsPunctuation = true }
    // Words the owner is likely to say, so "Japandi" isn't heard as "Japan D".
    request.contextualStrings = ["Japandi", "terrazzo", "walnut", "teak", "oak", "sofa", "armchair", "skirting", "lounge", "wardrobe", "Claude"]
    self.request = request
    best = ""
    finished = false

    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      request.append(buffer)
    }
    engine.prepare()
    do {
      try engine.start()
    } catch {
      finished = true
      say(["type": "error", "message": "The microphone did not start: \(error.localizedDescription)"])
      return
    }
    say(["type": "listening"])
    task = recognizer.recognitionTask(with: request) { result, error in
      let text = result?.bestTranscription.formattedString
      let isFinal = result?.isFinal ?? false
      DispatchQueue.main.async {
        if let text {
          self.best = text
          if isFinal {
            self.finish()
          } else {
            say(["type": "partial", "text": text])
          }
        } else if error != nil {
          self.finish()
        }
      }
    }
  }

  func stop() {
    guard !finished else { return }
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    request?.endAudio()
    // If the last words never come back as final, send what was heard.
    DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { self.finish() }
  }

  private func finish() {
    guard !finished else { return }
    finished = true
    if engine.isRunning {
      engine.stop()
      engine.inputNode.removeTap(onBus: 0)
    }
    task?.cancel()
    task = nil
    request = nil
    say(["type": "final", "text": best])
  }
}

let listener = Listener()
say(["type": "ready"])

DispatchQueue.global().async {
  while let line = readLine() {
    let command = line.trimmingCharacters(in: .whitespaces)
    DispatchQueue.main.async {
      switch command {
      case "start": listener.start()
      case "stop": listener.stop()
      case "quit": exit(0)
      default: break
      }
    }
  }
  // The app went away.
  exit(0)
}

RunLoop.main.run()
