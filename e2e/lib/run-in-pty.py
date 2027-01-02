"""Runs a shell command on a terminal of COLS x ROWS and copies what it writes to stdout, and stdin to it."""
import fcntl
import os
import pty
import select
import struct
import sys
import termios

cols, rows, command = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
pid, terminal = pty.fork()
if pid == 0:
    # The size comes first: tmux reads it as it attaches.
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    os.execvp("/bin/sh", ["sh", "-c", command])
while True:
    for ready in select.select([terminal, 0], [], [])[0]:
        try:
            data = os.read(ready, 65536)
        except OSError:
            data = b""
        if not data:
            sys.exit(0)
        os.write(1 if ready == terminal else terminal, data)
