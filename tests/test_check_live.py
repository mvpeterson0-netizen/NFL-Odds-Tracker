import unittest

from pipeline import check_live


def site(overrides=None):
    def get(url, enc):
        name = url.split("test/", 1)[1]
        if overrides and (name, enc) in overrides:
            return overrides[(name, enc)]
        return b"{}" if name.endswith(".json") else b"x"
    return get


class CheckLive(unittest.TestCase):
    def test_all_good(self):
        self.assertEqual(check_live.check("test/", site()), [])

    def test_empty_and_cut_off(self):
        bad = check_live.check("test/", site({("index.html", "identity"): b"", ("data/core.json", "gzip"): b'{"a":'}))
        self.assertEqual(bad, ["index.html [identity]: empty", "data/core.json [gzip]: not valid JSON"])


if __name__ == "__main__":
    unittest.main()
