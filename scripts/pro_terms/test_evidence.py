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
                    dict(ok, impact=" "), dict(ok, before="Same header", after="Same header")]:
            with self.assertRaises(ValueError):
                compare(old, new, lambda: lambda *_: bad)
