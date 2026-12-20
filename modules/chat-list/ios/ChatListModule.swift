import ExpoModulesCore
import UIKit

/// The Expo module of the native Chat View list (ADR 0072). `src/components/chat-list.tsx` is its JS side.
public class ChatListModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ChatList")
    View(ChatListView.self) {
      Events("onChatListEvent")
      Prop("batch") { (view: ChatListView, json: String) in view.batchJSON = json }
      Prop("place") { (view: ChatListView, place: PlaceRecord?) in
        view.initialPlace = place.map { SavedPlace(anchor: $0.anchor, points: $0.points) }
      }
      Prop("swipes") { (view: ChatListView, swipes: Bool) in view.swipes = swipes }
      Prop("foreground") { (view: ChatListView, color: UIColor) in view.palette.foreground = color }
      Prop("dim") { (view: ChatListView, color: UIColor) in view.palette.dim = color }
      Prop("grey") { (view: ChatListView, color: UIColor) in view.palette.grey = color }
      Prop("blue") { (view: ChatListView, color: UIColor) in view.palette.blue = color }
      Prop("accent") { (view: ChatListView, color: UIColor) in view.palette.accent = color }
      Prop("topInset") { (view: ChatListView, inset: Double) in view.topInset = CGFloat(inset) }
      Prop("shown") { (view: ChatListView, shown: Bool) in view.shown = shown }
      OnViewDidUpdateProps { (view: ChatListView) in view.propsUpdated() }
      AsyncFunction("scrollToBottom") { (view: ChatListView, animated: Bool) in view.scrollToBottom(animated: animated) }
    }
  }
}

/// The saved place as the `place` prop carries it.
struct PlaceRecord: Record {
  @Field var anchor: String = ""
  @Field var points: Double = 0
}
