#import <React/RCTTextInputComponentView.h>
#import <objc/runtime.h>
#import <react/renderer/textlayoutmanager/RCTAttributedTextUtils.h>

using facebook::react::SharedTouchEventEmitter;
using facebook::react::TouchEventEmitter;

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
