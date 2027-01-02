# Voice typing runs on the phone and writes into the Draft

Status: accepted

Gleb wants to speak to an Agent in Russian, English and Spanish, and iOS dictation writes the words of this work wrong.

The app has TinyASR, a small recognizer in Rust, as the native module `modules/voice-typing`. `build.sh` builds it from one pinned commit at `pod install`, as `modules/tailnet` builds its Go code, so a build needs Rust.

- **On the phone.** No sound leaves the device, and none is saved. The sound of the last recording stays in memory until the user types, sends, leaves the Pane or records again, because "Heard as" writes it again in another language.
- **The files come at the first tap.** They are 107 MB for the three languages, one recognizer for each, more than the rest of the app. Each file is checked against a pinned hash, and iCloud does not back them up.
- **The language comes from the sound and the words.** After 3 seconds of speech, each of the three languages writes what was heard. The choice counts how each language sounds, and how many letters are in real words of that language, by the dictionaries of iOS. The sound alone was right for read speech and wrong for most accents. No words show before the choice. A shorter recording is judged when it ends, and there the sound counts for more. A strong accent can still give a wrong language, and "Heard as" corrects it. Each recording has one language: the Russian recognizer also writes English words and sentences, and the English one writes no Russian. English has its own file because it made 5.5 mistakes in 100 words, against 8.2 with the file that also has Russian. A wrong language can give no words at all: then the text stays, and a line says so.
- **The text that the user saw stays.** The language of the words on the screen is final. After ✓ only the last words of that language can change. When the last step gives less than 80% of the words that were there, the words on the screen stay.
- **It writes into the Draft and never into the Pane.** The last words of a recording still change while the user speaks, and a program in the Pane would get each change as keys. So the microphone in the Key Row, and Dictate on the Grip, open the Composer. The user always presses Send.
- **Any other change of the Draft ends it.** Typing, a paste and a Send all go through the Draft, so voice typing watches that one place and not each cause.
- **The round button's place is never empty.** Send shows there, off, when there is nothing to send and no Stop, so the microphone beside it does not move. This changes ADR 0046 and ADR 0054, where the place was empty or held Stop alone. While the phone listens, ✓ is in the place of the microphone and ✕ is at the left end of the field. So one place starts and stops, and Stop stays in reach.
