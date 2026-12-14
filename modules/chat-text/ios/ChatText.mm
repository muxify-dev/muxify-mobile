#import <React/RCTTextInputComponentView.h>
#import <objc/runtime.h>
#import <react/renderer/textlayoutmanager/RCTAttributedTextUtils.h>

using facebook::react::SharedTouchEventEmitter;
using facebook::react::TouchEventEmitter;

// Gives the read-only TextInput of `SelectableText` link taps and a tap that clears its selection (ADR 0052).
// The Approval cards are its only callers: the Chat View rows are text views of `modules/chat-list` (ADR 0073).
static NSString *const ChatTextNativeID = @"muxify-chat-text";

@interface ChatTextSelectionTap : NSObject <UIGestureRecognizerDelegate>
@property (nonatomic, weak) RCTTextInputComponentView *component;
@end

@implementation ChatTextSelectionTap

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gesture shouldReceiveTouch:(UITouch *)touch
{
  if (![self.component.nativeId isEqualToString:ChatTextNativeID]) {
    return NO;
  }
  UITextView *view = (UITextView *)gesture.view;
  UITextRange *selection = view.selectedTextRange;
  if (selection == nil || selection.isEmpty) {
    return NO;
  }
  CGPoint point = [touch locationInView:view.textInputView ?: view];
  for (UITextSelectionRect *rect in [view selectionRectsForRange:selection]) {
    if (CGRectContainsPoint(rect.rect, point)) {
      return NO;
    }
  }
  return YES;
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gesture
    shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)other
{
  return YES;
}

- (void)clearSelection:(UITapGestureRecognizer *)gesture
{
  UITextView *view = (UITextView *)gesture.view;
  if (view.selectedRange.length != 0) {
    view.selectedRange = NSMakeRange(view.selectedRange.location, 0);
  }
}

@end

static void AddSelectionTap(RCTTextInputComponentView *component, UITextView *view)
{
  static char selectionTapKey;
  if (![component.nativeId isEqualToString:ChatTextNativeID] || objc_getAssociatedObject(view, &selectionTapKey)) {
    return;
  }
  ChatTextSelectionTap *selectionTap = [ChatTextSelectionTap new];
  selectionTap.component = component;
  UITapGestureRecognizer *tap = [[UITapGestureRecognizer alloc] initWithTarget:selectionTap
                                                                      action:@selector(clearSelection:)];
  tap.delegate = selectionTap;
  tap.cancelsTouchesInView = NO;
  tap.delaysTouchesEnded = NO;
  [view addGestureRecognizer:tap];
  objc_setAssociatedObject(view, &selectionTapKey, selectionTap, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

@implementation RCTTextInputComponentView (MuxifyChatText)

+ (void)load
{
  SEL selector = @selector(touchEventEmitterAtPoint:);
  Method hitTest = class_getInstanceMethod(self, @selector(muxify_spanEmitterAtPoint:));
  // Leave React Native's implementation in place once it adds the selector.
  class_addMethod(self, selector, method_getImplementation(hitTest), method_getTypeEncoding(hitTest));
}

- (SharedTouchEventEmitter)muxify_spanEmitterAtPoint:(CGPoint)point
{
  NSObject *element = self.accessibilityElement;
  if (![element isKindOfClass:[UITextView class]]) {
    return [super touchEventEmitterAtPoint:point];
  }
  UITextView *textView = (UITextView *)element;
  NSAttributedString *text = textView.attributedText;
  if (textView.isEditable || textView.isScrollEnabled || text.length == 0) {
    return [super touchEventEmitterAtPoint:point];
  }

  AddSelectionTap(self, textView);
  CGPoint textPoint = [self convertPoint:point toView:textView.textInputView ?: textView];
  UITextRange *range = [textView characterRangeAtPoint:textPoint];
  if (range == nil || !CGRectContainsPoint([textView firstRectForRange:range], textPoint)) {
    return [super touchEventEmitterAtPoint:point];
  }
  NSInteger offset = [textView offsetFromPosition:textView.beginningOfDocument toPosition:range.start];
  if (offset < 0 || static_cast<NSUInteger>(offset) >= text.length) {
    return [super touchEventEmitterAtPoint:point];
  }

  NSData *wrappedEmitter = [text attribute:RCTAttributedStringEventEmitterKey atIndex:offset effectiveRange:nullptr];
  auto emitter = std::dynamic_pointer_cast<const TouchEventEmitter>(RCTUnwrapEventEmitter(wrappedEmitter));
  return emitter ? emitter : [super touchEventEmitterAtPoint:point];
}

@end
