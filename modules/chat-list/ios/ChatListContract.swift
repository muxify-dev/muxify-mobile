import Foundation

// The Row Contract of the native Chat View engine (ADR 0072), as the native list reads it.
// `src/chat/chat-list-contract.ts` is the same contract in TypeScript. The fixtures in
// `tests/fixtures` pin the wire: Jest writes them from the encoder, and `tests/main.swift`
// decodes them. Foundation only, so the tests run on the Mac with no simulator.

enum RowContract {
  /// The wire version. A batch of another version is refused.
  static let version = 1
}

enum RowContractError: Error, Equatable {
  case version(Int)
  case kind(String)
  /// Stamps of the order whose content the cache does not hold. The view sends `resync`.
  case missing([String])
}

enum Mark: String, Decodable, Equatable {
  case bold, italic, code, strike
}

struct Span: Decodable, Equatable {
  let text: String
  let marks: [Mark]
  let link: String?
  /// A link to a Host-only address: its menu has Open in Safari off.
  let local: Bool

  init(text: String, marks: [Mark] = [], link: String? = nil, local: Bool = false) {
    self.text = text
    self.marks = marks
    self.link = link
    self.local = local
  }

  private enum Keys: String, CodingKey { case text, marks, link, local }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    text = try c.decode(String.self, forKey: .text)
    marks = try c.decodeIfPresent([Mark].self, forKey: .marks) ?? []
    link = try c.decodeIfPresent(String.self, forKey: .link)
    local = try c.decodeIfPresent(Bool.self, forKey: .local) ?? false
  }
}

enum Align: String, Decodable, Equatable {
  case left, center, right
}

/// The Markdown block model (D1). JS maps `marked`'s tokens to it.
indirect enum Block: Decodable, Equatable {
  case paragraph([Span])
  case heading(level: Int, spans: [Span])
  case list(ordered: Bool, start: Int, items: [[Block]])
  case quote([Block])
  case code(text: String, lang: String?)
  case table(align: [Align?], head: [[Span]], rows: [[[Span]]])
  case rule

  private enum Keys: String, CodingKey { case kind, spans, level, ordered, start, items, blocks, text, lang, align, head, rows }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    let kind = try c.decode(String.self, forKey: .kind)
    switch kind {
    case "paragraph": self = .paragraph(try c.decode([Span].self, forKey: .spans))
    case "heading": self = .heading(level: try c.decode(Int.self, forKey: .level), spans: try c.decode([Span].self, forKey: .spans))
    case "list":
      self = .list(ordered: try c.decode(Bool.self, forKey: .ordered), start: try c.decode(Int.self, forKey: .start),
                   items: try c.decode([[Block]].self, forKey: .items))
    case "quote": self = .quote(try c.decode([Block].self, forKey: .blocks))
    case "code": self = .code(text: try c.decode(String.self, forKey: .text), lang: try c.decodeIfPresent(String.self, forKey: .lang))
    case "table":
      self = .table(align: try c.decode([Align?].self, forKey: .align), head: try c.decode([[Span]].self, forKey: .head),
                    rows: try c.decode([[[Span]]].self, forKey: .rows))
    case "rule": self = .rule
    default: throw RowContractError.kind(kind)
    }
  }
}

/// "Show all · 12 KB" at the end of a cut text. A tap sends `showAll` with `entry`.
struct ShowAll: Decodable, Equatable {
  let entry: Int
  let label: String
}

struct Part: Decodable, Equatable {
  let text: [Span]
  let showAll: ShowAll?
}

// The content of each row kind. Every word is made in JS; a cell only draws it.

struct TextContent: Decodable, Equatable {
  let text: [Span]
  let showAll: ShowAll?
}

struct AssistantContent: Decodable, Equatable {
  let blocks: [Block]
  let showAll: ShowAll?
}

struct ToolContent: Decodable, Equatable {
  let name: String
  let summary: String
  /// Nil while the tool runs.
  let size: String?
  let open: Bool
  let nested: Bool
  /// Only while the row is open.
  let call: Part?
  let result: Part?
}

struct ThreadContent: Decodable, Equatable {
  let name: String
  let title: String
  let trail: String
  let live: String?
}

struct LineContent: Decodable, Equatable {
  let text: String
}

struct CommandOutputContent: Decodable, Equatable {
  let text: [Span]
  /// Nil when the whole output fits.
  let open: Bool?
  let showAll: ShowAll?
}

enum NoticeMark: String, Decodable, Equatable {
  case completed, failed, other
}

struct NoticeContent: Decodable, Equatable {
  let mark: NoticeMark
  let summary: String
  let usage: String
  /// Nil when the notice has no result to open.
  let open: Bool?
  let body: Part?
}

