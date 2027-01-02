# Voice typing runs on the phone and writes into the Draft

Status: accepted

Gleb wants to speak to an Agent in Russian, English and Spanish, and iOS dictation writes the words of this work wrong.

The app has TinyASR, a small recognizer in Rust, as the native module `modules/voice-typing`. `build.sh` builds it from one pinned commit at `pod install`, as `modules/tailnet` builds its Go code, so a build needs Rust.

- **On the phone.** No sound leaves the device, and none is saved. The sound of the last recording stays in memory until the user types, sends, leaves the Pane or records again, because "Heard as" writes it again in another language.
- **The files come at the first tap.** They are 71 MB for the three languages, more than the rest of the app. Each file is checked against a pinned hash, and iCloud does not back them up.
- **The language comes from the sound.** Detection needs 3 seconds of speech. On 100 clips of read speech for each language it was then right each time, and after 1 second it was wrong for 9 of 100 Spanish clips. A shorter recording is judged when it ends. "Heard as" corrects a wrong guess. A wrong language can give no words at all: then the text stays, and a line says so.
- **It writes into the Draft and never into the Pane.** The last words of a recording still change while the user speaks, and a program in the Pane would get each change as keys. So the microphone in the Key Row, and Dictate on the Grip, open the Composer. The user always presses Send.
- **Any other change of the Draft ends it.** Typing, a paste and a Send all go through the Draft, so voice typing watches that one place and not each cause.
- **The round button's place is never empty.** Send shows there, off, when there is nothing to send and no Stop, so the microphone beside it does not move. This changes ADR 0046 and ADR 0054, where the place was empty or held Stop alone. While the phone listens, ✓ is in the place of the microphone and ✕ is at the left end of the field. So one place starts and stops, and Stop stays in reach.
