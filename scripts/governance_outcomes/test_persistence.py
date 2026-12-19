import os
import tempfile
import unittest
from multiprocessing import Process
from runtime import database
from persistence import inventory, consolidate, save, restore, pilot_holds, next_inspection, STAGES


def interrupt(path):
    db = database(path)
    save(db, 'op', {'stage': 'recorded'})
    os._exit(75)


class TestPersistence(unittest.TestCase):
    def setUp(self):
        self.origin = '00000000-0000-4000-8000-000000000001'
        self.chat = dict(project_id='test', conversation_id=self.origin,
                         private_url='https://chatgpt.com/c/' + self.origin, title='same')
        self.task = dict(source=self.origin, operation='a', owner='lane', checkpoint='first',
                         requires=[], next='inspect', paid_api=False, paused=False,
                         mode='included_ci_read', owner_verified=True)
        self.events = [dict(operation='op', revision='head', id=str(i), stage=stage)
                       for i,stage in enumerate(STAGES)]
        a,b,c,d,e,f = self.events
        a.update(worker='one', epoch=1, automatic=True, native_activation_receipt='start')
        b.update(worker='one', epoch=1, exit=75)
        c.update(worker='two', epoch=2, automatic=True, stale_denied=True, output_count=1,
                 native_continuation_receipt='continuation')
        d.update(worker='review', qualified=True, verdict='ACCEPT', hosted=True, automatic=True,
                 ballot_relay_automatic=True)
        for item in (c,d,e,f):
            item.update(digest='a'*64)
        for item in (e,f):
            item.update(destination=self.origin, message_id='receipt')
        e.update(automatic=True)
        f.update(occurrences=1, independent=True, after_replay=True, after_relay_restart=True,
                 stop_verified=True)

    def test_killed_after_commit(self):
        with tempfile.TemporaryDirectory() as path:
            p = Process(target=interrupt, args=(path,))
            p.start()
            p.join(10)
            self.assertEqual(p.exitcode,75)
            db = database(path)
            token = save(db, 'op', {'stage':'recorded'})
            self.assertEqual(db.execute('select count(*) from persistence_journal').fetchone()[0],1)
            self.assertEqual(restore(db,'op',token)['stage'],'recorded')
            with self.assertRaises(ValueError):
                save(db,'op',{'stage':'second'})
            newer = save(db,'op',{'stage':'second'},token)
            db.execute("update persistence_journal set payload='{}' where seq=1")
            with self.assertRaises(ValueError):
                restore(db,'op',newer)
            db.close()

    def test_inventory(self):
        other = self.origin[:-1]+'2'
        chats = inventory([self.chat,self.chat,dict(self.chat,conversation_id=other,
                           private_url='https://chatgpt.com/c/'+other)],'test')
        self.assertEqual(len(chats),2)
        tasks = consolidate([self.task,dict(self.task,source=other)],chats)
        self.assertEqual(len(tasks['a']['sources']),2)
        for change in [dict(owner='another'),dict(next='changed')]:
            with self.assertRaises(ValueError):
                consolidate([self.task,dict(self.task,**change)],chats)
        with self.assertRaises(ValueError):
            inventory([self.chat],'other')
        with self.assertRaises(ValueError):
            inventory([dict(self.chat,private_url='https://chatgpt.com/c/'+other)],'test')

    def test_selector(self):
        for deps in [['unknown'],['a']]:
            with self.assertRaises(ValueError):
                consolidate([dict(self.task,requires=deps)],{self.origin})
        tasks = consolidate([dict(self.task,operation='b',requires=['a']),self.task],{self.origin})
        self.assertEqual(next_inspection(tasks,[],set(),set()),'a')
        self.assertEqual(next_inspection(tasks,[],{'a'},set()),'b')
        self.assertIsNone(next_inspection(tasks,['pilot'],set(),set()))
        self.assertIsNone(next_inspection(tasks,[],set(),{'a'}))
        for change in (dict(paid_api=True),dict(paused=True),dict(owner_verified=False)):
            self.assertIsNone(next_inspection(consolidate([dict(self.task,**change)],{self.origin}),[],set(),set()))

    def test_forge_gates(self):
        check = lambda events: pilot_holds('op','head',self.origin,events)
        self.assertEqual(check(self.events),[])
        self.assertEqual(check(self.events+self.events),[])
        self.assertTrue(check(self.events[:-1]))
        self.assertTrue(check(self.events+[dict(self.events[-2],id='repeat')]))
        for index,change in [(0,dict(automatic=False)),(0,dict(native_activation_receipt=None)),
            (1,dict(exit=0)),(2,dict(epoch=1)),(2,dict(worker='one')),(3,dict(worker='two')),
            (3,dict(qualified=False)),(3,dict(verdict='HOLD')),(3,dict(digest='b'*64)),
            (4,dict(destination='wrong')),(5,dict(revision='stale')),(5,dict(occurrences=2)),
            (5,dict(stop_verified=False)),(5,dict(after_replay=False))]:
            bad = list(self.events)
            bad[index] = dict(bad[index],**change)
            self.assertTrue(check(bad),change)

    def test_rollout_requires_unattended_review_and_return_evidence(self):
        for index, field, reason in [
            (2, 'automatic', 'worker recovery'),
            (2, 'output_count', 'artifact binding'),
            (3, 'hosted', 'unattended review and ballot relay'),
            (3, 'automatic', 'unattended review and ballot relay'),
            (3, 'ballot_relay_automatic', 'unattended review and ballot relay'),
            (4, 'automatic', 'unattended return recovery'),
            (5, 'after_relay_restart', 'unattended return recovery'),
        ]:
            with self.subTest(field=field, stage=STAGES[index]):
                events = [dict(event) for event in self.events]
                del events[index][field]
                holds = pilot_holds('op', 'head', self.origin, events)
                self.assertEqual(holds, [reason])
                tasks = consolidate([self.task], {self.origin})
                self.assertIsNone(next_inspection(tasks, holds, set(), set()))

    def test_restore_closed_register(self):
        from restore_register import import_register
        from runtime import digest
        import json
        with tempfile.TemporaryDirectory() as path:
            data = dict(scope='test',status='HOLD',operation_links={},open_records={},
                        conversations={self.origin:self.chat})
            key = 'chat:'+self.origin
            encoded = json.dumps(self.chat, sort_keys=True, separators=(',', ':'))
            data['checkpoint_tokens'] = {key:digest([key,None,encoded])}
            expected = digest(data)
            data['digest'] = expected
            for _ in range(2):
                self.assertEqual(import_register(data,expected,path)['records'],1)
            data['status'] = 'active'
            with self.assertRaises(ValueError):
                import_register(data,expected,path)
            data['status'] = 'HOLD'
            data['conversations'][self.origin]['title'] = 'edited'
            with self.assertRaises(ValueError):
                import_register(data,expected,path)
