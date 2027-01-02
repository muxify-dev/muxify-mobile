import { bytesToUtf8 } from '@/lib/utf8';

import { listWindowsCommand } from './commands';
import { openControlConnection, type ControlConnection } from './control-connection';
import type { ControlEvent } from './control-protocol';
import { TmuxClient } from './tmux-client';
import { TmuxError } from './tmux-error';
import type { ControlChannel, ControlChannelEvents, TmuxTransport } from './transport';

/**
 * A Host that speaks the control protocol, driven line by line from the test.
 *
 * Below the seam, so nothing here is asserted for its own sake — it exists to
 * let the Connection be fed exactly the bytes a real tmux sends, including the
 * ones that arrive halfway through a line.
 */
function fakeHost() {
  const written: string[] = [];
  let events: ControlChannelEvents | null = null;
  let closed = false;
  let attachCommand = '';

  const transport: TmuxTransport = {
    exec: () => Promise.reject(new Error('the Control Connection does not exec')),
    openTerminal: () => Promise.reject(new Error('not in this test')),
    openControl(command, channelEvents): Promise<ControlChannel> {
      attachCommand = command;
      events = channelEvents;
      return Promise.resolve({
        write: (bytes) => {
          written.push(bytesToUtf8(bytes));
        },
        isOpen: () => !closed,
        close: async () => {
          closed = true;
        },
      });
    },
  };

  return {
    transport,
    get written() {
      return written;
    },
    get attachCommand() {
      return attachCommand;
    },
    get closed() {
      return closed;
    },
    /** What the last command written was, without its newline. */
    lastCommand(): string {
      return (written[written.length - 1] ?? '').trimEnd();
    },
    say(text: string): void {
      events?.onData(new TextEncoder().encode(text).buffer as ArrayBuffer);
    },
    /** The `%begin`/`%end` pair tmux answers the attach with. */
    accept(): void {
      this.say('%begin 1 1 0\n%end 1 1 0\n');
    },
    reply(id: number, lines: string[] = []): void {
      this.say(`%begin 1 ${id} 1\n${lines.map((line) => `${line}\n`).join('')}%end 1 ${id} 1\n`);
    },
    refuse(id: number, message: string): void {
      this.say(`%begin 1 ${id} 1\n${message}\n%error 1 ${id} 1\n`);
    },
    drop(): void {
      events?.onClosed(undefined);
    },
  };
}

async function connected(host: ReturnType<typeof fakeHost>, sessionName = 'work') {
  const notifications: ControlEvent[] = [];
  const output: { pane: string; text: string }[] = [];
  const closures: string[] = [];

  const opening = openControlConnection(
    host.transport,
    { sessionName },
    {
      onOutput: (pane, bytes) => output.push({ pane, text: bytesToUtf8(bytes) }),
      onNotification: (event) => notifications.push(event),
      onClosed: (reason, cause) => closures.push(`${cause}: ${reason}`),
    },
  );
  // Let the transport resolve before tmux answers, as it does on a real Host.
  await Promise.resolve();
  host.accept();

  return { connection: await opening, notifications, output, closures };
}

