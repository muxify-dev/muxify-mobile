// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const ALERT = "CallExpression[callee.object.name='Alert'][callee.property.name=/^(alert|prompt)$/]";
const ALERT_MESSAGE =
  'A failure the user must act on is an Event; a done thing or a copy result is a Note. Use NoticeLayer (ADR 0060).';

const ALERT_SELECTORS = [
  `${ALERT}[arguments.length<3]`,
  `${ALERT}[arguments.length>=3]:not([arguments.2.type='ArrayExpression'])`,
  `${ALERT}[arguments.2.type='ArrayExpression'][arguments.2.elements.length<2]`,
  `${ALERT} > ArrayExpression > SpreadElement`,
  "VariableDeclarator[init.name='Alert'] > ObjectPattern > Property[key.name=/^(alert|prompt)$/]",
];

// Host door: every Host Call goes through src/ssh/host-call.ts. A Host Server's `request(payload)` takes one
// argument and its `subscribe(payload, onItem)` takes two, which no store's `subscribe(listener)` does.
const HOST_DOOR_SELECTORS = [
  "CallExpression[callee.property.name='request'][arguments.length=1]",
  "CallExpression[callee.property.name='subscribe'][arguments.length>=2]",
  "CallExpression[callee.property.name='onServer']",
  "ImportDeclaration[source.value=/host-server(-channel)?$/] > ImportSpecifier[imported.name='HostServer']",
];
const HOST_DOOR_MESSAGE =
  'Use door.read, door.write or door.change (src/ssh/host-call.ts): every Host Call goes through the Host door.';

// The Outbox: a Host Write or a Say goes into the Outbox as a Change, which sends it through `door.write` or `door.say`. Only src/outbox/
// calls it, so a write has an idempotency key and a rule after a break. Both the `door` name and `hostDoor(...)` count.
const OUTBOX_SELECTORS = [
  "CallExpression[callee.property.name='write'][callee.object.name='door']",
  "CallExpression[callee.property.name='write'][callee.object.callee.name='hostDoor']",
  "CallExpression[callee.property.name='say'][callee.object.name='door']",
  "CallExpression[callee.property.name='say'][callee.object.callee.name='hostDoor']",
];
const OUTBOX_MESSAGE =
  'Put a Change into the Outbox (outboxOf(host).send, src/outbox/outbox.ts): only the Outbox calls door.write and door.say, so the change has a rule after a break.';

// A Pending Action (R6): a sheet gives its write to SheetWrite, which holds the lock in one place, and a hook that
// gates a Host wait uses usePendingAction. A lint rule reads names, not types: a write's name has "write", "running"
// or "pending" in it, and a busy ref is a `useRef(false)` named for being busy.
const WRITE_NAME = '/[wW]rite|[Rr]unning|[Pp]ending/';
const PENDING_SELECTORS = [
  {
    selector: `Property[key.name='gestureEnabled'] Identifier[name=${WRITE_NAME}]`,
    message: 'Give the write to SheetWrite (src/components/sheet-write.tsx): it holds the lock that a write puts on a sheet.',
  },
  {
    selector: `JSXOpeningElement[name.property.name='Button'] > JSXAttribute[name.name='disabled'] Identifier[name=${WRITE_NAME}]`,
    message: 'Give the write to SheetWrite (src/components/sheet-write.tsx): it holds the lock that a write puts on a sheet.',
  },
  {
    selector: "VariableDeclarator[id.name=/(busy|running|inflight|sending)$/i][init.callee.name='useRef'][init.arguments.0.value=false]",
    message: 'Use usePendingAction (src/hooks/use-pending-action.ts): its own policy turns away a second tap while one is pending.',
  },
];

// R6, D2 B: no sheet holds a lock, so SheetWrite sets no swipe-down lock and does not disable Cancel. A write only
// holds Save, which stops a second tap from sending a second write.
const LEAVE_MESSAGE = 'A sheet can always be left (D2 B): its write goes on in its Outbox Lane, and its end comes as an Event.';
const LEAVE_SELECTORS = [
  "Property[key.name='gestureEnabled']",
  "JSXOpeningElement[name.property.name='Button'] > JSXAttribute[name.name='disabled'] MemberExpression[object.name='cancel']",
  "JSXOpeningElement[name.property.name='Button'][attributes] > JSXAttribute[name.name='disabled'] CallExpression[callee.name='runs']",
];