struct ToolGroupContent: Decodable, Equatable {
  let title: String
  let detail: String
  let open: Bool
}

struct PendingContent: Decodable, Equatable {
  let text: String
  let line: String
}

/// What one cell draws, for each of the 12 kinds of `ChatRow`.
enum RowContent: Decodable, Equatable {
  case user(TextContent)
  case assistant(AssistantContent)
  case tool(ToolContent)
  case thread(ThreadContent)
  case marker(LineContent)
  case turn(LineContent)
  case command(TextContent)
  case commandOutput(CommandOutputContent)
  case notice(NoticeContent)
  case recap(TextContent)
  case toolGroup(ToolGroupContent)
  case pending(PendingContent)

  private enum Keys: String, CodingKey { case kind }

  /// The row is flat on the wire: `kind` and the content's fields sit next to `key` and `rev`.
  init(from decoder: Decoder) throws {
    let kind = try decoder.container(keyedBy: Keys.self).decode(String.self, forKey: .kind)
    switch kind {
    case "user": self = .user(try TextContent(from: decoder))
    case "assistant": self = .assistant(try AssistantContent(from: decoder))
    case "tool": self = .tool(try ToolContent(from: decoder))
    case "thread": self = .thread(try ThreadContent(from: decoder))
    case "marker": self = .marker(try LineContent(from: decoder))
    case "turn": self = .turn(try LineContent(from: decoder))
    case "command": self = .command(try TextContent(from: decoder))
    case "commandOutput": self = .commandOutput(try CommandOutputContent(from: decoder))
    case "notice": self = .notice(try NoticeContent(from: decoder))
    case "recap": self = .recap(try TextContent(from: decoder))
    case "toolGroup": self = .toolGroup(try ToolGroupContent(from: decoder))
    case "pending": self = .pending(try PendingContent(from: decoder))
    default: throw RowContractError.kind(kind)
    }
  }
}

extension RowContent {
  /// A message: a bubble, the Agent's text, a command or its output, or a recap. Its edit menu has Copy Message and Select Text.
  var isMessage: Bool {
    switch self {
    case .user, .assistant, .command, .commandOutput, .recap: return true
    default: return false
    }
  }
}

/// A row's place in the order. `rev` changes each time the row's content changes.
struct RowStamp: Decodable, Hashable {
  let key: String
  let rev: Int
}

struct WireRow: Decodable, Equatable {
  let key: String
  let rev: Int
  let content: RowContent

  private enum Keys: String, CodingKey { case key, rev }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    key = try c.decode(String.self, forKey: .key)
    rev = try c.decode(Int.self, forKey: .rev)
    content = try RowContent(from: decoder)
  }

  var stamp: RowStamp { RowStamp(key: key, rev: rev) }
}

/// One update of the list: the order of every row, oldest first, and the content of the rows native does not have.
struct RowBatch: Decodable {
  let order: [RowStamp]
  let rows: [WireRow]

  private enum Keys: String, CodingKey { case v, order, rows }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    let v = try c.decode(Int.self, forKey: .v)
    guard v == RowContract.version else { throw RowContractError.version(v) }
    order = try c.decode([RowStamp].self, forKey: .order)
    rows = try c.decode([WireRow].self, forKey: .rows)
  }

  /// JS sends the batch as one JSON string: one string crosses the bridge, not a tree of objects.
  static func decode(_ json: Data) throws -> RowBatch {
    try JSONDecoder().decode(RowBatch.self, from: json)
  }
}

/// The rows a native list holds. JS sends the content of a row only when its key or `rev` is new to the list.
struct RowCache {
  private(set) var order: [RowStamp] = []
  private var rows: [String: WireRow] = [:]

  /// The rows of the batch in order. A batch with a stamp that neither it nor the cache holds
  /// changes nothing and throws `missing`. A row that leaves the order leaves the cache.
  mutating func apply(_ batch: RowBatch) throws -> [WireRow] {
    var known = rows
    for row in batch.rows { known[row.key] = row }
    var listed: [WireRow] = []
    var missing: [String] = []
    listed.reserveCapacity(batch.order.count)
    for stamp in batch.order {
      if let row = known[stamp.key], row.rev == stamp.rev { listed.append(row) } else { missing.append(stamp.key) }
    }
    guard missing.isEmpty else { throw RowContractError.missing(missing) }
    order = batch.order
    rows = Dictionary(uniqueKeysWithValues: listed.map { ($0.key, $0) })
    return listed
  }

  /// The view lost its rows: the next batch must carry every row. The view sends `resync`.
  mutating func clear() {
    order = []
    rows = [:]
  }
}

/// Where the user reads: `points` from the top of the Anchor Row to the top of the view.
struct SavedPlace: Encodable, Equatable {
  let anchor: String
  let points: Double
}

