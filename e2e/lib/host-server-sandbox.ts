/**
 * A Muxify of its own for a Jest suite that runs a real `muxify server`: its
 * Topic records, its Config and its tmux server live in a temp folder under
 * /tmp, the way e2e/sandbox.sh does it. Every command runs without TMUX and
 * TMUX_PANE, so none reaches the user's tmux server, and `stop` kills only a
 * tmux server whose socket is inside the folder.
 *
 * It runs the Host CLI that `(cd ../muxify-shell && make host-cli)` builds,
 * in MUXIFY_HOST_CLI_DIR when set, as the link would over SSH: one exec
 * channel, here a child shell whose stdin, stdout and stderr are the
 * channel's.
 */
import { execFile, execFileSync, spawn, type ChildProcess } from 'child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { machine, platform } from 'os';
import { dirname, join, resolve } from 'path';

import { createHostServer, type HostServer, type HostServerState, type OpenServerChannel } from '@/ssh/host-server';
import { shellQuote } from '@/tmux/commands';

/**
 * The binary of this machine, as e2e/host_cli.py names it: muxify-darwin-arm64 on a Mac, muxify-linux-x86_64 or
 * muxify-linux-aarch64 on Linux, where the desktop CI runs the Host Server contract before it publishes the Host CLI.
 */
export const MUXIFY = join(
  process.env.MUXIFY_HOST_CLI_DIR ?? resolve(__dirname, '..', '..', '..', 'muxify-shell', 'build', 'host-cli'),
  `muxify-${platform()}-${machine()}`,
);

/**
 * Throws, with the reason and the build command, when the build/host-cli folder is not a build of the desktop commit
 * that the app's tests are written against, or a newer one. An older one fails suites far from the cause (e2e/host_cli.py).
 */
export function checkHostCli(folder: string): void {
  try {
    execFileSync('python3', ['-I', join(__dirname, '..', 'host_cli.py'), 'check', folder], { stdio: 'pipe' });
  } catch (error) {
    throw new Error(String((error as { stderr?: Buffer }).stderr ?? error).trim());
  }
}

export interface HostServerSandbox {
  /** The temp folder. */
  root: string;
  /** The Config's Session Paths are the folders in it. */
  projects: string;
  env: NodeJS.ProcessEnv;
  runInShell(command: string): Promise<{ stdout: string; exitCode: number }>;
  /** A link to a new `muxify server`; `say` hears its Log lines. */
  startServer(say?: (line: string) => void): HostServer;
  /**
   * While `on`, the channels of every link hold back what the phone writes: the `muxify server` is up and its link is
   * live, but a request does not reach it, so it does not answer. `stallWrites(false)` sends what was held, in order,
   * so the answer comes late.
   */
  stallWrites(on: boolean): void;
  /**
   * Writes the Config, with the folders in `projects` as
   * the Session Paths, and starts the tmux server with Session `0`. It fails
   * when there is no Host CLI to run.
   */
  start(): Promise<void>;
  /** Starts the sandbox's tmux server with Session `0`, its first Pane in `cwd`. */
  startTmux(cwd?: string): Promise<void>;
  /** Ends every channel, kills the sandbox's own tmux server and removes the folder. */
  stop(): Promise<void>;
}

/** Stops a channel's process and resolves once it exited. */
function exited(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    child.once('exit', () => done());
    child.kill();
  });
}

