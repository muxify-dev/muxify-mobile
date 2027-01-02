import Foundation

// Tests for ChatListContract.swift, the Row Contract as the native list reads it.
// Run with `pnpm test:chat-list`. No simulator is needed: the contract has no UIKit.
// The fixtures are the wire that the Jest test of `src/chat/chat-list-encoder.ts` pins.

var failures = 0
func check(_ name: String, _ ok: Bool) {
  print("\(ok ? "ok  " : "FAIL") \(name)")
  if !ok { failures += 1 }
}

let fixtures = URL(fileURLWithPath: CommandLine.arguments[1])
func fixture(_ name: String) -> Data {
  do { return try Data(contentsOf: fixtures.appendingPathComponent("\(name).json")) } catch { fatalError("no fixture \(name): \(error)") }
}
func batch(_ json: String) throws -> RowBatch { try RowBatch.decode(Data(json.utf8)) }
func thrown(_ body: () throws -> Void) -> RowContractError? {
  do { try body(); return nil } catch let error as RowContractError { return error } catch { return nil }
}

var cache = RowCache()
let first = try cache.apply(try RowBatch.decode(fixture("batch-1")))

do {
  check("the first batch lists every row, in order", first.map(\.key) == [
    "entry 0", "entry 1", "group 2", "entry 2", "entry 4", "entry 6", "marker 8 compacted", "entry 8", "entry 9", "entry 10", "turn 1",
    "entry 11", "entry 12", "pending p1",
  ])
  check("a user row keeps its link run", first[0].content == .user(TextContent(text: [
    Span(text: "Look at "), Span(text: "https://example.com", link: "https://example.com"), Span(text: " and "),
    Span(text: "http://localhost:3000", link: "http://localhost:3000", local: true), Span(text: " please"),
  ], showAll: nil)))
  if case .assistant(let a) = first[1].content {
    check("an assistant row is its blocks", a.blocks == [
      .heading(level: 1, spans: [Span(text: "Plan")]),
      .paragraph([
        Span(text: "Bold", marks: [.bold]), Span(text: " and "), Span(text: "code", marks: [.code]), Span(text: ", with "),
        Span(text: "a link", link: "https://x.dev"), Span(text: "."),
      ]),
      .list(ordered: false, start: 1, items: [[.paragraph([Span(text: "one")])], [.paragraph([Span(text: "two")])]]),
      .code(text: "let a = 1;", lang: "ts"),
    ])
  } else { check("an assistant row is its blocks", false) }
  check("a Tool group has its words and open state", first[2].content == .toolGroup(ToolGroupContent(title: "Used 2 tools", detail: "Bash · Read", open: true)))
  if case .tool(let open) = first[3].content, case .tool(let closed) = first[4].content {
    check("an open tool row has its call and result", open.open && open.nested && open.call?.text == [Span(text: "{\"command\":\"ls\"}")]
      && open.result?.text == [Span(text: "a\nb")] && open.size == "3 B")
    check("a closed tool row has no body", !closed.open && closed.call == nil && closed.result == nil && closed.summary == "/a.ts")
  } else { check("the tool rows decode", false) }
  check("a thread row has its words", first[5].content == .thread(ThreadContent(name: "Agent · Explore", title: "Explore the repo", trail: "38 tool calls", live: nil)))
  check("a Marker is its line", first[6].content == .marker(LineContent(text: "context compacted")))
  check("a command is its text", first[7].content == .command(TextContent(text: [Span(text: "/compact")], showAll: nil)))
  check("a closed output is its first lines", first[8].content == .commandOutput(CommandOutputContent(text: [Span(text: "line 1\nline 2\nline 3")], open: false, showAll: nil)))
  check("a notice has its mark and usage", first[9].content == .notice(NoticeContent(mark: .completed, summary: "Task done", usage: "33 tools · 9 min", open: false, body: nil)))
  check("a turn is its line", first[10].content == .turn(LineContent(text: "Worked 32 s · 18:27")))
  check("a recap is its words, with its link", first[11].content == .recap(TextContent(text: [
    Span(text: "※ Recap  ", marks: [.bold]), Span(text: "The plan is done. Next: read "), Span(text: "https://example.com", link: "https://example.com"),
  ], showAll: nil)))
  check("a cut text has Show all", first[12].content == .user(TextContent(text: [Span(text: "A long message")], showAll: ShowAll(entry: 12, label: "Show all · 20 KB"))))
  check("a Pending Message has its line", first[13].content == .pending(PendingContent(text: "Next step", line: "Sending…")))
}

