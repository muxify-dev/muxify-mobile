import Foundation
import NodeAPI

private final class Parser {
  var stream = ControlStream()
  var size = SizeStream()
  var paneSwitch = SwitchStream()
  lazy var animation = SwitchAnimation()
  var keys = KeyStream()
  var bindings = BindingStream()
  var link = LinkStream()
}

@_cdecl("napi_register_module_v1")
public func register(_ env: napi_env, _ exports: napi_value) -> napi_value {
  var create: napi_value?
  napi_create_function(env, "create", 6, { env, _ in
    var object: napi_value?
    let parser = Unmanaged.passRetained(Parser())
    napi_create_external(env, parser.toOpaque(), { _, pointer, _ in
      Unmanaged<Parser>.fromOpaque(pointer!).release()
    }, nil, &object)
    return object
  }, nil, &create)
  napi_set_named_property(env, exports, "create", create)

  var push: napi_value?
  napi_create_function(env, "push", 4, { env, info in
    var count = 2
    var args = [napi_value?](repeating: nil, count: count)
    napi_get_cb_info(env, info, &count, &args, nil, nil)
    var pointer: UnsafeMutableRawPointer?
    var bytes: UnsafeMutableRawPointer?
    var length = 0
    guard napi_get_value_external(env, args[0], &pointer) == napi_ok, let pointer,
          napi_get_buffer_info(env, args[1], &bytes, &length) == napi_ok else {
      napi_throw_type_error(env, nil, "Expected a parser and a buffer")
      return nil
    }
    let parser = Unmanaged<Parser>.fromOpaque(pointer).takeUnretainedValue()
    let events = parser.stream.push(length == 0 ? Data() : Data(bytes: bytes!, count: length))
    let json = events.map { event in
      event.mapValues { value -> Any in
        if let bytes = value as? Data { return bytes.base64EncodedString() }
        if let lines = value as? [Data] { return lines.map { $0.base64EncodedString() } }
        return value
      }
    }
    do {
      let data = try JSONSerialization.data(withJSONObject: json)
      var result: napi_value?
      data.withUnsafeBytes { bytes in
        _ = napi_create_string_utf8(env, bytes.baseAddress?.assumingMemoryBound(to: CChar.self), data.count, &result)
      }
      return result
    } catch {
      napi_throw_error(env, nil, "Could not encode the control events")
      return nil
    }
  }, nil, &push)
  napi_set_named_property(env, exports, "push", push)
  var step: napi_value?
  napi_create_function(env, "step", 4, { env, info in
    var count = 3
    var args = [napi_value?](repeating: nil, count: count)
    napi_get_cb_info(env, info, &count, &args, nil, nil)
    var pointer: UnsafeMutableRawPointer?
    var length = 0
    guard napi_get_value_external(env, args[0], &pointer) == napi_ok, let pointer,
          napi_get_value_string_utf8(env, args[1], nil, 0, &length) == napi_ok else {
      napi_throw_type_error(env, nil, "Expected a Lane and an event")
      return nil
    }
    var bytes = [CChar](repeating: 0, count: length + 1)
    napi_get_value_string_utf8(env, args[1], &bytes, bytes.count, nil)
    let parser = Unmanaged<Parser>.fromOpaque(pointer).takeUnretainedValue()
    do {
      let request = String(cString: bytes)
      let json: String
      if count == 3 {
        var source: UnsafeMutableRawPointer?
        guard napi_get_value_external(env, args[2], &source) == napi_ok, let source else {
          napi_throw_type_error(env, nil, "Expected a Link")
          return nil
        }
        let previous = Unmanaged<Parser>.fromOpaque(source).takeUnretainedValue().link
        json = try parser.link.step(from: previous, request: request)
      } else if request.hasPrefix("switch:") {
        json = try parser.paneSwitch.step(String(request.dropFirst(7)))
      } else if request == "firstPassMs" {
        json = String(parser.animation.firstPassMs)
      } else if request.hasPrefix("frame:") {
        struct Frame: Decodable {
          let elapsedMs: Double
          let columns: Int
          let rows: Int
          let reduceMotion: Bool
        }
        let frame = try JSONDecoder().decode(Frame.self, from: Data(request.dropFirst(6).utf8))
        json = parser.animation.frame(frame.elapsedMs, frame.columns, frame.rows, frame.reduceMotion)
      } else if request.hasPrefix("bindings:") {
        json = try parser.bindings.step(String(request.dropFirst(9)))
      } else if request.hasPrefix("size:") {
        json = try parser.size.step(String(request.dropFirst(5)))
      } else {
        json = try parser.keys.step(request)
      }
      var result: napi_value?
      _ = json.withCString { napi_create_string_utf8(env, $0, json.utf8.count, &result) }
      return result
    } catch {
      napi_throw_error(env, nil, "Invalid Pane Lane event")
      return nil
    }
  }, nil, &step)
  napi_set_named_property(env, exports, "step", step)
  var lane: napi_value?
  napi_create_function(env, "stepLane", 8, { env, info in
    var count = 1
    var argument: napi_value?
    napi_get_cb_info(env, info, &count, &argument, nil, nil)
    var length = 0
    guard count == 1, napi_get_value_string_utf8(env, argument, nil, 0, &length) == napi_ok else {
      napi_throw_type_error(env, nil, "Expected a Lane event")
      return nil
    }
    var bytes = [CChar](repeating: 0, count: length + 1)
    napi_get_value_string_utf8(env, argument, &bytes, bytes.count, nil)
    do {
      let json = try LaneBridge.step(String(cString: bytes))
      var result: napi_value?
      _ = json.withCString { napi_create_string_utf8(env, $0, json.utf8.count, &result) }
      return result
    } catch {
      napi_throw_error(env, nil, "Invalid Lane event")
      return nil
    }
  }, nil, &lane)
  napi_set_named_property(env, exports, "stepLane", lane)
  return exports
}
