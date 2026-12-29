import type { PendingAction } from './pending-action';

export type SaveSays = 'save' | 'saving' | 'try-again' | 'check' | 'checking';

/** Check always looks for the last submission, even after a new edit. */
export function saveButton(action: PendingAction<unknown>, edited: boolean): { says: SaveSays; enabled: boolean } {
  switch (action.kind) {
    case 'pending': return { says: action.step === 'checking' ? 'checking' : 'saving', enabled: false };
    case 'unsure': return { says: 'check', enabled: true };
    case 'failed': if (!edited) return { says: 'try-again', enabled: true };
  }
  return { says: 'save', enabled: true };
}
