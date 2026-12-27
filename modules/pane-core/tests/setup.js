const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// Jest isolates each suite. Compile once per run and give all workers the same library.
module.exports = () => {
  const out = mkdtempSync(join(tmpdir(), 'muxify-parser-'));
  try {
    execFileSync('bash', [join(__dirname, 'build.sh'), out]);
    process.env.MUXIFY_JEST_PARSER_DIR = out;
    globalThis.removePaneParser = () => rmSync(out, { recursive: true, force: true });
  } catch (error) {
    rmSync(out, { recursive: true, force: true });
    throw error;
  }
};
