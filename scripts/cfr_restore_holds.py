"""Verify CFR held evidence against a separate source receipt and rebuild offline."""
import argparse
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def restore(source, expected, destination):
    data = source.read_bytes()
    check(sha256(data).hexdigest() == expected, 'source checksum mismatch')
    doc = json.loads(data)
    rows = doc['rows']
    check(doc['format'] == 'cfr-held-v1' and len(rows) == doc['count'] > 0, 'bad manifest')
    keys = dict(message='msg_id', conversation='conv_id', event='capture_event_id',
                checkpoint='checkpoint_id')
    counts = Counter()
    nodes = []
    for r in rows:
        k, raw = r['kind'], r['body']
        value = json.loads(raw)
        if k == 'archive':
            check(r['source_key'] == value['import_id'] + '/' + value['source_conversation_id'],
                  'wrong archive')
            mapping = value['raw_conversation']['mapping']
            check(len(mapping) == value['node_count'], 'missing nodes')
            for key, node in mapping.items():
                check(node.get('parent') is None or node['parent'] in mapping, 'missing parent')
                check(all(child in mapping for child in node.get('children', [])), 'missing child')
                nodes.append((r['source_key'], key, node.get('parent')))
        else:
            check(k in keys and value[keys[k]] == r['source_key'], 'wrong record')
            check(value['conv_id'] == r['conv_id'], 'wrong conversation')
            check(sha256(raw.encode()).hexdigest() == r['held_sha256'], 'changed evidence')
        counts[k] += 1
    os.close(os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
    db = sqlite3.connect(destination)
    try:
        with db:
            db.execute('CREATE TABLE evidence(kind TEXT, source_key TEXT, digest TEXT, '
                       'held_at TEXT, conv_id TEXT, body TEXT, PRIMARY KEY(kind,source_key,digest))')
            db.execute('CREATE TABLE branch(archive TEXT,node TEXT,parent TEXT, PRIMARY KEY(archive,node))')
            db.executemany('INSERT INTO evidence VALUES(:kind,:source_key,:held_sha256,:held_at,:conv_id,:body)', rows)
            db.executemany('INSERT INTO branch VALUES(?,?,?)', nodes)
    finally:
        db.close()
    db = sqlite3.connect(destination.resolve().as_uri() + '?mode=ro', uri=True)
    try:
        check(db.execute('PRAGMA integrity_check').fetchone() == ('ok',), 'SQLite integrity')
        saved = db.execute('SELECT * FROM evidence ORDER BY rowid').fetchall()
        columns = ('kind','source_key','held_sha256','held_at','conv_id','body')
        check(saved == [tuple(r[c] for c in columns) for r in rows], 'evidence readback')
        check(db.execute('SELECT * FROM branch ORDER BY rowid').fetchall() == nodes, 'branch readback')
    finally:
        db.close()
    print(json.dumps(dict(counts=counts, total=len(rows), branch_nodes=len(nodes), verified=True)))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('expected_sha256')
    parser.add_argument('new_destination', type=Path)
    args = parser.parse_args()
    restore(args.source, args.expected_sha256, args.new_destination)
