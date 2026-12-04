import { useState, type ReactNode } from 'react';
import { StyleSheet, TextInput, type TextInputProps } from 'react-native';

type Props = Pick<TextInputProps,
  'style' | 'testID' | 'onPress' | 'onPressIn' | 'onSelectionChange' |
  'accessibilityLabel' | 'accessibilityRole' | 'accessibilityState' | 'onAccessibilityTap'
> & {
  children: ReactNode;
};

export function SelectableText({ style, children, onSelectionChange, ...props }: Props) {
  const [hasSelection, setHasSelection] = useState(false);
  return (
    <TextInput
      {...props}
      nativeID="muxify-chat-text"
      multiline
      editable={false}
      scrollEnabled={false}
      rejectResponderTermination={hasSelection}
      onSelectionChange={(event) => {
        const { start, end } = event.nativeEvent.selection;
        setHasSelection(start !== end);
        onSelectionChange?.(event);
      }}
      onBlur={() => setHasSelection(false)}
      style={[styles.plain, style]}>
      {children}
    </TextInput>
  );
}

const styles = StyleSheet.create({ plain: { padding: 0 } });
