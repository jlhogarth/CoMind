import unittest
from watch import ARTICLES, MARK, compare, cursor, hunks

class WatchTests(unittest.TestCase):
    def test_other_tier(self):
        self.assertEqual(list(hunks(["Plus now grants 40 tasks"], ["Plus now grants 50 tasks"])), [])

    def test_unchanged(self):
        pages = dict.fromkeys(ARTICLES, ["Pro weekly allowance"])
        self.assertEqual(compare(pages, pages, lambda: self.fail("Unexpected inference")), [])

    def test_pro_change(self):
        old = dict.fromkeys(ARTICLES, ["Pro resets weekly"])
        new = dict(old, banked=["Pro resets monthly"])
        def review(*_):
            return dict(change=True, before="resets weekly", after="resets monthly",
                        impact="Pro subscribers wait longer between refreshes.")
        self.assertEqual(compare(old, new, lambda: review)[0][0], "banked")
        with self.assertRaises(ValueError):
            compare(old, new, lambda: lambda *_: dict(change=True, before="daily", after="monthly"))
        with self.assertRaises(ValueError):
            compare(old, new, lambda: lambda *_: dict(change=None))

    def test_cursor(self):
        self.assertEqual(cursor(f"watch\n{MARK}123:1 -->"), "123:1")
        with self.assertRaises(ValueError):
            cursor(MARK + "broken")

if __name__ == "__main__":
    unittest.main()