describe('opening a Control Connection', () => {
  it('runs tmux in control mode with no PTY asked for', async () => {
    const host = fakeHost();
    await connected(host, 'my work');
    expect(host.attachCommand).toBe("tmux -u '-C' 'attach-session' '-t' 'my work'");
  });

  it('runs the Host’s own tmux when it has one', async () => {
    const host = fakeHost();
    const opening = openControlConnection(
      host.transport,
      { sessionName: 'work', tmuxExecutablePath: '/opt/homebrew/bin/tmux' },
      { onOutput: () => {}, onNotification: () => {}, onClosed: () => {} },
    );
    await Promise.resolve();
    host.accept();
    await opening;
    expect(host.attachCommand).toBe(
      "'/opt/homebrew/bin/tmux' -u '-C' 'attach-session' '-t' 'work'",
    );
  });

  it('waits for the attach’s own reply before it is open', async () => {
    const host = fakeHost();
    let open = false;
    const opening = openControlConnection(
      host.transport,
      { sessionName: 'work' },
      { onOutput: () => {}, onNotification: () => {}, onClosed: () => {} },
    ).then((connection) => {
      open = true;
      return connection;
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(open).toBe(false);

    host.accept();
    await opening;
    expect(open).toBe(true);
  });

  it('does not open when there is nothing to attach to', async () => {
    const host = fakeHost();
    const opening = openControlConnection(
      host.transport,
      { sessionName: 'gone' },
      { onOutput: () => {}, onNotification: () => {}, onClosed: () => {} },
    );
    await Promise.resolve();
    host.say("%begin 1 1 0\ncan't find session: gone\n%error 1 1 0\n");
    await expect(opening).rejects.toThrow("can't find session: gone");
  });

  it('does not open when the channel dies first', async () => {
    const host = fakeHost();
    const opening = openControlConnection(
      host.transport,
      { sessionName: 'work' },
      { onOutput: () => {}, onNotification: () => {}, onClosed: () => {} },
    );
    await Promise.resolve();
    host.drop();
    await expect(opening).rejects.toThrow(TmuxError);
  });

  it('does not open when the channel closes while it opens, and the open then fails', async () => {
    const transport: TmuxTransport = {
      exec: () => Promise.reject(new Error('the Control Connection does not exec')),
      openTerminal: () => Promise.reject(new Error('not in this test')),
      openControl: (_command, events) => {
        events.onClosed(undefined);
        return Promise.reject(new Error('the shell did not open'));
      },
    };
    const opening = openControlConnection(
      transport,
      { sessionName: 'work' },
      { onOutput: () => {}, onNotification: () => {}, onClosed: () => {} },
    );
    await expect(opening).rejects.toThrow('the shell did not open');
    // An unhandled rejection is reported after the microtasks run out.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('says why it did not open when the channel closes while it opens, and the open ends later', async () => {
    let opened!: (channel: ControlChannel) => void;
    const transport: TmuxTransport = {
      exec: () => Promise.reject(new Error('the Control Connection does not exec')),
      openTerminal: () => Promise.reject(new Error('not in this test')),
      openControl: (_command, events) => {
        events.onClosed(undefined);
        return new Promise((resolve) => { opened = resolve; });
      },
    };
    const opening = openControlConnection(
      transport,
      { sessionName: 'work' },
      { onOutput: () => {}, onNotification: () => {}, onClosed: () => {} },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    opened({ write: () => {}, isOpen: () => false, close: async () => {} });
    await expect(opening).rejects.toThrow(new TmuxError('The Connection to the Host was closed'));
  });

  it('holds a command asked for before the attach answered', async () => {
    const host = fakeHost();
    const opening = openControlConnection(
      host.transport,
      { sessionName: 'work' },
      { onOutput: () => {}, onNotification: () => {}, onClosed: () => {} },
    );
    await Promise.resolve();
    expect(host.written).toHaveLength(0);
    host.accept();
    const connection = await opening;

    const asked = connection.run(['list-sessions']);
    host.reply(2, ['work']);
    expect((await asked).text).toEqual(['work']);
  });
});

describe('running commands', () => {
  let host: ReturnType<typeof fakeHost>;
  let connection: ControlConnection;

  beforeEach(async () => {
    host = fakeHost();
    ({ connection } = await connected(host));
  });

  it('resolves with the reply lines', async () => {
    const asked = connection.command(['list-sessions']);
    expect(host.lastCommand()).toBe("'list-sessions'");
    host.reply(2, ['work', 'play']);
    expect((await asked).map(bytesToUtf8)).toEqual(['work', 'play']);
  });

  it('rejects on %error, and says what tmux said', async () => {
    const asked = connection.command(['select-window', '-t', 'work:9']);
    host.refuse(2, "can't find window: work:9");
    await expect(asked).rejects.toThrow("can't find window: work:9");
  });

  it('reports a failed command as an answer to run(), not a rejection', async () => {
    const asked = connection.run(['list-windows', '-t', 'gone']);
    host.refuse(2, "can't find session: gone");
    const reply = await asked;
    expect(reply.ok).toBe(false);
    expect(reply.text).toEqual(["can't find session: gone"]);
  });

  it('keeps a reply as bytes, so a capture survives', async () => {
    const asked = connection.command(['capture-pane', '-t', '%0', '-p', '-e']);
    // A colour escape and a byte that is not valid UTF-8.
    host.say('%begin 1 2 1\n[31mredÿ\n%end 1 2 1\n');
    const [line] = await asked;
    expect([...line.subarray(0, 5)]).toEqual([0x1b, 0x5b, 0x33, 0x31, 0x6d]);
  });

  it('serialises concurrent callers rather than interleaving them', async () => {
    const first = connection.command(['list-sessions']);
    const second = connection.command(['list-windows', '-t', 'work']);
    const third = connection.command(['list-panes', '-t', 'work:0']);

    expect(host.written.map((line) => line.trimEnd())).toEqual([
      "'list-sessions'",
      "'list-windows' '-t' 'work'",
      "'list-panes' '-t' 'work:0'",
    ]);

    // Answered in the order tmux read them, which is how they are matched.
    host.reply(2, ['sessions']);
    host.reply(3, ['windows']);
    host.reply(4, ['panes']);

    expect((await first).map(bytesToUtf8)).toEqual(['sessions']);
    expect((await second).map(bytesToUtf8)).toEqual(['windows']);
    expect((await third).map(bytesToUtf8)).toEqual(['panes']);
  });

  it('lets one command of a batch fail without taking the rest', async () => {
    const asked = connection.runAll([
      ['capture-pane', '-t', '%0', '-p'],
      ['capture-pane', '-t', '%9', '-p'],
      ['capture-pane', '-t', '%1', '-p'],
    ]);
    host.reply(2, ['first']);
    host.refuse(3, "can't find pane: %9");
    host.reply(4, ['third']);

    const replies = await asked;
    expect(replies.map((reply) => reply.ok)).toEqual([true, false, true]);
    expect(replies[2].text).toEqual(['third']);
  });

  it('ignores a reply nobody asked for', async () => {
    // tmux answers its own hooks; a reply matched to the wrong command would
    // put every later one out of step.
    host.reply(99, ['nobody asked']);
    const asked = connection.command(['list-sessions']);
    host.reply(2, ['work']);
    expect((await asked).map(bytesToUtf8)).toEqual(['work']);
  });

  it('drops a block tmux wrote for a hook, so every later command still gets its own reply', async () => {
    // A foreground `run-shell` on `after-select-pane` runs in the phone's
    // queue, and tmux writes its block with flags 0 between two replies.
    const selected = connection.run(['select-pane', '-Z', '-t', 'work:0.1']);
    const coloured = connection.run(['refresh-client', '-r', '%1:x']);
    const windows = connection.command(['list-windows', '-t', 'work']);
    host.reply(2);
    host.say('%begin 1 3 0\n%end 1 3 0\n');
    host.reply(4);
    host.reply(5, ['@0\t0\t1']);
    expect((await selected).ok).toBe(true);
    expect((await coloured).lines).toEqual([]);
    expect((await windows).map(bytesToUtf8)).toEqual(['@0\t0\t1']);
  });

  it('skips a block without the tag of the read it reached, and gives the read the next block that has it', async () => {
    // A block that tmux marks as the phone's but that answers no command
    // puts every later reply one out of step. A write cannot tell: each
    // answers with no lines. The first read after it can.
    const client = new TmuxClient(connection);
    const coloured = connection.run(['refresh-client', '-r', '%1:x']);
    const windows = client.listWindows('work');
    const after = connection.run(['select-window', '-t', 'work:0']);
    const { tag } = listWindowsCommand('work');
    host.reply(2);
    host.reply(3);
    host.reply(4, [`${tag}@0\t0\t1\t2\t1\tshell\tzsh`]);
    host.reply(5, ['the answer to select-window']);
    expect((await coloured).ok).toBe(true);
    expect(await windows).toEqual([
      { id: '@0', index: 0, active: true, paneCount: 2, zoomed: true, name: 'shell', command: 'zsh' },
    ]);
    expect((await after).text).toEqual(['the answer to select-window']);
  });

  it('takes an %error as the answer of a read, which has no tag to show', async () => {
    const client = new TmuxClient(connection);
    const windows = client.listWindows('gone');
    host.refuse(2, "can't find session: gone");
    expect(await windows).toEqual([]);
  });

  it('quotes a Session name a shell would have mangled', async () => {
    void connection.run(['switch-client', '-t', "it's $HOME"]);
    expect(host.lastCommand()).toBe('\'switch-client\' \'-t\' "it\'s \\$HOME"');
  });
});

describe('running a chain', () => {
  let host: ReturnType<typeof fakeHost>;
  let connection: ControlConnection;
  const chain = [['if-shell', '-F', '1', 'send-keys a ; set-option @x 1'], ['display-message', '-p', 'mark']];
  const texts = (replies: { ok: boolean; text: string[] }[]) => replies.map((reply) => [reply.ok, ...reply.text]);

  beforeEach(async () => {
    host = fakeHost();
    ({ connection } = await connected(host));
  });

  it('marks a screen between two outputs in one packet', async () => {
    const peer = fakeHost();
    const { connection: link, output } = await connected(peer);
    const client = new TmuxClient(link);
    const atCapture: string[] = [];
    const screen = client.captureScreen('%1', () => atCapture.push(...output.map((each) => each.text)));
    expect(peer.lastCommand()).toContain(" ; 'capture-pane' '-t' '%1'");
    peer.say(
      '%output %1 old\n%begin 1 2 1\n<pane-state>2\t1\t0\t0\t80\t24\t0\t1\t0\n%end 1 2 1\n' +
      '%begin 1 3 1\nold\n%end 1 3 1\n%output %1 new\n',
    );
    expect(atCapture).toEqual(['old']);
    expect(output.map((each) => each.text)).toEqual(['old', 'new']);
    expect((await screen).state?.cursorColumn).toBe(2);
  });

  it.each(['state', 'screen'])('keeps output and the next reply in order if tmux refuses the %s', async (part) => {
    const captured = jest.fn();
    const screen = new TmuxClient(connection).captureScreen('%1', captured);
    const next = connection.run(['list-sessions']);
    if (part === 'screen') host.reply(2, ['<pane-state>2\t1\t0\t0\t80\t24\t0\t1\t0']);
    host.refuse(3, 'no pane');
    host.reply(4, ['work']);
    expect((await screen).lines).toEqual([]);
    expect(captured).not.toHaveBeenCalled();
    expect((await next).text).toEqual(['work']);
  });

  it('writes the commands as one line, with the end marker behind it', async () => {
    void connection.runChain(chain);
    expect(host.lastCommand()).toBe(
      "'if-shell' '-F' '1' 'send-keys a ; set-option @x 1' ; 'display-message' '-p' 'mark'\n" +
        "'display-message' '-p' 'muxify-chain-end-1'",
    );
  });

  it('resolves with every block up to the end marker, however many there are', async () => {
    const asked = connection.runChain(chain);
    host.reply(2);
    host.reply(3);
    host.reply(4);
    host.reply(5, ['7:100:200:cat']);
    host.reply(6, ['muxify-chain-end-1']);
    expect(texts(await asked)).toEqual([[true], [true], [true], [true, '7:100:200:cat']]);
  });

  it('keeps an %error from inside the line and the blocks after it', async () => {
    const asked = connection.runChain(chain);
    host.reply(2);
    host.refuse(3, "can't find pane: %9");
    host.reply(4, [':100::']);
    host.reply(5, ['muxify-chain-end-1']);
    expect(texts(await asked)).toEqual([[true], [false, "can't find pane: %9"], [true, ':100::']]);
  });

  it('resolves a line that tmux could not parse with its one %error', async () => {
    const asked = connection.runChain(chain);
    host.refuse(2, 'yacc stack overflow');
    host.reply(3, ['muxify-chain-end-1']);
    expect(texts(await asked)).toEqual([[false, 'yacc stack overflow']]);
  });

  it('leaves the next command in step', async () => {
    const first = connection.runChain(chain);
    const second = connection.run(['list-sessions']);
    const third = connection.runChain(chain);
    host.reply(2);
    host.reply(3, ['mark']);
    host.reply(4, ['muxify-chain-end-1']);
    host.reply(5, ['work']);
    host.reply(6, ['other mark']);
    host.reply(7, ['muxify-chain-end-2']);
    expect(texts(await first)).toEqual([[true], [true, 'mark']]);
    expect((await second).text).toEqual(['work']);
    expect(texts(await third)).toEqual([[true, 'other mark']]);
  });

  it('rejects a chain that the Connection ended in the middle of', async () => {
    const asked = connection.runChain(chain);
    host.reply(2);
    host.drop();
    await expect(asked).rejects.toThrow(TmuxError);
  });
});

describe('what tmux pushes while commands are in flight', () => {
  it('hands Pane output straight through, keyed by Pane', async () => {
    const host = fakeHost();
    const { output } = await connected(host);
    host.say('%output %3 hello\\015\\012\n');
    expect(output).toEqual([{ pane: '%3', text: 'hello\r\n' }]);
  });

  it('reports a notification without confusing it for a reply', async () => {
    const host = fakeHost();
    const { connection, notifications } = await connected(host);
    const asked = connection.command(['list-sessions']);
    host.say('%window-add @4\n');
    host.reply(2, ['work']);
    await asked;
    expect(notifications).toEqual([{ kind: 'window-add', window: '@4' }]);
  });
});

describe('a Connection that ends', () => {
  it('rejects everything outstanding when the channel drops', async () => {
    const host = fakeHost();
    const { connection, closures } = await connected(host);
    const first = connection.command(['list-sessions']);
    const second = connection.command(['list-windows', '-t', 'work']);

    host.drop();

    await expect(first).rejects.toThrow(TmuxError);
    await expect(second).rejects.toThrow(TmuxError);
    expect(closures).toEqual(['channel: The Connection to the Host was closed']);
  });

  it('rejects a command asked for after it has gone', async () => {
    const host = fakeHost();
    const { connection } = await connected(host);
    host.drop();
    await expect(connection.command(['list-sessions'])).rejects.toThrow(TmuxError);
  });

  it('reports tmux exiting as the end of the Connection', async () => {
    const host = fakeHost();
    const { connection, closures } = await connected(host);
    const asked = connection.command(['list-sessions']);
    host.say('%exit server exited\n');
    await expect(asked).rejects.toThrow('server exited');
    expect(closures).toEqual(['exit: server exited']);
  });

  it('closes the channel when asked, and only says so once', async () => {
    const host = fakeHost();
    const { connection, closures } = await connected(host);
    await connection.close();
    await connection.close();
    expect(host.closed).toBe(true);
    expect(closures).toHaveLength(1);
  });
});

describe('why a Connection ended, and whether it is still there', () => {
  it('says the channel went when the link underneath disappeared', async () => {
    const host = fakeHost();
    const { closures } = await connected(host);
    host.drop();
    expect(closures).toEqual(['channel: The Connection to the Host was closed']);
  });

  it('says this app closed it when this app closed it', async () => {
    const host = fakeHost();
    const { connection, closures } = await connected(host);
    await connection.close();
    expect(closures).toEqual(['local: The Connection was closed']);
  });

  it('carries tmux’s own stderr out of a Connection that never opened', async () => {
    // The loose end this settles. A shell channel with no pty keeps stderr
    // separate and the SSH adapter merges it into this stream — but the parser
    // drops every line outside a reply block that does not start with `%`, so
    // a `tmux` that is not there used to close the channel saying nothing at
    // all. It is the most useful thing a failed attach has to say.
    const host = fakeHost();
    const closures: string[] = [];
    const opening = openControlConnection(
      host.transport,
      { sessionName: 'work' },
      { onOutput: () => {}, onNotification: () => {}, onClosed: (r, c) => closures.push(`${c}: ${r}`) },
    );
    await Promise.resolve();
    host.say('sh: /usr/bin/tmux: not found\n');
    host.drop();

    await expect(opening).rejects.toThrow('not found');
    expect(closures).toEqual(['exit: sh: /usr/bin/tmux: not found']);
  });

  it('does not mistake a reply line for stderr once the Connection is up', async () => {
    const host = fakeHost();
    const { connection, closures } = await connected(host);
    const asked = connection.run(['capture-pane']);
    // A captured zsh prompt, which is not a notification and not stderr.
    host.reply(2, ['user@host ~ %']);
    expect((await asked).text).toEqual(['user@host ~ %']);

    host.drop();
    expect(closures).toEqual(['channel: The Connection to the Host was closed']);
  });

  it('answers whether the channel is still there, without sending anything', async () => {
    const host = fakeHost();
    const { connection } = await connected(host);
    const before = host.written.length;

    expect(connection.isOpen()).toBe(true);
    expect(host.written).toHaveLength(before);

    host.drop();
    expect(connection.isOpen()).toBe(false);
  });
});
