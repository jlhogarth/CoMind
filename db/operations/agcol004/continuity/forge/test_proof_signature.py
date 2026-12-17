"""Isolated synthetic checks. No access to the actual signing key."""
import base64
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import proof_signature as p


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
            def check(**changes):
                return p.adjudicate(dict(item,**changes),"456","a"*40,p.sha(b"synthetic"))[0]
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
                findings["action"]["status"]="UNCERTAIN"
                sign()
                self.assertEqual(check(),"HOLD")
                item["ballot"]["signature"]=base64.b64encode(bytes(64)).decode()
                with self.assertRaises(subprocess.CalledProcessError):
                    check()


if __name__ == "__main__":
    unittest.main()
