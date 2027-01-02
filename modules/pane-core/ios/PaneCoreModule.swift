import ExpoLibghostty
import ExpoModulesCore
import Foundation

private final class ControlParser: SharedObject {
  lazy var stream = SurfaceStream { [weak self] destination, bytes, screen in
    DispatchQueue.main.async { [weak self, weak destination] in
      guard let self, let destination else { return }
      let accepted = PaneSurfaceBridge.write(
        context: self.appContext, tag: destination.tag, bytes: bytes, isScreen: screen,
        columns: destination.columns, rows: destination.rows
      )
      if screen { self.draws[destination.tag] = accepted ? Draw(destination) : nil }
    }
  }

  private final class Draw {
    weak var destination: SurfaceStream.Destination?
    init(_ destination: SurfaceStream.Destination) { self.destination = destination }
  }

  @MainActor private var draws: [Int: Draw] = [:]

  @MainActor func drawn(tag: Int, promise: Promise) {
    guard let draw = draws.removeValue(forKey: tag), draw.destination != nil else {
      promise.resolve(false)
      return
    }
    PaneSurfaceBridge.drawn(context: appContext, tag: tag) { ready in
      promise.resolve(ready && draw.destination != nil)
    }
  }
}

private final class SwitchObject: SharedObject {
  var stream = SwitchStream()
}

private final class AnimationObject: SharedObject {
  let animation = SwitchAnimation()
}

private final class PaneSize: SharedObject {
  var stream = SizeStream()
}

private final class PaneKeys: SharedObject {
  var stream = KeyStream()
}

private final class PaneBindings: SharedObject {
  var stream = BindingStream()
}

private final class PaneLink: SharedObject {
  var stream = LinkStream()
}

public final class PaneCoreModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PaneCore")
    AsyncFunction("readRows") { [weak self] (tag: Int, promise: Promise) in
      MainActor.assumeIsolated {
        PaneSurfaceBridge.readRows(context: self?.appContext, tag: tag) { rows in
          promise.resolve(rows)
        }
      }
    }.runOnQueue(.main)
    // An empty screen changes nothing, and it waits like the screen of a Pane: the view can have its grid before the terminal.
    AsyncFunction("surfaceSized") { [weak self] (tag: Int, columns: Int, rows: Int, promise: Promise) in
      MainActor.assumeIsolated {
        guard PaneSurfaceBridge.write(context: self?.appContext, tag: tag, bytes: Data(), isScreen: true, columns: columns, rows: rows)
        else { return promise.resolve(false) }
        PaneSurfaceBridge.drawn(context: self?.appContext, tag: tag) { promise.resolve($0) }
      }
    }.runOnQueue(.main)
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
    Class("PaneSwitch", SwitchObject.self) {
      Constructor { SwitchObject() }
      Function("step") { (object: SwitchObject, request: String) throws -> String in
        try object.stream.step(request)
      }
    }
    Class("LoadingAnimation", AnimationObject.self) {
      Constructor { AnimationObject() }
      Function("firstPassMs") { (object: AnimationObject) in object.animation.firstPassMs }
      Function("frame") { (object: AnimationObject, elapsedMs: Double, columns: Int, rows: Int, reduceMotion: Bool) in
        object.animation.frame(elapsedMs, columns, rows, reduceMotion)
      }
    }
    Class(PaneSize.self) {
      Constructor { PaneSize() }
      Function("step") { (size: PaneSize, request: String) throws -> String in
        try size.stream.step(request)
      }
    }
    Class(PaneKeys.self) {
      Constructor { PaneKeys() }
      Function("step") { (keys: PaneKeys, request: String) throws -> String in
        try keys.stream.step(request)
      }
    }
    Class(PaneBindings.self) {
      Constructor { PaneBindings() }
      Function("step") { (bindings: PaneBindings, request: String) throws -> String in
        try bindings.stream.step(request)
      }
    }
    Class(ControlParser.self) {
      Constructor { ControlParser() }
      Function("capture") { (parser: ControlParser, pane: String, tag: Int, columns: Int, rows: Int,
                              cursor: Bool, stateCommand: String) throws -> String in
        try parser.stream.capture(pane, tag: tag, columns: columns, rows: rows, cursor: cursor, stateCommand: stateCommand)
      }
      Function("surface") { (parser: ControlParser, pane: String, tag: Int, live: Bool, cursor: Bool) in
        parser.stream.surface(pane, tag: tag, live: live, cursor: cursor)
      }
      AsyncFunction("drawn") { (parser: ControlParser, tag: Int, promise: Promise) in
        MainActor.assumeIsolated { parser.drawn(tag: tag, promise: promise) }
      }.runOnQueue(.main)
      Function("push") { (parser: ControlParser, bytes: Data) in
        parser.stream.push(bytes)
      }
    }
  }
}