/** Resolves once none of the processes runs, or fails after 10 seconds. */
async function gone(pids: number[]): Promise<void> {
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const deadline = Date.now() + 10_000;
  while (pids.some(alive)) {
    if (Date.now() > deadline) throw new Error(`the sandbox's tmux processes did not exit: ${pids.filter(alive).join(' ')}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** A sandbox in a new folder `/tmp/muxify-e2e-<name>.*`. */
export function hostServerSandbox(name: string): HostServerSandbox {
  // /tmp, not os.tmpdir(): a tmux socket path must stay under 104 bytes.
  const root = realpathSync(mkdtempSync(`/tmp/muxify-e2e-${name}.`));
  const { TMUX: _tmux, TMUX_PANE: _pane, ...inherited } = process.env;
  const projects = join(root, 'projects');
  const env = {
    ...inherited,
    MUXIFY_CONFIG: join(root, 'config.yaml'),
    XDG_STATE_HOME: join(root, 'state'),
    TMUX_TMPDIR: root,
  };

  function runInShell(command: string): Promise<{ stdout: string; exitCode: number }> {
    return new Promise((done, fail) => {
      execFile('/bin/sh', ['-c', command], { env }, (error, stdout) => {
        if (error && typeof error.code !== 'number') return fail(error);
        done({ stdout, exitCode: typeof error?.code === 'number' ? error.code : 0 });
      });
    });
  }

  // Each Pane runs a bash with no profile and no rc, as e2e/sandbox.sh does. The user's own shell loads the user's
  // config, and how long that shell takes to start and to exit on kill-server is then the config's and the load's.
  const tmuxConf = join(root, 'tmux.conf');
  writeFileSync(tmuxConf, `set -g default-command "env PS1='$ ' BASH_SILENCE_DEPRECATION_WARNING=1 bash --noprofile --norc"\n`);
  const startTmux = async (cwd?: string) => {
    await runInShell(`tmux -f ${shellQuote(tmuxConf)} new-session -d -s 0${cwd ? ` -c ${shellQuote(cwd)}` : ''}`);
  };

  /** Every channel the link opened, so that none outlives the suite. */
  const children: ChildProcess[] = [];
  let stalled = false;
  /** What the stall holds back, with the stdin that it is for. */
  const held: (() => void)[] = [];

  /** An exec channel over child-process pipes: stdout carries the frames, stderr stays apart. */
  const openChannel: OpenServerChannel = (command, events) => {
    const child = spawn('/bin/sh', ['-c', command], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    const bytes = (chunk: Buffer) => chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength) as ArrayBuffer;
    child.stdout.on('data', (chunk: Buffer) => events.onData(bytes(chunk)));
    child.stderr.on('data', (chunk: Buffer) => events.onStderr(bytes(chunk)));
    child.on('close', (code) => events.onClosed(code ?? undefined));
    child.stdin.on('error', () => {});
    return Promise.resolve({
      write: (chunk) => {
        if (stalled) held.push(() => child.stdin.write(chunk));
        else child.stdin.write(chunk);
      },
      close: async () => {
        child.stdin.end();
        child.kill();
      },
    });
  };

  return {
    root,
    projects,
    env,
    runInShell,
    startTmux,
    stallWrites: (on) => {
      stalled = on;
      if (!on) for (const send of held.splice(0)) send();
    },
    startServer: (say = () => {}) => createHostServer({
      open: openChannel,
      locate: () => Promise.resolve(MUXIFY),
      forget: () => {},
      version: async (path) => (await runInShell(`${shellQuote(path)} --version`)).stdout.trim(),
      connected: () => true,
      build: 'Muxify e2e build 1',
      say,
    }),
    start: async () => {
      checkHostCli(dirname(MUXIFY));
      mkdirSync(projects);
      await runInShell(`printf 'sessions:\\n  paths:\\n    - path: %s/*\\n' ${shellQuote(projects)} > ${shellQuote(env.MUXIFY_CONFIG)}`);
      await startTmux();
    },
    stop: async () => {
      await Promise.all(children.map(exited));
      // Only the sandbox's own server: never one whose socket is outside root.
      const socket = (await runInShell("tmux display -p '#{socket_path}'")).stdout.trim();
      if (socket.startsWith(`${root}/`)) {
        // kill-server returns before the server and its Panes' shells exit, and a shell that exits still writes in
        // root, such as mise's state under XDG_STATE_HOME: root goes only once they are gone.
        const pids = (await runInShell("tmux display -p '#{pid}'; tmux list-panes -a -F '#{pane_pid}'")).stdout
          .split(/\s+/).filter((pid) => pid !== '').map(Number);
        await runInShell('tmux kill-server');
        await gone(pids);
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** The link's state once it is one of `kinds`. */
export function until(server: HostServer, kinds: HostServerState['kind'][]): Promise<HostServerState> {
  return new Promise((done) => {
    if (kinds.includes(server.state().kind)) return done(server.state());
    const stop = server.onState((state) => {
      if (!kinds.includes(state.kind)) return;
      stop();
      done(state);
    });
  });
}
