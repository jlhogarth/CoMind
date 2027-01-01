"""Private Test reconciliation. No dispatch, provider, chat write or spend authority."""
from graphlib import TopologicalSorter
import json
import re
from uuid import UUID
from runtime import digest, write

HEX = re.compile(r'[0-9a-f]{64}')
STAGES = ('pickup', 'interrupted', 'recovered', 'review', 'return', 'readback')


def inventory(rows, project):
    """Identity is project + conversation ID. Title matches are never dedup keys."""
    index = {}
    for row in rows:
        if not project or row['project_id'] != project:
            raise ValueError('wrong scope')
        cid = str(UUID(row['conversation_id']))
        if row['private_url'] != 'https://chatgpt.com/c/' + cid:
            raise ValueError('unbound destination')
        if cid in index and index[cid] != row:
            raise ValueError('conflicting observation')
        index[cid] = row
    return index


def consolidate(observations, chats):
    """Require explicit operation links. Missing or cyclic dependencies stop publication."""
    tasks = {}
    for item in observations:
        key = item['operation']
        if not key or not item['owner'] or not item['checkpoint'] or not item['next']:
            raise ValueError('incomplete checkpoint')
        cid = item['source']
        if cid not in chats:
            raise ValueError('unknown origin')
        task = {k: v for k, v in item.items() if k != 'source'}
        if key in tasks and task != tasks[key]['task']:
            raise ValueError('conflicting operation')
        tasks.setdefault(key, dict(task=task, sources=[]))
        if cid not in tasks[key]['sources']:
            tasks[key]['sources'].append(cid)
    graph = {k: r['task']['requires'] for k, r in tasks.items()}
    order = list(TopologicalSorter(graph).static_order())
    if set(order) != set(tasks):
        raise ValueError('unresolved dependency')
    for task in tasks.values():
        task['sources'].sort()
    return {k: tasks[k] for k in order}


def save(db, key, payload, previous=None):
    """Compare-and-append. Same retry returns the original receipt, never a new revision."""
    encoded = json.dumps(payload, sort_keys=True, separators=(',', ':'), allow_nan=False)
    token = digest([key, previous, encoded])
    with write(db):
        db.execute("""CREATE TABLE IF NOT EXISTS persistence_journal(
            seq INTEGER PRIMARY KEY, name TEXT NOT NULL, prior TEXT,
            token TEXT NOT NULL UNIQUE, payload TEXT NOT NULL)""")
        latest = db.execute("SELECT token FROM persistence_journal WHERE name=? ORDER BY seq DESC LIMIT 1",
                            (key,)).fetchone()
        if latest and latest[0] == token:
            return token
        if (latest[0] if latest else None) != previous:
            raise ValueError('stale checkpoint')
        db.execute("INSERT INTO persistence_journal(name, prior, token, payload) VALUES(?,?,?,?)",
                   (key, previous, token, encoded))
    return token


def restore(db, key, expected):
    previous = None
    for prior, token, encoded in db.execute(
            "SELECT prior, token, payload FROM persistence_journal WHERE name=? ORDER BY seq", (key,)):
        if previous != prior or digest([key, prior, encoded]) != token:
            raise ValueError('broken checkpoint chain')
        previous = token
    if not previous or previous != expected:
        raise ValueError('unexpected revision')
    return json.loads(encoded)


def pilot_holds(operation, revision, origin, events):
    """Evaluate independently obtained receipts, never treat supplied JSON as authorization.
    A merged duplicate with a different event ID is a conflict, even for the same artifact.
    """
    if not operation or not revision or not origin:
        return ['binding']
    distinct = {}
    for row in events:
        if (row.get('operation'), row.get('revision')) != (operation, revision):
            return ['wrong task or revision']
        eid = row.get('id')
        if not eid or (eid in distinct and row != distinct[eid]):
            return ['receipt conflict']
        distinct[eid] = row
    rows = list(distinct.values())
    if tuple(r.get('stage') for r in rows) != STAGES[:len(rows)]:
        return ['ambiguous sequence']
    if len(rows) != len(STAGES):
        return list(STAGES[len(rows):])
    first, stop, resume, review, delivery, read = rows
    holds = []
    if (not first.get('worker') or first.get('automatic') is not True
            or type(first.get('epoch')) is not int or first.get('epoch') != 1 or type(stop.get('epoch')) is not int or stop.get('epoch') != 1
            or stop.get('worker') != first['worker'] or stop.get('exit') != 75
            or not resume.get('worker') or resume['worker'] == first['worker']
            or type(resume.get('epoch')) is not int or resume['epoch'] != 2
            or resume.get('automatic') is not True or resume.get('stale_denied') is not True):
        holds.append('worker recovery')
    if not first.get('native_activation_receipt') or not resume.get('native_continuation_receipt'):
        holds.append('native persistence')
    artifact = resume.get('digest')
    if (type(resume.get('output_count')) is not int or resume['output_count'] != 1
            or not isinstance(artifact, str) or not HEX.fullmatch(artifact) or any(
                x.get('digest') != artifact for x in (review, delivery, read))):
        holds.append('artifact binding')
    if (review.get('verdict') != 'ACCEPT' or review.get('qualified') is not True
            or not review.get('worker') or review['worker'] in (first.get('worker'), resume.get('worker'))):
        holds.append('independent review')
    if (review.get('hosted') is not True or review.get('automatic') is not True
            or review.get('ballot_relay_automatic') is not True):
        holds.append('unattended review and ballot relay')
    if (delivery.get('destination') != origin or read.get('destination') != origin
            or not delivery.get('message_id') or delivery['message_id'] != read.get('message_id')
            or type(read.get('occurrences')) is not int or read.get('occurrences') != 1 or read.get('independent') is not True
            or read.get('after_replay') is not True or read.get('stop_verified') is not True):
        holds.append('return and stop')
    if delivery.get('automatic') is not True or read.get('after_relay_restart') is not True:
        holds.append('unattended return recovery')
    return holds


def next_inspection(tasks, holds, verified, active):
    """At most one candidate for the owner's existing read-only CI worker. Never enqueue."""
    if holds or active:
        return None
    for key, row in tasks.items():
        task = row['task']
        if (key not in verified and task.get('mode') == 'included_ci_read'
                and task.get('owner_verified') is True and task.get('paused') is False
                and task.get('paid_api') is False and set(task['requires']) <= set(verified)):
            return key
    return None
