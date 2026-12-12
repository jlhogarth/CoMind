"""Use synthetic credentials and a closed transport for the hosted client."""
import os
import unittest
from unittest.mock import patch

import httpx

from hosted import probe


class HostedProbeTests(unittest.IsolatedAsyncioTestCase):
    async def test_ephemeral_token_stays_on_fixed_github_reads(self):
        seen = []

        def respond(request):
            if str(request.url) == probe.RESOURCE:
                self.assertNotIn("authorization", request.headers)
                return httpx.Response(200)
            pr = probe.PRS[len(seen)]
            self.assertEqual(str(request.url), f"https://api.github.com/repos/{probe.REPO}/pulls/{pr}")
            self.assertEqual(request.method, "GET")
            self.assertEqual(request.headers["authorization"], "Bearer fixture")
            repo = {"full_name": probe.REPO}
            base = seen[-1] if seen else "0" * 40
            seen.append(str(len(seen) + 1) * 40)
            return httpx.Response(200, json={
                "number": pr, "state": "open",
                "base": {"repo": repo, "sha": base},
                "head": {"repo": repo, "sha": seen[-1]},
            })

        with patch.dict(os.environ, PR_READ_TOKEN="fixture"):
            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
                result = await probe.current_stack(client)
                self.assertEqual(result["shas"], seen)
                self.assertEqual(len(seen), 3)
                await client.post(probe.RESOURCE)

    async def test_no_follow_or_public_fallback(self):
        for status in (302, 403, 429):
            seen = []

            def deny(request):
                seen.append(request.url.host)
                return httpx.Response(status, headers={"location": probe.RESOURCE})

            with patch.dict(os.environ, PR_READ_TOKEN="fixture"):
                async with httpx.AsyncClient(transport=httpx.MockTransport(deny), follow_redirects=True) as client:
                    with self.assertRaises(httpx.HTTPStatusError):
                        await probe.current_stack(client)
            self.assertEqual(seen, ["api.github.com"])

    def test_only_bound_denial_counts(self):
        self.assertFalse(probe.grant_denied(httpx.Response(200)))
        self.assertTrue(probe.grant_denied(httpx.Response(403, json={"error": "No current grant"})))
        for status in (401, 403, 500):
            with self.assertRaises(ValueError):
                probe.grant_denied(httpx.Response(status, json={"error": "Forbidden"}))
