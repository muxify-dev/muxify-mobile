"""Writes the long Claude Code Transcript of e2e/lib/transcript.sh's `seed_long`, in the shape of 2.1.296.

    python3 -I long-transcript.py <transcript.jsonl> <conversation id>

It has 1,000 Entries. Each text starts with LONG-<index>, so a suite can tell
which Entry a row is. Near the end are a Bash result of 400 KB whose last line
is LONG-400K-END, one of 1 MB whose last line is LONG-1M-END, and an Agent call
whose sub-agent Transcript and .meta.json it writes in the folder beside the
Transcript, where the Host looks for them (desktop 01).
"""
import json
import os
import sys

path, session = sys.argv[1:3]
COUNT = 1000
AGENT_ID = "a1b2c3d4e5f60718"
AGENT_CALL = "toolu_LONGAGENT0001"

stamp = 0


def base(sidechain=False):
    global stamp
    stamp += 1
    record = {"isSidechain": sidechain, "userType": "external", "cwd": "/work", "sessionId": session, "version": "2.1.296",
              "timestamp": "2026-11-29T10:%02d:%02d.000Z" % (stamp // 60 % 60, stamp % 60),
              "uuid": "00000000-0000-4000-8000-%012d" % stamp, "parentUuid": None}
    if sidechain:
        record["agentId"] = AGENT_ID
    return record


def user(text, sidechain=False):
    return {**base(sidechain), "type": "user", "message": {"role": "user", "content": text}}


def assistant(content, sidechain=False):
    record = base(sidechain)
    return {**record, "type": "assistant", "message": {"id": "msg_%08d" % stamp, "type": "message", "role": "assistant", "content": content}}


def said(text, sidechain=False):
    return assistant([{"type": "text", "text": text}], sidechain)


def call(tool_id, name, tool_input, sidechain=False):
    return assistant([{"type": "tool_use", "id": tool_id, "name": name, "input": tool_input}], sidechain)


def result(tool_id, text, sidechain=False):
    return {**base(sidechain), "type": "user",
            "message": {"role": "user", "content": [{"tool_use_id": tool_id, "type": "tool_result", "content": text, "is_error": False}]}}


def sized(tag, size):
    """Lines of text up to `size` bytes, whose last line is <tag>-END."""
    end = "\n%s-END" % tag
    lines, total, n = [], 0, 0
    while True:
        line = "%s line %06d %s\n" % (tag, n, "x" * 60)
        if total + len(line) + len(end) > size:
            break
        lines.append(line)
        total += len(line)
        n += 1
    body = "".join(lines)
    return body + "y" * (size - len(body) - len(end)) + end


# The last Entries: two long results, the sub-agent's call and result, and the last answer.
tail = [
    lambda i: call("toolu_LONG400K", "Bash", {"command": "cat big-400k.log", "description": "LONG-%d the 400 KB log" % i}),
    lambda i: result("toolu_LONG400K", sized("LONG-400K", 400 * 1024)),
    lambda i: call("toolu_LONG1M", "Bash", {"command": "cat big-1m.log", "description": "LONG-%d the 1 MB log" % i}),
    lambda i: result("toolu_LONG1M", sized("LONG-1M", 1024 * 1024)),
    lambda i: call(AGENT_CALL, "Agent", {"description": "Find the flaky test", "subagent_type": "Explore",
                                         "prompt": "LONG-%d find the flaky test" % i}),
    lambda i: result(AGENT_CALL, "LONG-%d Found it.\n<usage>subagent_tokens: 1200\ntool_uses: 38\nduration_ms: 9000</usage>" % i),
    lambda i: said("LONG-LAST the last answer"),
]

records = [user("LONG-0 the first message")]
while len(records) < COUNT - len(tail):
    i = len(records)
    step = i % 6
    if step in (1, 4):
        records.append(said("LONG-%d an answer with some words in it, so that the row takes more than one line on a phone" % i))
    elif step == 2:
        records.append(call("toolu_LONG%06d" % i, "Bash", {"command": "echo LONG-%d" % i}))
    elif step == 3:
        records.append(result("toolu_LONG%06d" % (i - 1), "LONG-%d done" % i))
    else:
        records.append(user("LONG-%d a question" % i))
for make in tail:
    records.append(make(len(records)))

with open(path, "w") as out:
    for record in records:
        out.write(json.dumps(record) + "\n")

folder = os.path.join(os.path.splitext(path)[0], "subagents")
os.makedirs(folder, exist_ok=True)
with open(os.path.join(folder, "agent-%s.meta.json" % AGENT_ID), "w") as out:
    json.dump({"agentType": "Explore", "description": "Find the flaky test", "toolUseId": AGENT_CALL, "finished": True}, out)
with open(os.path.join(folder, "agent-%s.jsonl" % AGENT_ID), "w") as out:
    sub = [user("SUB-0 find the flaky test", True)]
    for n in range(1, 6):
        sub.append(said("SUB-%d looking in the parser tests" % n, True))
    sub.append(said("SUB-LAST found it in parser_test.go", True))
    for record in sub:
        out.write(json.dumps(record) + "\n")
