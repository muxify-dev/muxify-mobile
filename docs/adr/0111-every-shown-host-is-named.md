# Every shown Host is named

Decided on 2026-12-28, at the user's request. It changes one rule of
[ADR 0086](0086-a-hosts-name-marks-its-cards-on-home-not-a-colour.md): the first shown Host carried no name.

## Problem

With two or more Hosts shown, a row with no name meant "the first Host in the Settings order". A phone has no local
machine, so a user had to remember that order to read the row. The headers and sheets of a Terminal named no Host at
all, so nothing on them said where the next Session or command would go.

## Decision

While Home shows more than one Host, each place says its Host:

- **Home:** the rows of every shown Host carry the name, the first Host's too. Its look and its place stay as ADR 0086
  says.
- **The header** of the Terminal, the Chat View, a sub-agent's chat and the Web View: the name starts the second line,
  "M5 · claude · muxify". It takes at most 112 points, and the Session's
  name is cut before it.
- **The Title Sheet:** a grey line under "Choose".
- **The Edge Drawer:** after the word above its title, "TOPIC · M5".
- **Add a Session, New Window in… and Move to Topic:** a Host row at the top of the form. It only tells the Host, as
  the Topic or the Session is already on it.

While Home shows one Host, no place names it. A Host that is hidden on Home, which a link can open, is named as soon as
Home shows another one.

## Alternatives

- **The first shown Host stays with no name.** Rejected: the empty place says nothing on its own.
- **The Host in the title of each sheet.** Rejected: the title is between two buttons, and a long name cuts it.

## Consequences

- The program and the Session in the header get less room while two Hosts are shown.
