"""A slow link in front of the sandbox's sshd, for e2e/slow-launch.sh.

    python3 e2e/slow-relay.py <run directory> <sshd port> <seconds> [listen port]

Listens on a free port of 127.0.0.1 (or the same port after a break) and writes it to <run directory>/relay.port.
Each connection goes on to the sshd, and the sshd's first bytes, its SSH
banner, are held for <seconds>: every new Connection of the app takes that
much longer to sign in. It prints one "relayed" line for each Connection.

While <run directory>/slow-each exists, every chunk after the banner, in both
directions, is also held for MUXIFY_E2E_SLOW_EACH_SECONDS (1.5 by default), or
for the seconds that the file holds, when it holds a number.
A Host Server request and its answer then take at least twice that, so a
suite can see what the app shows while it waits. Chunks wait together, so the
link has a latency and keeps its throughput. A suite makes the file after
the app has connected, so the sign-in stays fast.

While <run directory>/hold-link exists, no chunk goes on in either direction. A
suite makes the file before a write and removes it once it saw what the app
shows while the write runs, so the write cannot end first on a slow Mac.

It writes nothing outside the run directory, and it stops by itself once the
run directory is gone, which is the last thing the sandbox does.
"""

import os
import socket
import sys
import threading
import time

root, target_port, delay = sys.argv[1], int(sys.argv[2]), float(sys.argv[3])
each = float(os.environ.get("MUXIFY_E2E_SLOW_EACH_SECONDS", "1.5"))
slow_each = os.path.join(root, "slow-each")
hold_link = os.path.join(root, "hold-link")


def held_each():
    """The hold of a chunk now: the seconds in the slow-each file, else the default, and 0 with no file."""
    try:
        with open(slow_each) as marker:
            return float(marker.read().strip() or each)
    except FileNotFoundError:
        return 0
    except ValueError:
        return each


def shut(*ends):
    for end in ends:
        try:
            end.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


def pipe(source, sink, hold):
    """Passes each chunk on after its hold, and holds the chunks together: a link
    with a latency, not one that moves a chunk at a time. Chatty traffic, such as
    the keepalive, then waits as long as a request does, and not longer."""
    queue = []
    ready = threading.Condition()

    def send():
        try:
            while True:
                with ready:
                    while not queue:
                        ready.wait()
                    due, data = queue.pop(0)
                if data is None:
                    break
                pause = due - time.time()
                if pause > 0:
                    time.sleep(pause)
                while os.path.exists(hold_link):
                    time.sleep(0.05)
                sink.sendall(data)
        except OSError:
            pass
        finally:
            shut(source, sink)

    threading.Thread(target=send, daemon=True).start()
    first = True
    try:
        while True:
            data = source.recv(65536)
            if not data:
                break
            held = delay if first and hold else held_each()
            first = False
            with ready:
                queue.append((time.time() + held, data))
                ready.notify()
    except OSError:
        pass
    finally:
        with ready:
            queue.append((0, None))
            ready.notify()


def serve(client):
    print(f"relayed a Connection, its banner held {delay} s", flush=True)
    try:
        upstream = socket.create_connection(("127.0.0.1", target_port))
    except OSError:
        client.close()
        return
    threading.Thread(target=pipe, args=(client, upstream, False), daemon=True).start()
    threading.Thread(target=pipe, args=(upstream, client, True), daemon=True).start()


def stop_with_the_run():
    while os.path.isdir(root):
        time.sleep(0.5)
    os._exit(0)


listener = socket.socket()
listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
listener.bind(("127.0.0.1", int(sys.argv[4]) if len(sys.argv) > 4 else 0))
listener.listen(16)
with open(os.path.join(root, "relay.port.tmp"), "w") as out:
    out.write(str(listener.getsockname()[1]))
os.rename(os.path.join(root, "relay.port.tmp"), os.path.join(root, "relay.port"))
threading.Thread(target=stop_with_the_run, daemon=True).start()
while True:
    connection, _ = listener.accept()
    serve(connection)
