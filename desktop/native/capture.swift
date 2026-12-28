// stepinside-capture: a 3D model of a real piece of furniture from photos, with Apple's Object Capture.
//
//   stepinside-capture <folder of photos> <model.usdz>
//
// Prints one JSON line per step:
//   {"type":"progress","fraction":0.42}
//   {"type":"done","path":"…/model.usdz","size":[w,h,d]}     size in the model's own units (metres with iPhone depth photos)
//   {"type":"error","message":"…"}
// Needs macOS 12 or newer on a Mac with Apple silicon (or a strong AMD graphics card). Built by
// desktop/scripts/build.mjs with swiftc.
import Foundation
import ModelIO
import RealityKit

setvbuf(stdout, nil, _IOLBF, 0)

func say(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object), let line = String(data: data, encoding: .utf8) else { return }
  print(line)
  fflush(stdout)
}

func fail(_ message: String) -> Never {
  say(["type": "error", "message": message])
  exit(1)
}

let args = CommandLine.arguments
guard args.count >= 3 else { fail("Usage: stepinside-capture <folder of photos> <model.usdz>") }
let input = URL(fileURLWithPath: args[1], isDirectory: true)
let output = URL(fileURLWithPath: args[2])

if #available(macOS 14.0, *), !PhotogrammetrySession.isSupported {
  fail("This Mac can't make models from photos: Object Capture needs Apple silicon, or a graphics card with at least 4 GB and ray tracing.")
}

var config = PhotogrammetrySession.Configuration()
config.sampleOrdering = .unordered
config.featureSensitivity = .normal
config.isObjectMaskingEnabled = true

let session: PhotogrammetrySession
do {
  session = try PhotogrammetrySession(input: input, configuration: config)
} catch {
  fail("The photos could not be read: \(error.localizedDescription)")
}

/** The size of the finished model, read back with Model I/O. */
func sizeOf(_ url: URL) -> [Double] {
  let asset = MDLAsset(url: url)
  let box = asset.boundingBox
  let e = box.maxBounds - box.minBounds
  return [Double(e.x), Double(e.y), Double(e.z)]
}

Task {
  do {
    // Reduced detail: about 25,000 faces and 2K textures, right for a room full of furniture.
    try session.process(requests: [.modelFile(url: output, detail: .reduced)])
    for try await event in session.outputs {
      switch event {
      case .requestProgress(_, let fraction):
        say(["type": "progress", "fraction": fraction])
      case .requestComplete(_, let result):
        if case .modelFile(let url) = result {
          say(["type": "done", "path": url.path, "size": sizeOf(url)])
        }
      case .requestError(_, let error):
        fail("The model could not be made: \(error.localizedDescription). More photos from all round, with plenty of overlap, usually help.")
      case .processingCancelled:
        fail("Stopped.")
      case .processingComplete:
        exit(0)
      default:
        break
      }
    }
  } catch {
    fail("The model could not be made: \(error.localizedDescription)")
  }
  exit(0)
}

// Stop when the app asks (or goes away): it closes our stdin.
DispatchQueue.global().async {
  while readLine() != nil {}
  session.cancel()
}

dispatchMain()
