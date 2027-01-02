import type { Clock, Timer } from '@/lib/clock';

import type { Dial, Dialed } from '../host-connections';
import { delivery, type Find } from './delivery';
import { frames } from './frames';
import type { LinkFaults, Test } from './link-faults';

function sshError(code: string, message: string) {
  return Object.assign(new Error(message), { name: 'SshError', code });
}

const refused = () => sshError('CONNECT', 'Connection refused (os error 61)');
const closed = () => sshError('CLOSED', 'The connection is closed');

function down(find: Find, clock: Clock) {
  const flap = find('connection.flaps');
  return find('connection.drops') || (flap && (clock.now() - flap.started) % 10000 < 5000);
}

function dialWait(faults: LinkFaults, clock: Clock, test: Test, ms: number) {
  return new Promise<boolean>(resolve => {
    const finish = (elapsed: boolean) => {
      clock.cancel(timer);
      remove();
      resolve(elapsed);
    };
    const timer = clock.after(ms, () => finish(true));
    const remove = faults.subscribe(() => {
      if (!faults.tests().includes(test)) finish(false);
    });
  });
}

export function withLinkFaults(dial: Dial, faults: LinkFaults, clock: Clock): Dial {
  return async (host, dropped, progress) => {
    const find: Find = id => faults.tests().find(t => t.id === id && (t.settings.host === 'all' || t.settings.host === host.id));
    if (down(find, clock)) throw refused();
    if (find('connection.sign-in-refused')) {
      progress?.('signing-in');
      throw sshError('AUTH_FAILED', 'password authentication rejected; server accepts: ["password"]');
    }
    const timeout = find('connection.no-answer');
    if (timeout && await dialWait(faults, clock, timeout, 30000)) {
      throw sshError('TIMEOUT', 'connection attempt exceeded 30000 ms');
    }
    if (timeout) return withLinkFaults(dial, faults, clock)(host, dropped, progress);
    const slow = find('connection.slow');
    if (slow) await dialWait(faults, clock, slow, slow.settings.waitMs);
    if (down(find, clock) || find('connection.sign-in-refused') || find('connection.no-answer')) {
      return withLinkFaults(dial, faults, clock)(host, dropped, progress);
    }
    const changed = find('connection.key-changed');
    let gone = false;
    let cleanup = () => {};
    const lost = () => {
      if (gone) return;
      gone = true;
      cleanup();
      dropped();
    };
    const link = await dial(host, lost, progress);
    if (gone) { await link.disconnect(); throw closed(); }
    const queue = delivery(clock);
    const channels = new Set<() => void>();
    const tunnels = new Set<() => void>();
    let idle: Timer | null = null;
    const silent = () => find('connection.silent');
    const delay = () => silent() ?? find('connection.slow');
    const offline = () => find('web.lost') ?? find('web.cannot-connect');

    function cut() {
      if (gone) return;
      lost();
      void link.disconnect().catch(() => {});
    }

    function activity() {
      clock.cancel(idle);
      idle = silent() ? clock.after(15000, cut) : null;
    }

    function update() {
      if (gone) return;
      const key = find('connection.key-changed');
      if (down(find, clock) || find('connection.no-answer') || find('connection.sign-in-refused') || (key && key !== changed)) {
        cut();
        return;
      }
      if (offline()) for (const end of [...tunnels]) end();
      if (!!silent() !== (idle !== null)) activity();
      queue.changed(find);
    }

    const remove = faults.subscribe(update);
    cleanup = () => {
      remove();
      clock.cancel(idle);
      queue.close();
      for (const end of [...channels, ...tunnels]) end();
    };
    update();
    if (gone) throw closed();

    function deliver<T>(value: T, test = delay()): Promise<T> {
      if (gone) return Promise.reject(closed());
      if (!test) return Promise.resolve(value);
      return new Promise((resolve, reject) => {
        queue.send({}, test, () => resolve(value), () => reject(closed()));
      });
    }

    function channel(onClosed: (code?: number) => void) {
      if (gone) throw closed();
      activity();
      let reported = false;
      const end = (code?: number) => {
        if (reported) return;
        reported = true;
        channels.delete(end);
        onClosed(code);
      };
      channels.add(end);
      return {
        end,
        live: () => channels.has(end),
        data(buffer: ArrayBuffer, receive: (data: ArrayBuffer) => void, test = delay()) {
          queue.send(end, test, () => { if (channels.has(end)) receive(buffer); });
        },
        done(code?: number) {
          if (!channels.has(end)) end(code);
          else queue.send(end, delay(), () => end(code));
        },
        forget() { channels.delete(end); },
      };
    }

    const { openForward, openServerChannel, openChannel, upload } = link;
    const wrapped: Dialed = {
      ...link,
      // Only the comparison changes. Accept can persist only the real fingerprint.
      verdict: changed && changed === find('connection.key-changed') && link.verdict.kind !== 'changed'
        ? { kind: 'changed', stored: 'Test' } : link.verdict,
      isConnected: () => !gone && link.isConnected(),
      disconnect() {
        if (gone) return Promise.resolve();
        gone = true;
        cleanup();
        return link.disconnect();
      },
      transport: {
        exec(command) {
          if (gone) return Promise.reject(closed());
          activity();
          return link.transport.exec(command).then(value => deliver(value));
        },
        async openControl(command, events) {
          const wait = silent() ?? find('terminal.slow') ?? delay();
          if (wait) await deliver(null, wait);
          const stream = channel(events.onClosed);
          const raw = await link.transport.openControl(command, {
            onData: bytes => stream.data(bytes, events.onData, silent() ?? find('terminal.stops') ?? delay()),
            onClosed: stream.done,
          }).catch(error => { stream.forget(); throw error; });
          if (gone) { await raw.close(); throw closed(); }
          return {
            isOpen: () => stream.live() && raw.isOpen(),
            write(bytes) {
              if (!stream.live()) throw closed();
              activity();
              raw.write(bytes);
            },
            close() { stream.forget(); return raw.close(); },
          };
        },
        async openTerminal(command, size, events) {
          const wait = silent() ?? find('terminal.slow') ?? delay();
          if (wait) await deliver(null, wait);
          const stream = channel(events.onClosed);
          const raw = await link.transport.openTerminal(command, size, {
            onData: bytes => stream.data(bytes, events.onData, silent() ?? find('terminal.stops') ?? delay()),
            onClosed: stream.done,
          }).catch(error => { stream.forget(); throw error; });
          if (gone) { await raw.close(); throw closed(); }
          return {
            ...raw,
            isOpen: () => stream.live() && raw.isOpen(),
            write(bytes) {
              if (!stream.live()) throw closed();
              activity();
              raw.write(bytes);
            },
            close() { stream.forget(); return raw.close(); },
          };
        },
      },
    };
    if (openServerChannel) wrapped.openServerChannel = async (command, events) => {
      const stream = channel(events.onClosed);
      const protocol = frames(find, faults, queue, data => { if (stream.live()) events.onData(data); });
      const raw = await openServerChannel(command, {
        onData: protocol.data, onClosed: stream.done,
        onStderr: data => stream.data(data, events.onStderr),
      }).catch(error => { stream.forget(); throw error; });
      if (gone) { await raw.close(); throw closed(); }
      return {
        write(bytes) {
          if (!stream.live()) throw closed();
          activity();
          protocol.sent(bytes);
          raw.write(bytes);
        },
        close() { stream.forget(); return raw.close(); },
      };
    };
    if (openChannel) wrapped.openChannel = async (command, events) => {
      const stream = channel(events.onClosed);
      const raw = await openChannel(command, {
        onData: data => stream.data(data, events.onData), onClosed: stream.done,
      }).catch(error => { stream.forget(); throw error; });
      if (gone) { await raw.close(); throw closed(); }
      return { close() { stream.forget(); return raw.close(); } };
    };
    if (upload) wrapped.upload = (file, signal, progress) => {
      if (gone) return Promise.reject(closed());
      activity();
      return upload(file, signal, value => queue.send(file, delay(), () => progress(value))).then(value => deliver(value));
    };
    if (openForward) wrapped.openForward = async (host, port, onClosed) => {
      if (gone || offline()) throw refused();
      const wait = delay();
      if (wait) await deliver(null, wait);
      if (offline()) throw refused();
      activity();
      const end = () => { if (tunnels.delete(stop)) onClosed(); };
      let close: (() => Promise<void>) | undefined;
      const stop = () => { end(); void close?.().catch(() => {}); };
      tunnels.add(stop);
      const raw = await openForward(host, port, end).catch(error => { tunnels.delete(stop); throw error; });
      close = () => raw.close();
      if (!tunnels.has(stop)) { await close(); throw refused(); }
      return { localPort: raw.localPort, close() { tunnels.delete(stop); return raw.close(); } };
    };
    return wrapped;
  };
}