/// What the native list sends to JS. Offsets are `contentOffset.y`, points from the top of the content.
enum ChatListEvent: Encodable, Equatable {
  enum SwipePhase: String, Encodable { case began, moved, ended, cancelled }
  /// An item of a link's menu, other than Open: Open sends `link`, as a tap does.
  enum LinkAction: String, Encodable { case copy, share, safari }
  /// An item that the edit menu of a selection in a message adds: Copy Message, or Select Text (ADR 0101).
  enum EntryAction: String, Encodable { case copy, select }

  case toggle(key: String)
  case openThread(key: String)
  case link(url: String)
  case linkAction(url: String, action: LinkAction)
  case entryAction(key: String, action: EntryAction)
  case showAll(entry: Int)
  case topReached
  case atBottom(Bool)
  case place(SavedPlace)
  case resync
  case refused(reason: String)
  case scroll(offset: Double, content: Double, viewport: Double)
  case dragBegin(offset: Double)
  case dragEnd(offset: Double, velocity: Double)
  case momentumBegin(offset: Double)
  case momentumEnd(offset: Double)
  case content(height: Double)
  case viewport(height: Double)
  case rowHeight(key: String, height: Double)
  case visible(keys: [String])
  case anchorHeld(anchor: String, by: Double)
  case swipe(phase: SwipePhase, dx: Double, velocity: Double)

  private enum Keys: String, CodingKey {
    case type, key, url, action, entry, atBottom, place, offset, content, viewport, velocity, height, keys, anchor, by, phase, dx, reason
  }

  func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: Keys.self)
    switch self {
    case .toggle(let key):
      try c.encode("toggle", forKey: .type); try c.encode(key, forKey: .key)
    case .openThread(let key):
      try c.encode("openThread", forKey: .type); try c.encode(key, forKey: .key)
    case .link(let url):
      try c.encode("link", forKey: .type); try c.encode(url, forKey: .url)
    case .linkAction(let url, let action):
      try c.encode("linkAction", forKey: .type); try c.encode(url, forKey: .url); try c.encode(action, forKey: .action)
    case .entryAction(let key, let action):
      try c.encode("entryAction", forKey: .type); try c.encode(key, forKey: .key); try c.encode(action, forKey: .action)
    case .showAll(let entry):
      try c.encode("showAll", forKey: .type); try c.encode(entry, forKey: .entry)
    case .topReached:
      try c.encode("topReached", forKey: .type)
    case .atBottom(let atBottom):
      try c.encode("atBottom", forKey: .type); try c.encode(atBottom, forKey: .atBottom)
    case .place(let place):
      try c.encode("place", forKey: .type); try c.encode(place, forKey: .place)
    case .resync:
      try c.encode("resync", forKey: .type)
    case .refused(let reason):
      try c.encode("refused", forKey: .type); try c.encode(reason, forKey: .reason)
    case .scroll(let offset, let content, let viewport):
      try c.encode("scroll", forKey: .type); try c.encode(offset, forKey: .offset)
      try c.encode(content, forKey: .content); try c.encode(viewport, forKey: .viewport)
    case .dragBegin(let offset):
      try c.encode("dragBegin", forKey: .type); try c.encode(offset, forKey: .offset)
    case .dragEnd(let offset, let velocity):
      try c.encode("dragEnd", forKey: .type); try c.encode(offset, forKey: .offset); try c.encode(velocity, forKey: .velocity)
    case .momentumBegin(let offset):
      try c.encode("momentumBegin", forKey: .type); try c.encode(offset, forKey: .offset)
    case .momentumEnd(let offset):
      try c.encode("momentumEnd", forKey: .type); try c.encode(offset, forKey: .offset)
    case .content(let height):
      try c.encode("content", forKey: .type); try c.encode(height, forKey: .height)
    case .viewport(let height):
      try c.encode("viewport", forKey: .type); try c.encode(height, forKey: .height)
    case .rowHeight(let key, let height):
      try c.encode("rowHeight", forKey: .type); try c.encode(key, forKey: .key); try c.encode(height, forKey: .height)
    case .visible(let keys):
      try c.encode("visible", forKey: .type); try c.encode(keys, forKey: .keys)
    case .anchorHeld(let anchor, let by):
      try c.encode("anchorHeld", forKey: .type); try c.encode(anchor, forKey: .anchor); try c.encode(by, forKey: .by)
    case .swipe(let phase, let dx, let velocity):
      try c.encode("swipe", forKey: .type); try c.encode(phase, forKey: .phase)
      try c.encode(dx, forKey: .dx); try c.encode(velocity, forKey: .velocity)
    }
  }

  /// The event as the dictionary that an Expo view event carries.
  func payload() throws -> [String: Any] {
    let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(self))
    return object as? [String: Any] ?? [:]
  }
}
