import { Button } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';

import { menu, useProblemMenu } from '@/ssh/link-faults/menu';

export function ResetProblems() {
  const { canReset } = useProblemMenu();
  return <Button onPress={menu.reset} modifiers={[disabled(!canReset)]} label="Reset all problems" />;
}
