"""Restore a private Test register into an owner-local journal without enqueuing work."""
import argparse
import json
from pathlib import Path
from persistence import inventory, consolidate, save, restore
from runtime import database, digest


def import_register(data, expected, directory):
    # The operator must supply the independent digest from the continuity record.
    body = dict(data)
    token = body.pop('digest')
    if token != expected or digest(body) != expected or body.get('status') != 'HOLD':
        raise ValueError('unexpected register or release state')
    chats = inventory(body['conversations'].values(),body['scope'])
    if chats != body['conversations']:
        raise ValueError('chat index mismatch')
    tasks = body['operation_links']
    linked = consolidate([dict(row['task'], source=cid) for row in tasks.values()
                          for cid in row['sources']],chats)
    if tasks != linked or any(r['task']['paused'] is not True for r in tasks.values()):
        raise ValueError('invalid or active operation')
    entries = {'chat:'+k:v for k,v in chats.items()}
    entries.update({'operation:'+k:v for k,v in linked.items()})
    entries.update({'record:'+k:v for k,v in body['open_records'].items()})
    expected_tokens = body['checkpoint_tokens']
    if set(expected_tokens) != set(entries):
        raise ValueError('missing token')
    for key, value in entries.items():
        encoded = json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False)
        if digest([key,None,encoded]) != expected_tokens[key]:
            raise ValueError('checkpoint mismatch')
    # Separate snapshot namespace per digest. A crash can only leave a resumable
    # prefix. Never treat a partially restored journal as an executable queue.
    target = Path(directory) / expected
    db = database(target)
    try:
        for key, value in entries.items():
            save(db,key,value)
    finally:
        db.close()
    db = database(target)
    try:
        for key,value in entries.items():
            if restore(db,key,expected_tokens[key]) != value:
                raise ValueError('mismatched readback')
        if db.execute('SELECT count(*) FROM persistence_journal').fetchone()[0] != len(entries):
            raise ValueError('unexpected checkpoint')
        return dict(records=len(entries), operations=len(tasks), chats=len(chats), dispatches=0)
    finally:
        db.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('register',type=Path)
    parser.add_argument('digest',help='Independent SHA-256 of canonical register body from the RunBook')
    parser.add_argument('private_directory',type=Path)
    options = parser.parse_args()
    print(json.dumps(import_register(json.loads(options.register.read_text(encoding='utf8')),
                                     options.digest, options.private_directory)))
