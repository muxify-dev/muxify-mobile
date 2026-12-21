/** @jest-environment node */
import { join } from 'path';

import { ESLint } from 'eslint';

/**
 * The lint rules of the Pending Action (`eslint.config.js`, R6). The "before" code is what `origin/master` had in
 * the sheets and in `use-title-sheet.ts`: each must fail with the name of the fix, and the moved code must pass.
 */
const root = join(__dirname, '..', '..');
const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: require(join(root, 'eslint.config.js')) });

async function errors(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return result!.messages.filter((m) => m.ruleId === 'no-restricted-syntax').map((m) => m.message);
}

const SHEET_FIX = 'Give the write to SheetWrite';
const HOOK_FIX = 'Use usePendingAction';

const SHEETS: Record<string, string> = {
  'gestureEnabled from the write (rename.tsx)': "export const A = () => <Stack.Screen options={{ title: 'Rename', gestureEnabled: write.kind !== 'running' }} />;\n",
  'gestureEnabled from a Go to pick (go-to.tsx)': "export const A = () => <Stack.Screen options={{ title: 'Go to', gestureEnabled: go.pick.write.kind !== 'running' }} />;\n",
  'Cancel disabled while the write runs (rename.tsx)': "export const A = () => <Stack.Toolbar.Button disabled={write.kind === 'running'} onPress={back}>Cancel</Stack.Toolbar.Button>;\n",
  'Save disabled while the write holds (topic-edit.tsx)': "export const A = () => <Stack.Toolbar.Button variant=\"done\" disabled={writeLocked} onPress={save}>Save</Stack.Toolbar.Button>;\n",
};

const BUSY_REFS: Record<string, string> = {
  'chooserBusy (use-title-sheet.ts)': 'export const useThing = () => { const chooserBusy = useRef(false); return chooserBusy; };\n',
  'a running ref': 'export const useThing = () => { const running = useRef(false); return running; };\n',
  'an inFlight ref': 'export const useThing = () => { const inFlight = useRef(false); return inFlight; };\n',
};

describe('the Pending Action lint rules', () => {
  it.each(Object.entries(SHEETS))('fails %s in src/app', async (_name, code) => {
    expect(await errors('src/app/some-sheet.tsx', code)).toEqual(expect.arrayContaining([expect.stringContaining(SHEET_FIX)]));
  });

  it.each(Object.entries(BUSY_REFS))('fails %s in a hook', async (_name, code) => {
    expect(await errors('src/hooks/use-thing.ts', code)).toEqual(expect.arrayContaining([expect.stringContaining(HOOK_FIX)]));
  });

  it('lets the Pending Action and tests hold the flag, and tests the gesture', async () => {
    const gesture = SHEETS['gestureEnabled from the write (rename.tsx)']!;
    expect(await errors('src/hooks/use-pending-action.ts', BUSY_REFS['a running ref']!)).toEqual([]);
    expect(await errors('src/app/some-sheet.test.tsx', gesture)).toEqual([]);
  });

  // D2 B: no sheet holds a lock, SheetWrite included. The code is what SheetWrite had on origin/master.
  it.each(Object.entries({
    'a swipe-down lock': "export const A = () => <Stack.Screen options={{ title, gestureEnabled: !runs(action) }} />;\n",
    'Cancel off while the write runs': "export const A = () => <Stack.Toolbar.Button disabled={cancel.staysOn ? undefined : runs(action)} onPress={cancel.onPress}>x</Stack.Toolbar.Button>;\n",
  }))('fails %s in SheetWrite', async (_name, code) => {
    expect(await errors('src/components/sheet-write.tsx', code)).toEqual(expect.arrayContaining([expect.stringContaining('can always be left')]));
  });

  it('lets SheetWrite turn Save off while the write holds', async () => {
    const save = '<Stack.Toolbar.Button variant="done" disabled={holds(action) || save.disabled === true} onPress={save.onPress}>x</Stack.Toolbar.Button>';
    expect(await errors('src/components/sheet-write.tsx', `export const A = () => ${save};\n`)).toEqual([]);
  });

  it('does not flag a toolbar button, a gesture or a ref that has no write', async () => {
    const code = [
      'export const A = () => <Stack.Toolbar.Button disabled={empty} onPress={save}>Save</Stack.Toolbar.Button>;',
      "export const B = () => <Stack.Screen options={{ gestureEnabled: mode === 'edge' }} />;",
      'export const useThing = () => { const mounted = useRef(false); const last = useRef(null); return [mounted, last]; };',
      '',
    ].join('\n');
    expect(await errors('src/app/some-sheet.tsx', code)).toEqual([]);
    expect(await errors('src/hooks/use-thing.ts', code)).toEqual([]);
  });

  it('keeps the Alert, Host door and Outbox rules in src/app and src/hooks', async () => {
    const code = "export const f = (door: any, host: any) => door.write(host, {});\nexport const g = () => Alert.alert('x');\n";
    expect((await errors('src/hooks/use-thing.ts', code)).length).toBe(2);
  });
});
