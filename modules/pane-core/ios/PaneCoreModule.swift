import ExpoModulesCore
import Foundation

private final class ControlParser: SharedObject {
  var stream = ControlStream()
}

private final class PaneKeys: SharedObject {
  var stream = KeyStream()
}

public final class PaneCoreModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PaneCore")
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
