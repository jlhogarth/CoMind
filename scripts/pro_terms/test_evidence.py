import unittest
from watch import ARTICLES, compare, excerpts, resolve_selection


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.old = ["Same header", "Pro gives 10 units. Unchanged sentence."]
        self.new = ["Same header", "Pro gives 20 units. Unchanged sentence."]
        self.b = excerpts(self.old, self.new, "B")
        self.a = excerpts(self.new, self.old, "A")
        self.change = dict(change=True, before="B1", after="A1", impact="Pro allowance doubled.")

    def test_verbatim_and_changed_only(self):
        v = resolve_selection(self.change, self.b, self.a)
        self.assertEqual(self.b, {"B1": "Pro gives 10 units."})
        self.assertEqual(self.a, {"A1": "Pro gives 20 units."})
        self.assertEqual(v["before"], self.b["B1"])
        self.assertEqual(v["after"], self.a["A1"])

    def test_no_wrong_side_invention_or_conflicting_output(self):
        for ref in ["B1", "A0", "A2", "A1 ", "Pro gives 30 units.", None, 1, True]:
            with self.subTest(ref=ref), self.assertRaises(ValueError):
                resolve_selection(dict(self.change, after=ref), self.b, self.a)
        for edit in [dict(change=False), dict(extra="quote"), dict(before="A1")]:
            with self.assertRaises(ValueError):
                resolve_selection(dict(self.change, **edit), self.b, self.a)
        with self.assertRaises(ValueError):
            resolve_selection(self.change, self.b, {})

    def test_quote_limit_and_whitespace(self):
        line = "  ".join(str(i) for i in range(51))
        result = excerpts([line], [], "A")
        self.assertEqual([len(q.split()) for q in result.values()], [25, 25, 1])
        self.assertTrue(all(q in line for q in result.values()))

    def test_independent_final_checks(self):
        old = dict.fromkeys(ARTICLES, self.old)
        new = dict(old, codex=self.new)
        ok = resolve_selection(self.change, self.b, self.a)
        for bad in [dict(change=None), dict(ok, after="Pro gives 21 units."),
                    dict(ok, impact=" "), dict(ok, impact="practical effect on Pro users"), dict(ok, before="Same header", after="Same header")]:
            with self.assertRaises(ValueError):
                compare(old, new, lambda: lambda *_: bad)

    def test_review_requires_same_baseline_article_and_both_snapshots(self):
        import json
        from unittest.mock import patch
        from watch import change_id, load_review
        old = dict.fromkeys(ARTICLES, self.old)
        new = dict(old, codex=self.new)
        identity = change_id("codex", self.old, self.new)
        evidence = dict(before=self.b["B1"], after=self.a["A1"], impact="Pro allowance doubled.")
        entry = dict(article="codex", rationale="higher limit", change_id=identity, findings=[evidence])
        data = dict(prior="12:1", source_pairs={"codex": identity}, entries=[entry])
        with patch("watch.Path.read_text", return_value=json.dumps(data)):
            decisions = load_review("12:1", old, new)
            self.assertEqual(load_review("12:2", old, new), {})
            for earlier, later in [(dict(old, codex=["different"]), new),
                                   (old, dict(new, codex=self.new + ["new context"]))]:
                self.assertEqual(load_review("12:1", earlier, later), {})
        self.assertEqual(compare(old, new, decisions=decisions), [("codex", evidence)])
        # An unseen change still needs a conclusive review.
        with self.assertRaises(ValueError):
            compare(old, dict(new, codex=["30 units"]), lambda: lambda *_: {"change": None},
                    decisions=decisions)
        decisions[identity]["findings"][0]["after"] = "An invented quote"
        with self.assertRaises(ValueError):
            compare(old, new, decisions=decisions)

    def test_reviewed_text_cannot_be_unmodified_context_or_too_long(self):
        from watch import verify_finding
        for bad in ["Same header", "word " * 26]:
            with self.assertRaises(ValueError):
                verify_finding("codex", self.old, self.new + [bad],
                               dict(before=self.b["B1"], after=bad, impact="unsupported"))

    def test_numeric_explanation_uses_source_values_only_for_same_condition(self):
        from watch import numeric_impact
        a = "Eligible at least 20.5% of the time."
        b = "Eligible at least 35% of the time."
        self.assertEqual(numeric_impact(a, b),
                         "The condition changed from at least 20.5% to at least 35%.")
        for other in [a, "Eligible at most 35% of the time.", b + " Other 10%.",
                      "Eligible at least 35% of the balance."]:
            self.assertIsNone(numeric_impact(a, other))