// The Handoff (R8): a message's text is in one place at a time, and src/composer/handoff.ts decides which. The input's
// text is written from a Draft message (`{ at: 'draft', ... }`), and only handoff.ts makes one. A write of `text` into
// a Draft through `change(...)` is the other way in. A local rule, not `no-restricted-syntax`: a later block's list
// of that rule replaces an earlier one's, and this one holds in every block.
const HANDOFF_MESSAGE =
  'The input text is the Handoff\'s (src/composer/handoff.ts): make the Draft message there (inputOf, typed, merged, handBack) and write it with setInput.';
const handoffRule = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const report = (node) => context.report({ node, message: HANDOFF_MESSAGE });
    return {
      "ObjectExpression > Property[key.name='at'][value.value='draft']": report,
      "CallExpression[callee.name='change'] > ObjectExpression > Property[key.name='text']": report,
    };
  },
};

// The Link Watch (R9): the notice of a lost link comes only from src/tmux/link-watch.ts, so a short drop shows nothing and
// only Refused is a Blocker. A notice or a label for "Reconnecting" or "Restoring" made anywhere else is a second
// rule for the same link. Local, for the reason of the Handoff rule above.
const LINK_NOTICE_MESSAGE =
  'Ask the Link Watch (linkNotice, src/tmux/link-watch.ts): the notice of a lost link has one source, so a short drop shows nothing.';
const LINK_WORDS = '/^(Reconnecting|Restoring)/';
const linkNoticeRule = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const report = (node) => context.report({ node, message: LINK_NOTICE_MESSAGE });
    return {
      [`Property[key.name=/^(title|label|reconnecting|restoring)$/] > Literal[value=${LINK_WORDS}]`]: report,
      [`Property[key.name=/^(title|label)$/] > TemplateLiteral > TemplateElement[value.raw=${LINK_WORDS}]`]: report,
    };
  },
};

