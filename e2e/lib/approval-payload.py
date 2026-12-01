#!/usr/bin/env python3
"""A Claude Code `PermissionRequest` payload for e2e/chat-approvals.sh, in the shapes that desktop's
scripts/verify/suites/chat_view_approvals.py sends (Claude Code 2.1.332), for the Pane's conversation.

    approval-payload.py tool <transcript> <cwd> <command> [<suggestions JSON>]
    approval-payload.py question <transcript> <cwd> <questions JSON: [[text, [labels], multi], ...]>
    approval-payload.py plan <transcript> <cwd> <plan file>

Without suggestions, a tool payload suggests the rule that allows the command in the project. Each
option of a question has the description "<label> paint". The conversation id is $CONVERSATION_ID.
"""
import json
import os
import pathlib
import sys

kind, transcript, cwd = sys.argv[1:4]
base = dict(session_id=os.environ['CONVERSATION_ID'], transcript_path=transcript, cwd=cwd,
            permission_mode='default', hook_event_name='PermissionRequest')
if kind == 'tool':
    command = sys.argv[4]
    suggestions = json.loads(sys.argv[5]) if len(sys.argv) > 5 else [
        dict(type='addRules', rules=[dict(toolName='Bash', ruleContent=command)], behavior='allow', destination='localSettings')]
    body = dict(base, tool_name='Bash', tool_input=dict(command=command, description='Make a file for the check'),
                permission_suggestions=suggestions)
elif kind == 'question':
    body = dict(base, tool_name='AskUserQuestion', tool_input=dict(questions=[
        dict(question=text, header=text.split()[-1].rstrip('?'), multiSelect=multi,
             options=[dict(label=label, description=label + ' paint') for label in labels])
        for text, labels, multi in json.loads(sys.argv[4])]))
elif kind == 'plan':
    plan = pathlib.Path(sys.argv[4])
    body = dict(base, permission_mode='plan', tool_name='ExitPlanMode',
                tool_input=dict(plan=plan.read_text(), planFilePath=str(plan)))
else:
    sys.exit('unknown payload kind ' + kind)
print(json.dumps(body))
