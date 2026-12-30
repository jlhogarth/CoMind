from datetime import datetime, timedelta, timezone
import hashlib
import json
import unittest

from forge_relay import propose, propose_recovered


class TestForgeRelay(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 18, tzinfo=timezone.utc)
        self.task = "00000000-0000-4000-8000-000000000001"
        self.origin = "00000000-0000-4000-8000-000000000002"
        self.digest = "a" * 64
        common = dict(task=self.task, revision="b" * 40, author_run=101)
        self.grant = dict(common, scope="test", origin=self.origin, reviewer_run=102,
                          active=True, paused=False, revoked=False,
                          issued_at=self.now - timedelta(minutes=1),
                          expires_at=self.now + timedelta(minutes=10))
        self.output = dict(common, digest=self.digest, epoch=2, body="private")
        self.review = dict(common, digest=self.digest, verdict="ACCEPT", qualified=True,
                           reviewer_run=102)
        self.dest = dict(scope="test", origin=self.origin, exact_binding=True)
        self.key = hashlib.sha256(json.dumps(["foundry-test-return-v1", self.task,
                                               self.origin],
                                              separators=(",", ":")).encode()).hexdigest()
        self.delivery = dict(key=self.key, exact_readback=True, occurrences=0, state="absent")

    def call(self, **overrides):
        args = dict(enrollment=self.grant, output=self.output, review=self.review,
                    destination=self.dest, delivery=self.delivery, now=self.now)
        return propose(**(args | overrides))

    def test_deterministic_proposal_contains_no_private_content(self):
        self.assertEqual(self.call(), ("eligible for outbox", dict(
            key=self.key, digest=self.digest, task=self.task, origin=self.origin)))
        newer = self.grant | dict(expires_at=self.now + timedelta(minutes=20))
        self.assertEqual(self.call(enrollment=newer), self.call())

    def test_delivery_not_repeated_even_after_expiry(self):
        delivered = self.delivery | dict(state="delivered", occurrences=1, message_id="readback",
                                         digest=self.digest)
        expired = self.grant | dict(expires_at=self.now, revoked=True)
        self.assertEqual(self.call(delivery=delivered, enrollment=expired),
                         ("already delivered", self.key))

    def test_changed_digest_cannot_replay_a_completed_task(self):
        delivered = self.delivery | dict(state="delivered", occurrences=1, message_id="readback",
                                         digest=self.digest)
        changed = "c" * 64
        self.assertEqual(self.call(delivery=delivered, output=self.output | dict(digest=changed),
                                   review=self.review | dict(digest=changed))[0], "hold")
        self.assertEqual(self.call(output=self.output | dict(digest=changed),
                                   review=self.review | dict(digest=changed))[1]["key"], self.key)

    def test_fail_closed_on_scope_authority_review_and_ambiguity(self):
        for name, source, changes in [
            ("enrollment", self.grant, [dict(active=False), dict(revoked=True), dict(paused=True),
                 dict(expires_at=self.now), dict(issued_at=self.now + timedelta(minutes=1)),
                 dict(reviewer_run=101), dict(scope="production")]),
            ("output", self.output, [dict(task=self.origin), dict(epoch=True),
                 dict(revision="c" * 40)]),
            ("review", self.review, [dict(verdict="HOLD"), dict(qualified=1),
                 dict(digest="c" * 64), dict(reviewer_run=104)]),
            ("destination", self.dest, [dict(origin=self.task), dict(exact_binding=False)]),
            ("delivery", self.delivery, [dict(state="pending"), dict(occurrences=False),
                 dict(state="delivered", occurrences=2, message_id="duplicate"),
                 dict(exact_readback=False), dict(key="wrong"), dict(message_id="unexpected")]),
        ]:
            for change in changes:
                with self.subTest(name=name, change=change):
                    self.assertEqual(self.call(**{name: source | change})[0], "hold")
        self.assertEqual(self.call(delivery=None)[0], "hold")

    def test_native_recovery_requires_canonical_output_and_review(self):
        binding = dict(task=self.task, origin=self.origin, revision=self.grant["revision"],
                       request="00000000-0000-4000-8000-000000000003",
                       grant="00000000-0000-4000-8000-000000000004",
                       author_run=101, reviewer_run=102, epoch=2,
                       native_task_id="synthetic-native-id", native_server_id="fixture-server",
                       native_principal="fixture-owner")
        candidate = binding | dict(digest=self.digest)
        verified = binding | dict(scope="test", exact_readback=True)
        def call(**changes):
            args = dict(enrollment=self.grant | dict(request=binding["request"], grant=binding["grant"]),
                        output=self.output | dict(grant=binding["grant"]), review=self.review,
                        destination=self.dest, delivery=self.delivery, now=self.now,
                        native_binding=verified, native_candidate=candidate)
            return propose_recovered(**(args | changes))
        self.assertEqual(call(), self.call())
        for changes in [
            dict(native_binding=None),
            dict(native_binding=verified | dict(exact_readback=False)),
            dict(native_candidate=candidate | dict(native_task_id="other")),
            dict(native_candidate=candidate | dict(epoch=3)),
            dict(native_candidate=candidate | dict(digest="c"*64)),
            dict(native_candidate=candidate | dict(origin=self.task)),
            dict(output=None),
            dict(review=None),
            dict(review=self.review | dict(verdict="HOLD")),
            dict(enrollment=self.grant | dict(revoked=True, request=binding["request"], grant=binding["grant"])),
            dict(output=self.output | dict(grant=self.task)),
            dict(delivery=self.delivery | dict(state="pending")),
        ]:
            with self.subTest(changes=changes):
                self.assertEqual(call(**changes)[0], "hold")
        delivered = self.delivery | dict(state="delivered", occurrences=1,
                                         message_id="readback", digest=self.digest)
        self.assertEqual(call(delivery=delivered), ("already delivered", self.key))
