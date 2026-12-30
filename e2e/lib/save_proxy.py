"""Hold only the Note and Check replies. Pings and the Attach keep running."""
import json
from pathlib import Path
import subprocess
import sys
import threading
import time

root = Path(sys.argv[1])
server = subprocess.Popen([root / "bin/muxify-real", "server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
out = threading.Lock()
pending = {}


def send(line):
    with out:
        sys.stdout.buffer.write(line)
        sys.stdout.buffer.flush()


def refused(frame, reason):
    error = {"code": "failed", "message": "Cannot save.", "topic_failure": {"kind": reason}}
    return (json.dumps({"id": frame["id"], "kind": "end", "end": {"error": error}}) + "\n").encode()


def mode():
    return (root / "mode").read_text().strip()


def delayed(line, phase):
    end = time.monotonic() + 16
    while mode() == phase and time.monotonic() < end:
        time.sleep(0.05)
    send(line)


def envelope(line):
    # The handshake can include lines outside the request stream.
    try:
        frame = json.loads(line)
    except ValueError:
        return {}
    return frame if isinstance(frame, dict) else {}


def phone():
    for line in sys.stdin.buffer:
        frame = envelope(line)
        request = frame.get("request") if frame.get("kind") == "request" else {}
        command = request.get("environment", {}).get("command", {})
        phase = mode()
        if "note" in command:
            with (root / "writes").open("a") as log:
                print(command["note"]["text"], file=log)
            if phase == "refuse":
                send(refused(frame, "invalid_request"))
                continue
            if phase in ("first", "retry"):
                pending[frame["id"]] = phase
        if "topic" in request.get("subscribe", {}):
            if phase == "no-read":
                send(refused(frame, "failed"))
                continue
            if phase == "checking":
                pending[frame["id"]] = phase
        server.stdin.write(line)
        server.stdin.flush()
    server.stdin.close()


threading.Thread(target=phone, daemon=True).start()
for line in server.stdout:
    frame = envelope(line)
    phase = pending.pop(frame.get("id"), None)
    if phase:
        if phase == "retry":
            line = refused(frame, "request_in_doubt")
        threading.Thread(target=delayed, args=(line, phase), daemon=True).start()
    else:
        send(line)
sys.exit(server.wait())
