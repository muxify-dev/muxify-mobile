// Warm agent-device processes for a whole suite. e2e/lib/agent-device.sh starts the server and sends it each command.
//
//   node e2e/lib/agent-device-server.mjs server <agent-device package folder> <port file>
//
// A call of the `agent-device` binary starts Node and loads the CLI's modules: about 0.2 s before the daemon sees the
// command, more on a loaded Mac, and a suite makes hundreds of calls. The server keeps spare processes that have
// loaded the CLI already, and gives each command to one of them. The spare runs the command as the binary would: the
// same argv, the cwd and the AGENT_DEVICE_* variables of the caller. Then it exits, as the binary does, so the exit
// still ends what the command left behind, such as its lease on the session and its open requests to the daemon.
//
// A request is NUL-separated fields: cwd, the number of variables, each NAME=value, the number of arguments, each
// argument. The answer is a line "<exit code> <stderr bytes>", the stderr, then the stdout until the connection
// closes.
//
// The server writes the port it listens on to the port file only after a probe command gave the expected answer.
// With no port file, e2e/lib/agent-device.sh calls the binary, as before.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [mode, packageDir, portFile] = process.argv.slice(2);

// A spare: load the CLI, wait for one command, run it, and exit with its code.
async function spare() {
  const { runCli } = await import(pathToFileURL(path.join(packageDir, 'dist/src/cli.js')).href);
  let busy = false;
  // A spare whose server is gone ends.
  process.once('disconnect', () => busy || process.exit(0));
  process.once('message', async ({ cwd, env, argv }) => {
    busy = true;
    process.disconnect();
    process.chdir(cwd);
    Object.assign(process.env, env);
    await runCli(argv, undefined, { env: process.env, cwd });
    // runCli exits by itself on most paths. When it returns, flush and exit, as the binary does.
    process.stdout.write('', () => process.stderr.write('', () => process.exit()));
  });
  process.send('ready');
}

async function server() {
  const { version } = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('AGENT_DEVICE_')));
  const self = fileURLToPath(import.meta.url);
  const SPARES = 2;

  // Promises of spares that load the CLI, oldest first.
  const spares = [];
  const startSpare = () => {
    const child = spawn(process.execPath, [self, 'spare', packageDir], {
      env: baseEnv,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const out = [];
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    const exited = new Promise((resolve) => child.on('close', (code, signal) => resolve(code ?? (signal ? 1 : 0))));
    const ready = new Promise((resolve, reject) => {
      child.once('message', resolve);
      exited.then(() => reject(new Error(`a spare exited before it was ready: ${Buffer.concat(err)}`)));
    });
    ready.catch(() => {});
    return ready.then(() => ({ child, exited, out, err }));
  };
  const take = () => {
    const next = spares.shift() ?? startSpare();
    while (spares.length < SPARES) spares.push(startSpare());
    return next;
  };

  const run = async (cwd, env, argv) => {
    try {
      const { child, exited, out, err } = await take();
      child.send({ cwd, env, argv });
      const code = await exited;
      return { code, stdout: Buffer.concat(out), stderr: Buffer.concat(err) };
    } catch (error) {
      return { code: 1, stdout: Buffer.alloc(0), stderr: Buffer.from(`agent-device-server: ${error?.message ?? error}\n`) };
    }
  };

  const listener = net.createServer((socket) => {
    let data = Buffer.alloc(0);
    let taken = false;
    socket.on('error', () => {});
    socket.on('data', async (chunk) => {
      if (taken) return;
      data = Buffer.concat([data, chunk]);
      const fields = data.toString('utf8').split('\0');
      const envCount = Number(fields[1]);
      if (fields.length < 3 + envCount) return;
      const argc = Number(fields[2 + envCount]);
      if (fields.length < 4 + envCount + argc) return;
      taken = true;
      const env = Object.fromEntries(
        fields.slice(2, 2 + envCount).map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]),
      );
      const result = await run(fields[0], env, fields.slice(3 + envCount, 3 + envCount + argc));
      socket.write(`${result.code} ${result.stderr.length}\n`);
      socket.write(result.stderr);
      socket.end(result.stdout);
    });
  });

  // The spares end with the server: a spare that waits for a command has nothing else to do.
  const stop = (code) => {
    for (const next of spares) next.then(({ child }) => child.kill(), () => {});
    process.exit(code);
  };
  process.on('SIGTERM', () => stop(0));
  process.on('SIGINT', () => stop(0));

  const probe = await run(process.cwd(), {}, ['--version']);
  if (probe.code !== 0 || probe.stdout.toString().trim() !== version) {
    process.stderr.write(`agent-device-server: the probe answered ${probe.code} '${probe.stdout}${probe.stderr}', not ${version}\n`);
    stop(1);
  }
  listener.listen(0, '127.0.0.1', () => {
    fs.writeFileSync(`${portFile}.new`, String(listener.address().port));
    fs.renameSync(`${portFile}.new`, portFile);
  });
}

await (mode === 'spare' ? spare() : server());
