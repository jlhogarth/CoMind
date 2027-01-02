"""Isolated control-flow tests. No signer, network, or credentials."""
import os
import unittest
from unittest.mock import patch

import proof_host as host


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        self.item = dict(task="fixture", author="author", body="synthetic",
                         digest=host.sha(b"synthetic"), brief="example", evidence=[], ballot={"fixture": True})
        self.findings = {"fixture": "synthetic"}
        self.receipt = dict(self.item, recorded=True, findings=self.findings, verdict="ACCEPT")

    def check_flow(self, steps, verdict="ACCEPT"):
        with patch.dict(os.environ, LIVE_REVIEW="true", GITHUB_RUN_ID="reviewer", GITHUB_SHA="rev"), \
             patch.object(host, "qualify"), patch.object(host, "qualify_envelope", return_value="fixture"), \
             patch.object(host, "status_only", return_value=dict(task="fixture", admitted=True, qualification={})), \
             patch.object(host, "adjudicate", return_value=(verdict,self.findings)) as verify, \
             patch.object(host, "invoke", side_effect=steps) as invoke:
            try:
                host.main()
            finally:
                verify.assert_called_once()
                self.assertEqual([c.args[0] for c in invoke.call_args_list].count("review"),
                                 0 if steps[0].get("recorded") else 1)

    def test_existing_hold_fails_without_resubmission(self):
        receipt = dict(self.receipt, verdict="HOLD")
        with self.assertRaisesRegex(RuntimeError, "Independent hold"):
            self.check_flow([receipt,receipt], "HOLD")

    def test_existing_accept_requires_reread(self):
        self.check_flow([self.receipt,self.receipt])

    def test_lost_response_reconciled(self):
        self.check_flow([self.item,TimeoutError(),self.receipt,self.receipt])

    def test_changed_receipt_rejected(self):
        for change in [dict(verdict="HOLD"),dict(findings={}),dict(ballot={}),dict(task="other"),
                       dict(digest="other"),dict(recorded=False),dict(evidence=["other"])]:
            with self.subTest(change=change), self.assertRaisesRegex(RuntimeError,"unconfirmed"):
                self.check_flow([self.receipt,dict(self.receipt,**change)])

    def test_unsigned_prior_receipt_rejected(self):
        with patch.object(host, "adjudicate", wraps=host.adjudicate) as verify:
            with self.assertRaises(KeyError):
                verify(dict(recorded=True,verdict="ACCEPT"), "reviewer","rev","fixture","fixture")


if __name__ == "__main__":
    unittest.main()
