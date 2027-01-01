"""Independent offline checker for pairs of NCAP-001 captures. No runner import."""
import hashlib
import json
import sys
from pathlib import Path


def check(condition, label):
    if not condition:
        raise ValueError(label)


def verify(lines):
    check(len(lines) == 7, 'incomplete capture')
    meta, *steps, end = lines
    runner = Path(__file__).with_name('ncap_plugin.py')
    check(meta['runner'] == hashlib.sha256(runner.read_bytes()).hexdigest(), 'runner mismatch')
    check(meta['version'] == 'codex-cli 0.175.0' and end == {'cleanup': True}, 'version or cleanup')
    check(meta['key'] == 'receipt@co-mind-test:hooks.json:pre_tool_use:0:0', 'hook identity')
    declaration = 'sha256:2d68f650eae07be6d88c9f6d72e8a4877d8fb4600b0475bb440ef0f80387e82f/'
    a = declaration + 'sha256:91823867bdb9dfe8fee2e77a85b30fbcdb7d0fc632946b4d1374ba76b9d87705'
    b = declaration + 'sha256:d6e028ba9fe736708a48e5ea1703b825509fa58d63717a27b3a5ed938c806ed9'
    expected = [
        ('baseline', 'untrusted', a, '', None),
        ('approved', 'trusted', a, 'A', 'A'),
        ('restart', 'trusted', a, 'AA', 'A'),
        ('script-only edit', 'modified', b, 'AA', None),
        ('renewed', 'trusted', b, 'AAB', 'B'),
    ]
    for step, (name, status, digest, receipts, deny) in zip(steps, expected):
        check((step['stage'], step['status'], step['hash'], step['receipts']) ==
              (name, status, digest, list(receipts)), name)
        output = step['output']
        if deny:
            check(output == f'Command blocked by PreToolUse hook: NCAP_DENY_{deny}. Command: printf NCAP', name)
        else:
            check('PreToolUse' not in output and ('NETLINK_ROUTE' in output or
                  ('Process exited with code 0' in output and output.rstrip().endswith('NCAP'))), name)
    configs = [s['config'] for s in steps]
    check(configs[1] == configs[2] == configs[3] and len(set(configs)) == 3, 'approval drift')
    return [s['thread'] for s in steps]


if __name__ == '__main__':
    rows = [json.loads(line) for line in Path(sys.argv[1]).read_text().splitlines()]
    check(len(rows) == 14 and rows[0] == rows[7], 'need two matching builds')
    check(len(set(verify(rows[:7]) + verify(rows[7:]))) == 10, 'reused thread')
    check(rows[1]['config'] != rows[8]['config'], 'reused configuration')
    print('PASS | two captures, ten distinct threads, six receipts, two cleanups')
