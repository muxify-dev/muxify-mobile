#!/usr/bin/env python3
"""Another client of the sandbox's Host, for e2e/chat-approvals.sh codex: a `muxify server` that the suite runs
itself, as the Mac app or a second phone runs one. Run it in the sandbox's environment (e2e/sandbox.sh), with the
HOME of the sandbox's sshd, where the Host reads the Codex reports.

    watcher.py watch <pane> <items file>   subscribes to the Pane's conversation with watch: true, as a Chat View
                                            does, and appends each item to the file as one JSON line, until killed
    watcher.py ping <count>                 sends <count> pings and prints the round trip of each in ms

A watching subscription holds the Host's presence file, so a waiting Codex hook stays held for it (desktop ADR 0109).
"""
import json
import os
import subprocess
import sys
import time

# Without this the Host Server ends a client that has sent nothing for 45 s.
env = dict(os.environ, MUXIFY_SERVER_SILENCE='600')
server = subprocess.Popen(['muxify', 'server'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env)


def send(frame):
    server.stdin.write((json.dumps(frame) + '\n').encode())
    server.stdin.flush()


def frames():
    for line in server.stdout:
        try:
            yield json.loads(line)
        except json.JSONDecodeError:
            continue


for line in server.stdout:
    if line.strip() == b'MUXIFY-PROTOCOL':
        break
hello = json.loads(server.stdout.readline())
if 'approvals' not in hello['hello']['capabilities']:
    sys.exit('the Host Server does not offer approvals: %s' % hello)
send(dict(hello=dict(build='e2e watcher', capabilities=['conversation', 'approvals'], protocol=2), id=0, kind='hello'))

mode = sys.argv[1]
if mode == 'watch':
    pane, out = sys.argv[2], sys.argv[3]
    send(dict(id=1, kind='request', request=dict(subscribe=dict(conversation=dict(pane=pane, after=None, have=None, watch=True)))))
    with open(out, 'a') as items:
        for frame in frames():
            if frame.get('kind') == 'item':
                items.write(json.dumps(frame['item']) + '\n')
                items.flush()
elif mode == 'ping':
    times = []
    for n in range(int(sys.argv[2])):
        started = time.monotonic()
        send(dict(id=10 + n, kind='request', request=dict(ping={})))
        next(frame for frame in frames() if frame.get('id') == 10 + n and frame.get('kind') == 'end')
        times.append((time.monotonic() - started) * 1000)
    print(' '.join('%.1f' % t for t in times))
    server.stdin.close()
    server.wait(timeout=5)
else:
    sys.exit('unknown mode ' + mode)
