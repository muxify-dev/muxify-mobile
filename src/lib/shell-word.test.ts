import { shellWord } from './shell-word';

// The cases of the Mac's PaletteCatalogTests.testAPastedPathIsQuotedOnlyWhenTheShellWouldSplitOrExpandIt.
it.each([
  ['/work/game_server.git', '/work/game_server.git'],
  ['/work/my notes', "'/work/my notes'"],
  ["/work/it's", `'/work/it'"'"'s'`],
  ['/work/$HOME*', "'/work/$HOME*'"],
  ['/work/back\\slash', `'/work/back'"\\\\"'slash'`],
  ['', "''"],
])('types %j at the prompt as %j', (path, typed) => {
  expect(shellWord(path)).toBe(typed);
});