do {
  let second = try cache.apply(try RowBatch.decode(fixture("batch-2")))
  let before = Dictionary(uniqueKeysWithValues: first.map { ($0.key, $0) })
  check("a later batch lists the new order", second.map(\.key).suffix(3) == ["entry 12", "entry 13", "entry 14"])
  check("a row it does not carry comes from the cache", second[1] == before["entry 1"] && second[0] == before["entry 0"])
  if case .notice(let notice) = second[9].content {
    check("a row with a new rev has its new content", notice.open == true && notice.body?.text == [Span(text: "The task result")])
  } else { check("a row with a new rev has its new content", false) }
  check("a row that left the order leaves the cache", !cache.order.contains { $0.key == "pending p1" })
}

do {
  var empty = RowCache()
  let order = String(decoding: fixture("batch-2"), as: UTF8.self)
  let stampsOnly = #"{"v":1,"order":[{"key":"entry 0","rev":1}],"rows":[]}"#
  check("a stamp with no content anywhere is missing", thrown { _ = try empty.apply(try batch(stampsOnly)) } == .missing(["entry 0"]))
  check("a missing stamp changes nothing", empty.order.isEmpty)
  check("a stamp whose rev the cache does not hold is missing",
        thrown { _ = try cache.apply(try batch(#"{"v":1,"order":[{"key":"entry 0","rev":99}],"rows":[]}"#)) } == .missing(["entry 0"]))
  check("a batch of another version is refused", thrown { _ = try batch(order.replacingOccurrences(of: #""v": 1"#, with: #""v": 2"#)) } == .version(2))
  check("a row of an unknown kind is refused",
        thrown { _ = try batch(#"{"v":1,"order":[],"rows":[{"key":"k","rev":1,"kind":"poll"}]}"#) } == .kind("poll"))
  let halfAnEmoji = #"{"v":1,"order":[],"rows":[{"key":"k","rev":1,"kind":"marker","text":"\ud83d"}]}"#
  check("half an emoji refuses the whole batch, so JS sends none", (try? batch(halfAnEmoji)) == nil)
  check("a replacement character decodes", (try? batch(halfAnEmoji.replacingOccurrences(of: "ud83d", with: "ufffd"))) != nil)
  cache.clear()
  check("after a clear every stamp is missing", thrown { _ = try cache.apply(try batch(stampsOnly)) } == .missing(["entry 0"]))
}

do {
  let events: [ChatListEvent] = [
    .toggle(key: "group 2"),
    .openThread(key: "entry 6"),
    .link(url: "https://example.com"),
    .linkAction(url: "https://example.com", action: .copy),
    .entryAction(key: "entry 4", action: .select),
    .showAll(entry: 11),
    .topReached,
    .atBottom(false),
    .place(SavedPlace(anchor: "entry 4", points: 12.5)),
    .resync,
    .refused(reason: "version 2"),
    .scroll(offset: 1200.5, content: 4000, viewport: 700),
    .dragBegin(offset: 1200),
    .dragEnd(offset: 1100, velocity: -1.25),
    .momentumBegin(offset: 1100),
    .momentumEnd(offset: 900),
    .content(height: 4100),
    .viewport(height: 520),
    .rowHeight(key: "entry 3", height: 64),
    .visible(keys: ["entry 2", "entry 4"]),
    .anchorHeld(anchor: "entry 4", by: -600),
    .swipe(phase: .moved, dx: -42, velocity: -0.8),
  ]
  let wire = try JSONSerialization.jsonObject(with: fixture("events")) as? [[String: Any]] ?? []
  check("there is one fixture event for each Swift event", wire.count == events.count)
  for (event, expected) in zip(events, wire) {
    let type = expected["type"] as? String ?? "?"
    check("the \(type) event is the wire of the fixture", NSDictionary(dictionary: try event.payload()).isEqual(to: expected))
  }
}

placeTests()

print(failures == 0 ? "all passed" : "\(failures) failed")
exit(failures == 0 ? 0 : 1)
