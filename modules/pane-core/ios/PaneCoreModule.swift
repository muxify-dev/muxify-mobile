import ExpoModulesCore
import Foundation

private final class ControlParser: SharedObject {
  var stream = ControlStream()
}

public final class PaneCoreModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PaneCore")
    Class(ControlParser.self) {
      Constructor { ControlParser() }
      Function("push") { (parser: ControlParser, bytes: Data) in
        parser.stream.push(bytes)
      }
    }
  }
}
