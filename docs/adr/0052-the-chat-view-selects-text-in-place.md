# The Chat View selects text in place

This decision replaces the text selection part of [ADR 0050](0050-the-chat-view-draws-harness-entries-folds-tool-runs-and-selects-text-in-a-sheet.md) on iOS. [ADR 0073](0073-the-native-list-is-the-only-chat-view-list.md) replaces "The text view" for the rows and "Pane Swipe": a row is a `UITextView` of the native list. "The text view" still holds for the Approval cards.

A long press or double tap on Entry text selects a word. The iOS handles change the range, and Copy in the system menu copies that range. A range stays within one text view. A tap outside the selected range clears it on release, including a tap in the same block. A tap on Show all still reads a clipped Entry in a sheet.

## The text view

Chat View text uses a read-only, multiline React Native TextInput. Fabric measures it at the available width. UIKit does the selection. Markdown keeps its styled Text spans inside the input, with a text view for each block or table cell.

In React Native 0.86.3, the TextInput inherits a touch lookup that returns the input's emitter. Fabric already puts each span's emitter in the attributed string. The ChatText Objective-C++ category adds `touchEventEmitterAtPoint:` to the TextInput component if it inherits the method. It gets the UIKit text view from React Native's accessibility accessor and uses the inherited emitter when the touch is outside a span. It compiles against the prebuilt React Native Core.

The first touch on a Chat View input installs a tap recognizer. It checks the UIKit selection rectangles and clears the range when a single tap ends outside them. Fabric and UIKit still receive the touch.

On a React Native upgrade, check the accessor, the attributed emitter key and wrapper, and the touch emitter type. The build catches a change to those headers. A labeled link tap checks the runtime behavior of the lookup.

## Pane Swipe

On iOS, TextInput Pressability keeps the JavaScript responder by default. Fabric can still deliver the complete drag while the Chat View's capture request fails. An input without a selected range lets the Chat View take a horizontal drag through the existing Pane Swipe thresholds. When UIKit has a selected range, that input keeps its responder so a handle drag can change the range. The input yields again when the range closes or it loses focus.

## Options considered

- React Native Text with selectable enabled offers whole-block Copy on iOS Fabric. It cannot change a selection with handles.
- A separate Expo text view measured its height after the first layout in the prototype. The appended Entry moved through an intermediate position.
- A React Native source patch dispatched link taps through the same hit test. The app-owned category fits the prebuilt framework.
