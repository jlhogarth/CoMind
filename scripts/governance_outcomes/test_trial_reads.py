"""Synthetic job identity and a closed network for the trial journal workers."""
import io
import os
import unittest
from unittest.mock import patch

import hosted_trial as trial


@patch.dict(os.environ, GITHUB_ACTIONS="true", GITHUB_REPOSITORY=trial.REPO,
            GITHUB_REF="refs/pull/647/merge", TRIAL_READ_TOKEN="fixture")
class TrialReadTests(unittest.TestCase):
    @patch("hosted_trial.urllib.request.build_opener")
    def test_fixed_requests_only(self, build):
        for path in ("/pulls/620", "/pulls/628", "/pulls/644",
                     "/actions/runs?event=pull_request&head_sha=" + "a"*40 + "&per_page=100"):
            build.return_value.open.return_value = io.BytesIO(b"{}")
            self.assertEqual(trial.trial_read(path), {})
            req = build.return_value.open.call_args.args[0]
            self.assertEqual(req.get_method(), "GET")
            self.assertEqual(req.full_url, trial.API + path)
            self.assertEqual(req.unredirected_hdrs["Authorization"], "Bearer fixture")
            self.assertNotIn("Authorization", req.headers)
            self.assertIsNone(build.call_args.args[0].redirect_request(
                req, None, 307, "", {}, "https://other.test/"))

    @patch("hosted_trial.urllib.request.build_opener")
    def test_wrong_context_or_target_never_sends_request(self, build):
        for path in ("/pulls/621", "/pulls/620/../../", "//other.test", "/actions/runs?event=push"):
            with self.assertRaises(ValueError):
                trial.trial_read(path)
        for details in ({"GITHUB_REF": "refs/heads/main"}, {"GITHUB_REPOSITORY": "other/repo"},
                        {"TRIAL_READ_TOKEN": ""}):
            with patch.dict(os.environ, **details), self.assertRaises(ValueError):
                trial.trial_read("/pulls/620")
        build.assert_not_called()
