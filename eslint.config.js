// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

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
    // ADR 0060, D14: only NoticeLayer decides what the content under a notice can do, so only it draws a Banner.
    // The Approval bar is drawn in place and is not a Screen Notice.
    files: ['src/**'],
    ignores: [
      'src/components/banner.tsx',
      'src/components/notice-layer.tsx',
      'src/components/approval-bar.tsx',
      // Old importers, until the Terminal Screen moves to NoticeLayer.
      'src/app/terminal.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/components/banner', './banner'],
              message: 'Give NoticeLayer a ScreenNotice; it decides what the content under it can do (ADR 0060).',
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
      'src/components/notice-layer.tsx',
      'src/components/banner.tsx',
      'src/components/approval-bar.tsx',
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
              message: 'Give NoticeLayer a ScreenNotice; it decides what the content under it can do (ADR 0060).',
            },
          ],
        },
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
]);
