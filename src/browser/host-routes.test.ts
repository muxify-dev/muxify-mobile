import { createHostRoutes, NOT_CONNECTED, routeOf, routeRequest, type Forward, type OpenForward } from './host-routes';

describe('where a host name goes', () => {
  it.each(['localhost', 'devbox', 'api.localhost', 'printer.local', '127.0.0.1', '192.168.1.20', '10.0.0.5', '::1', 'fe80::1'])(
    'sends %s through the Host',
    (host) => expect(routeOf(host)).toBe('host'),
  );

  it.each(['mac.tail1234.ts.net', '100.101.102.103'])('sends the tailnet address %s through the Host', (host) =>
    expect(routeOf(host)).toBe('host'),
  );

  it.each(['github.com', 'EXAMPLE.org.', '93.184.216.34'])('loads %s from the phone', (host) =>
    expect(routeOf(host)).toBe('direct'),
  );
});

/** Opens forwards that the test closes by hand, as the SSH library's listener ends. */
function forwards() {
  const opened: { host: string; port: number; localPort: number; closed: boolean; ended: () => void }[] = [];
  const open: OpenForward = async (host, port, onClosed) => {
    const forward = { host, port, localPort: 40000 + opened.length, closed: false, ended: onClosed };
    opened.push(forward);
    const handle: Forward = { localPort: forward.localPort, close: async () => void (forward.closed = true) };
    return handle;
  };
  return { opened, open };
}

describe('the tunnels of a Connection', () => {
  it('opens one forward for a host and port, however many connections ask', async () => {
    const { opened, open } = forwards();
    const routes = createHostRoutes(open);

    const answers = await Promise.all([routes.tunnel('localhost', 5173), routes.tunnel('localhost', 5173)]);

    expect(answers).toEqual([
      { kind: 'tunnel', port: 40000 },
      { kind: 'tunnel', port: 40000 },
    ]);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ host: 'localhost', port: 5173 });
  });

  it('opens another forward for another port or name', async () => {
    const { opened, open } = forwards();
    const routes = createHostRoutes(open);

    await routes.tunnel('localhost', 5173);
    await routes.tunnel('localhost', 8080);
    await routes.tunnel('devbox', 5173);

    expect(opened.map(({ host, port }) => `${host}:${port}`)).toEqual(['localhost:5173', 'localhost:8080', 'devbox:5173']);
  });

  it('opens a forward again after the one before it closed', async () => {
    const { opened, open } = forwards();
    const routes = createHostRoutes(open);
    await routes.tunnel('localhost', 5173);

    opened[0].ended();

    expect(await routes.tunnel('localhost', 5173)).toEqual({ kind: 'tunnel', port: 40001 });
  });

  it('refuses with the reason when the forward cannot open, and tries again on the next request', async () => {
    let fails = true;
    const { open } = forwards();
    const routes = createHostRoutes(async (host, port, onClosed) => {
      if (fails) throw new Error('channel open failure');
      return open(host, port, onClosed);
    });

    expect(await routes.tunnel('devbox', 80)).toEqual({ kind: 'refuse', reason: 'channel open failure' });
    fails = false;
    expect(await routes.tunnel('devbox', 80)).toEqual({ kind: 'tunnel', port: 40000 });
  });

  it('closes every forward when the Connection ends, and refuses after it', async () => {
    const { opened, open } = forwards();
    const routes = createHostRoutes(open);
    await routes.tunnel('localhost', 5173);
    await routes.tunnel('devbox', 80);

    await routes.closeAll();

    expect(opened.map((forward) => forward.closed)).toEqual([true, true]);
    expect(await routes.tunnel('localhost', 5173)).toEqual(NOT_CONNECTED);
  });
});

describe('answering one connection of the Web View', () => {
  it('sends a public address direct, without asking for the Host\'s Connection', async () => {
    const routes = jest.fn(async () => null);

    expect(await routeRequest(routes, 'github.com', 443)).toEqual({ kind: 'direct' });
    expect(routes).not.toHaveBeenCalled();
  });

  it('sends a Host-only address through the Host\'s tunnel', async () => {
    const { open } = forwards();

    const answer = await routeRequest(async () => createHostRoutes(open), 'localhost', 5173);

    expect(answer).toEqual({ kind: 'tunnel', port: 40000 });
  });

  it('refuses a Host-only address while the Host has no live Connection', async () => {
    expect(await routeRequest(async () => null, 'localhost', 5173)).toEqual({
      kind: 'refuse',
      reason: 'the Host is not connected',
    });
  });
});
