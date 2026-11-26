import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import desktop  # noqa: E402

SETTINGS = {**desktop.DEFAULTS, "lead_minutes": 10}


def state(now, starts_at=None, active=False):
    return {"ok": True, "active": active, "server_now": now, "ends_at": now + 3600, "profile": "Estudo",
            "waiting": False, "next_start": {"starts_at": starts_at, "ends_at": starts_at + 3600, "profile": "Estudo"}
            if starts_at else None}


class NotificationTest(unittest.TestCase):
    def test_warns_once_inside_lead_and_on_start(self):
        memo = {}
        self.assertEqual(desktop.check_notifications(state(0, 900), SETTINGS, memo), [])     # 15 min antes
        warn = desktop.check_notifications(state(300, 900), SETTINGS, memo)                    # 10 min antes
        self.assertEqual(warn[0][0], "Aviso prévio")
        self.assertIn("10 min", warn[0][1])
        self.assertEqual(desktop.check_notifications(state(400, 900), SETTINGS, memo), [])     # já avisado
        started = desktop.check_notifications(state(900, active=True), SETTINGS, memo)
        self.assertEqual(started[0][0], "Bloqueio iniciado")

    def test_respects_switch_and_validates_settings(self):
        self.assertEqual(desktop.check_notifications(state(300, 900), {**SETTINGS, "notify": False}, {}), [])
        self.assertIsNone(desktop.clean_settings({"lead_minutes": 7}))
        self.assertIsNone(desktop.clean_settings({"weekly_goal_hours": True}))
        self.assertEqual(desktop.clean_settings({"lead_minutes": 15})["lead_minutes"], 15)
        self.assertIsNone(desktop.clean_settings({"theme": "azul"}))
        self.assertEqual(desktop.clean_settings({"theme": "light"})["theme"], "light")
        self.assertTrue(desktop.is_light("light"))


if __name__ == "__main__":
    unittest.main()
