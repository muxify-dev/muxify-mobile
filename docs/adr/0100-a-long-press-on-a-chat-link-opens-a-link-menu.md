# A long press on a link in the Chat View opens a link menu

Decided on 2026-12-22, as decision D1 of the planning page on link and text copy. It replaces the long press parts of [ADR 0061](0061-one-link-rule-for-every-view-of-a-pane.md) and [ADR 0072](0072-the-chat-view-gets-a-native-engine-that-keeps-the-reading-position.md), for the Chat View only.

## Problem

A long press on a link in the Chat View did nothing: no selection, no menu, and the link did not open. ADR 0072 said that the press selects, as on any other word. But `RowText` returned no menu from `textView(_:menuConfigurationFor:defaultMenu:)` and `false` from `shouldInteractWith`, and UIKit then ends the press on a link. The user had no way to copy or share a link in a message without opening it.

## Decision

- **A long press on a link opens its link menu, with no preview.** `RowText` returns `UITextItem.MenuConfiguration(preview: nil, menu:)` for a link: `init(menu:)` keeps the default preview, which loads the page. The menu has the link as its title and the items of the Web View's Page Options: **Open**, **Copy Link**, **Share…** and **Open in Safari**. A Markdown link and a bare URL get the same menu.
- **JS does each item.** Open sends the `link` event, as a tap does, so it goes through the Link Rule (a Phone Tab for an http or https link). The other items send the new Row Contract event `linkAction { url, action }`, with `action` `copy`, `share` or `safari`. JS runs them with `runLinkAction` in `src/browser/link-actions.ts`, the same actions as Page Options: Copy Link ends as the Note "Link copied", and a failure as an Event.
- **Open in Safari is off for a Host-only address.** The encoder sets `local: true` on a link Span when `safariCanOpen` is false, and native turns the item off. Native keeps no copy of the reachability rule.
- **A selection over a link starts on a word next to it.** A long press on a link does not select. A handle drags over the link, and Copy copies its text.
- **The Approval cards stay as they are.** They are React Native text, not rows of the Chat View.

## Considered Options

- **A link menu with a preview of the page.** Rejected on the planning page: a preview loads the page, and a Host-only address cannot load on the phone.
- **The long press selects the link.** Rejected: the user then has Copy but no Open, Share or Copy Link, and the selection of the iOS word breaks cuts a URL into pieces.
- **Native copies and shares the link itself.** Rejected: the Note, the Event of a failure and the Log line of Page Options would then have a second copy in Swift.
