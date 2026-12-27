module.exports = () => {
  globalThis.removePaneParser();
  delete globalThis.removePaneParser;
  delete process.env.MUXIFY_JEST_PARSER_DIR;
};
