"""Isolated synthetic checks. No access to the actual signing key."""
import base64
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from urllib.error import HTTPError
from worker import status_only
from qualify_work import qualify_envelope
from unittest.mock import patch

import proof_signature as p


class AdmissionStatus(unittest.TestCase):
    def test_status_only(self):
        fresh = "11111111-1111-4111-8111-111111111111"
        ready = dict(identity="verified", task=fresh, admitted=True)
        with patch("worker.invoke", return_value=ready):
            self.assertEqual(status_only()["task"], fresh)
            with self.assertRaises(ValueError):
                status_only(task="22222222-2222-4222-8222-222222222222")
        with patch("worker.invoke", return_value=dict(ready, task=p.TASK)):
            with self.assertRaises(ValueError):
                status_only()
        err = HTTPError("https://test.invalid",400,"bad",{},None)
        with patch("worker.invoke", side_effect=[err, dict(identity="verified", task=p.TASK, admitted=False)]) as call:
            self.assertEqual(status_only(legacy_standby=True)["task"], None)
            self.assertEqual(call.call_args_list[-1].kwargs, {"task":p.TASK})
        with patch("worker.invoke", side_effect=[err, dict(identity="verified", task=p.TASK, admitted=True)]):
            with self.assertRaises(ValueError):
                status_only(legacy_standby=True)
        with patch("worker.invoke", side_effect=err):
            with self.assertRaises(HTTPError):
                status_only()

    def test_historical_qualification_cannot_admit_fresh_task(self):
        packet = (p.HERE / "qualification.json").read_bytes()
        sig = bytes.fromhex((p.HERE / "qualification.hex").read_text().strip())
        envelope = dict(message=base64.b64encode(packet).decode(), signature=base64.b64encode(sig).decode())
        with self.assertRaises(ValueError):
            qualify_envelope(envelope, p.TASK)
        with self.assertRaises(ValueError):
            qualify_envelope(envelope, "11111111-1111-4111-8111-111111111111")


class SignedBallot(unittest.TestCase):
    def test_binding(self):
        with tempfile.TemporaryDirectory() as workspace:
            path = Path(workspace)
            key = path / "private"
            pub = path / "public"
            def run(*args):
                return subprocess.run(["openssl", *map(str,args)], check=True, capture_output=True).stdout
            run("genpkey","-algorithm","ed25519","-out",key)
            run("pkey","-in",key,"-pubout","-out",pub)
            source = dict(brief="Test",evidence=[])
            item = dict(source,author="123",body="fixture",digest=p.sha(b"fixture"))
            findings = {k:dict(status="PASS", reason="synthetic") for k in ("authority","action","status","evidence")}
            ctx = dict(task=p.TASK,author=item["author"],reviewer="456",revision="a"*40,
                       digest=item["digest"],source=p.fingerprint(source),qualification=p.sha(b"synthetic"),
                       first=findings,final=findings)
            def sign():
                msg = json.dumps(ctx).encode()
                (path/"msg").write_bytes(msg)
                sig = run("pkeyutl","-sign","-rawin","-inkey",key,"-in",path/"msg")
                item["ballot"] = dict(message=base64.b64encode(msg).decode(),signature=base64.b64encode(sig).decode())
            def check(task=p.TASK, **changes):
                return p.adjudicate(dict(item,**changes),"456","a"*40,p.sha(b"synthetic"),task)[0]
            sign()
            with self.assertRaises(subprocess.CalledProcessError):
                check()
            with patch.object(p,"KEY",pub), patch.object(p,"KEY_HASH",p.sha(pub.read_bytes())):
                self.assertEqual(check(),"ACCEPT")
                for change in [dict(body="modified"),dict(evidence=[1]),dict(brief="other"),dict(author="456")]:
                    with self.assertRaises(ValueError):
                        check(**change)
                for field in ("task","author","reviewer","revision","source","digest","qualification"):
                    old = ctx[field]
                    ctx[field] = old+"0"
                    sign()
                    with self.assertRaises(ValueError):
                        check()
                    ctx[field] = old
                fresh = "11111111-1111-4111-8111-111111111111"
                with self.assertRaises(ValueError):
                    check(fresh)
                ctx["task"] = fresh
                item["task"] = fresh
                sign()
                self.assertEqual(check(fresh),"ACCEPT")
                with self.assertRaises(ValueError):
                    check()
                findings["action"]["status"]="UNCERTAIN"
                sign()
                self.assertEqual(check(fresh),"HOLD")
                item["ballot"]["signature"]=base64.b64encode(bytes(64)).decode()
                with self.assertRaises(subprocess.CalledProcessError):
                    check(fresh)


if __name__ == "__main__":
    unittest.main()
