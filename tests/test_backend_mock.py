import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend_mock import MockBackend  # noqa: E402


def profile(sites, apps):
    return [{"id": "padrao", "name": "Padrão", "sites": sites, "apps": apps}]


class MockBackendTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "state.json"
        self.b = MockBackend(self.path)

    def tearDown(self):
        self.tmp.cleanup()

    def test_start_requires_items_and_valid_duration(self):
        self.assertEqual(self.b.start_block(60, "padrao")["error"], "invalid")
        self.b.save_profiles(profile(["a.com"], []), {})
        self.assertEqual(self.b.start_block(0, "padrao")["error"], "invalid")
        self.assertEqual(self.b.start_block(8 * 3600 + 1, "padrao")["error"], "invalid")
        self.assertTrue(self.b.start_block(60, "padrao")["ok"])

    def test_persists_ends_at(self):
        self.b.save_profiles(profile(["a.com"], ["x.exe"]), {})
        self.b.start_block(60, "padrao")
        again = MockBackend(self.path).get_state()  # "reabrir o app"
        self.assertTrue(again["active"])
        self.assertAlmostEqual(again["ends_at"] - again["server_now"], 60, delta=2)
        self.assertEqual(self.b.start_block(60, "padrao")["error"], "block_active")

    def test_recents_remembered_after_start(self):
        self.b.save_profiles(profile(["a.com", "b.com"], ["x.exe"]), {})
        self.b.start_block(1, "padrao")
        time.sleep(1.1)
        self.b.get_state()
        self.b.save_profiles(profile(["c.com"], []), {})
        self.b.start_block(60, "padrao")
        cfg = self.b.get_config()
        self.assertEqual(cfg["recent_sites"], ["c.com", "a.com", "b.com"])
        self.assertEqual(cfg["recent_apps"], ["x.exe"])

    def test_expiry_then_ack(self):
        self.b.save_profiles(profile(["a.com"], []), {})
        self.b.start_block(1, "padrao")
        time.sleep(1.1)
        st = self.b.get_state()
        self.assertFalse(st["active"])
        self.assertTrue(st["completed"])
        self.assertEqual(st["total_seconds"], 1)
        self.assertEqual(len(self.b.get_history()["history"]), 1)
        self.b.ack_completed()
        self.assertFalse(self.b.get_state()["completed"])


if __name__ == "__main__":
    unittest.main()
