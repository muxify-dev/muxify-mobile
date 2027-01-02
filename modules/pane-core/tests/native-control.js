const { join } = require('node:path');

const native = require(join(process.env.MUXIFY_JEST_PARSER_DIR, 'parser.node'));
const decode = (text) => Uint8Array.from(Buffer.from(text, 'base64'));

exports.createControlParser = () => {
  const parser = native.create();
  return {
    push(bytes) {
      const events = JSON.parse(native.push(parser, Buffer.from(bytes)));
      for (const event of events) {
        if (event.kind === 'output') event.bytes = decode(event.bytes);
        if (event.kind === 'reply') event.lines = event.lines.map(decode);
      }
      return events;
    },
  };
};

exports.createPaneKeys = () => {
  const keys = native.create();
  return { step: (request) => native.step(keys, request) };
};

exports.createPaneBindings = () => {
  const bindings = native.create();
  return { step: (request) => native.step(bindings, 'bindings:' + request) };
};

exports.createPaneLink = () => {
  const handle = native.create();
  return { handle, step: (previous, request) => native.step(handle, request, previous.handle) };
};

exports.stepLane = native.stepLane;

exports.createPaneSize = () => {
  const size = native.create();
  return { step: (request) => native.step(size, 'size:' + request) };
};

exports.createPaneSwitch = () => {
  const machine = native.create();
  return { step: (request) => native.step(machine, 'switch:' + request) };
};

exports.createLoadingAnimation = () => {
  const animation = native.create();
  return {
    firstPassMs: () => Number(native.step(animation, 'firstPassMs')),
    frame: (elapsedMs, columns, rows, reduceMotion) =>
      native.step(animation, 'frame:' + JSON.stringify({ elapsedMs, columns, rows, reduceMotion })),
  };
};

exports.surfaceSized = async () => true;