const muxify = { rules: { handoff: handoffRule, 'link-notice': linkNoticeRule } };

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', '.cook/*', '.scratch/*'],
  },
  {
    // The e2e suites run under Node's jest, not Metro, so process.env is a plain object there.
    files: ['e2e/**'],
    rules: {
      'expo/no-env-var-destructuring': 'off',
    },
  },
  {
    // ADR 0060. The host key question must stay visible until the user decides.
    // The Approval bar is drawn in place and is not a Screen Notice.
    files: ['src/**'],
    ignores: [
      'src/components/banner.tsx',
      'src/components/notice-layer.tsx',
      'src/components/approval-bar.tsx',
      'src/components/host-key-question.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/components/banner', './banner'],
              message: 'Use the control that started the action or pass a ScreenNotice to NoticeLayer (ADR 0060).',
            },
          ],
        },
      ],
    },
  },
  {
    // A NoticeLayer is one for each screen (ADR 0060): a component gives its notices to the screen that
    // holds it. A modal sheet is a screen of its own, so it has its layer. The Banner rule stays as above.
    files: ['src/**'],
    ignores: [
      'src/app/**',
      'src/components/whole-entry-sheet.tsx',
      'src/components/title-sheet.tsx',
      'src/components/settings-page.tsx',
      'src/components/notice-layer.tsx',
      'src/components/banner.tsx',
      'src/components/approval-bar.tsx',
      'src/components/host-key-question.tsx',
      'src/**/*.test.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/components/notice-layer', './notice-layer'],
              message: 'A screen has one NoticeLayer. Return your notices to the screen that holds you (ADR 0060); only a modal sheet draws its own.',
            },
            {
              group: ['**/components/banner', './banner'],
              message: 'Use the control that started the action or pass a ScreenNotice to NoticeLayer (ADR 0060).',
            },
          ],
        },
      ],
    },
  },
  {
    // ADR 0060: a failure is a Screen Notice, an Event or a Note, drawn by NoticeLayer. An Alert only asks the user a
    // question, so its buttons are written in the call: two or more of them, none from a spread.
    files: ['src/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...ALERT_SELECTORS.map((selector) => ({ selector, message: ALERT_MESSAGE })),
      ],
    },
  },
  {
    // The Host door: outside src/ssh/ (and tests), no code calls a Host Server or imports its type (a syntax rule, so the Banner and NoticeLayer import rules stay). A screen gets
    // the door (HostDoor, src/ssh/host-call.ts), which gives each Host Call its kind. This block repeats the Alert
    // selectors above because a later block's `no-restricted-syntax` replaces an earlier one's.
    files: ['src/**'],
    ignores: ['src/ssh/**', 'src/outbox/**', 'src/test-support/**', 'src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...ALERT_SELECTORS.map((selector) => ({ selector, message: ALERT_MESSAGE })),
        ...HOST_DOOR_SELECTORS.map((selector) => ({ selector, message: HOST_DOOR_MESSAGE })),
        ...OUTBOX_SELECTORS.map((selector) => ({ selector, message: OUTBOX_MESSAGE })),
      ],
    },
  },
  {
    // src/ssh/ is the Host door's own place, so it has no Host door rule. It has the Outbox rule, and so has the block
    // above for the rest of src/. Only src/outbox/ may call `door.write`; it gets the Alert rule alone.
    files: ['src/ssh/**'],
    ignores: ['src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...ALERT_SELECTORS.map((selector) => ({ selector, message: ALERT_MESSAGE })),
        ...OUTBOX_SELECTORS.map((selector) => ({ selector, message: OUTBOX_MESSAGE })),
      ],
    },
  },
  {
    // Baseline: these files predate the lint setup and break React Compiler rules.
    // They stay warnings here until each is reworked; new files get the rules as errors.
    files: [
      'src/app/topic-add-session.tsx',
      'src/app/topic-edit.tsx',
      'src/app/topic-form.tsx',
      'src/components/banner.tsx',
      'src/components/presence.tsx',
      'src/components/title-sheet.tsx',
      'src/hooks/use-color-scheme.web.ts',
      'src/hooks/use-host-entry.test.tsx',
      'src/hooks/use-keyboard-frame.ts',
      'src/hooks/use-physical-keyboard.ts',
      'src/settings/settings-context.test.tsx',
      'src/settings/settings-context.tsx',
      'src/tmux/attach-context.tsx',
    ],
    rules: {
      'react-hooks/globals': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  {
    // SheetWrite: the rules of src/**, and no lock on leaving. A later block's `no-restricted-syntax` replaces an
    // earlier one's, so this block repeats the Alert, Host door and Outbox selectors.
    files: ['src/components/sheet-write.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...ALERT_SELECTORS.map((selector) => ({ selector, message: ALERT_MESSAGE })),
        ...HOST_DOOR_SELECTORS.map((selector) => ({ selector, message: HOST_DOOR_MESSAGE })),
        ...OUTBOX_SELECTORS.map((selector) => ({ selector, message: OUTBOX_MESSAGE })),
        ...LEAVE_SELECTORS.map((selector) => ({ selector, message: LEAVE_MESSAGE })),
      ],
    },
  },
  {
    // A Pending Action: the rules above, and the two of R6. A later block's `no-restricted-syntax` replaces an earlier
    // one's, so this block repeats the Alert, Host door and Outbox selectors. src/hooks/use-pending-action.ts is the
    // Pending Action's own place.
    files: ['src/app/**', 'src/hooks/**'],
    ignores: ['src/hooks/use-pending-action.ts', 'src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...ALERT_SELECTORS.map((selector) => ({ selector, message: ALERT_MESSAGE })),
        ...HOST_DOOR_SELECTORS.map((selector) => ({ selector, message: HOST_DOOR_MESSAGE })),
        ...OUTBOX_SELECTORS.map((selector) => ({ selector, message: OUTBOX_MESSAGE })),
        ...PENDING_SELECTORS,
      ],
    },
  },
  {
    // The Handoff (R8): outside handoff.ts, no code makes a Draft message or writes the input's text into a Draft.
    files: ['src/**'],
    ignores: ['src/composer/handoff.ts', 'src/**/*.test.{ts,tsx}'],
    plugins: { muxify },
    rules: { 'muxify/handoff': 'error' },
  },
  {
    // The Link Watch (R9): outside link-watch.ts, no code makes the notice of a lost link.
    files: ['src/**'],
    ignores: ['src/tmux/link-watch.ts', 'src/**/*.test.{ts,tsx}'],
    plugins: { muxify },
    rules: { 'muxify/link-notice': 'error' },
  },
]);
