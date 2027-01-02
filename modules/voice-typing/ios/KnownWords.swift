import UIKit

/// The dictionaries of iOS, which tell real words of a language from noise that only looks like it.
enum KnownWords {
  /// iOS can lack a dictionary, and then every word of that language looks wrong. So all of them must know a common
  /// word and refuse a wrong one, or none of them counts.
  private static let work = onMain {
    [("ru", "работа", "рпбтоа"), ("en", "work", "wrxok"), ("es", "trabajo", "trbxajo")].allSatisfy { language, word, noise in
      knows(word, in: language) && !knows(noise, in: language)
    }
  }

  /// The letters of `text` that are in real words of `language`. Nil when iOS cannot tell.
  static func letterCount(in text: String, language: String) -> Int? {
    guard work else { return nil }
    let words = text.lowercased().split { !$0.isLetter && $0 != "'" }.filter { $0.count > 1 }
    return onMain { words.reduce(0) { $0 + (knows(String($1), in: language) ? $1.count : 0) } }
  }

  /// UIKit wants the checker on the main thread. Recognition calls from its own queue, which main never waits for.
  private static func onMain<Result>(_ work: @MainActor () -> Result) -> Result {
    DispatchQueue.main.sync { MainActor.assumeIsolated(work) }
  }

  @MainActor private static let checker = UITextChecker()

  @MainActor private static func knows(_ word: String, in language: String) -> Bool {
    guard let dictionary = UITextChecker.availableLanguages.first(where: { $0.hasPrefix(language) }) else { return false }
    let all = NSRange(location: 0, length: word.utf16.count)
    return checker.rangeOfMisspelledWord(in: word, range: all, startingAt: 0, wrap: false, language: dictionary)
      .location == NSNotFound
  }
}
