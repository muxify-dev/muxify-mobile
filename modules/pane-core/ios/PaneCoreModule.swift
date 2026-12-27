import ExpoModulesCore
import Foundation

private final class ControlParser: SharedObject {
  var stream = ControlStream()
}

private final class PaneKeys: SharedObject {
  var stream = KeyStream()
}

private final class PaneLink: SharedObject {
  var stream = LinkStream()
}

public final class PaneCoreModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PaneCore")
    Function("stepLane") { (request: String) throws -> String in
      try LaneBridge.step(request)
    }
    Class(PaneLink.self) {
      Constructor { PaneLink() }
      Function("step") { (next: PaneLink, previous: PaneLink, request: String) throws -> String in
        let source = previous.stream
        return try next.stream.step(from: source, request: request)
      }
    }
    Class(PaneKeys.self) {
      Constructor { PaneKeys() }
      Function("step") { (keys: PaneKeys, request: String) throws -> String in
        try keys.stream.step(request)
      }
    }
    Class(ControlParser.self) {
      Constructor { ControlParser() }
      Function("push") { (parser: ControlParser, bytes: Data) in
        parser.stream.push(bytes)
      }
    }
  }
}
