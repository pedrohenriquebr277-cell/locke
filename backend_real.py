"""Cliente do serviço do Windows do Locke (fala com locke_service.py via TCP em loopback)."""

from __future__ import annotations

import json
import socket

from backend_client import Backend, Result, pick_executable_dialog
from locke_core import protocol


class RealBackend(Backend):
    def _call(self, cmd: str, **args) -> Result:
        try:
            with socket.create_connection((protocol.HOST, protocol.port()), timeout=2) as sock:
                sock.settimeout(5)
                sock.sendall((json.dumps({"cmd": cmd, "args": args}) + "\n").encode("utf-8"))
                buf = b""
                while not buf.endswith(b"\n"):
                    chunk = sock.recv(65536)
                    if not chunk:
                        break
                    buf += chunk
            result = json.loads(buf)
            return result if isinstance(result, dict) else {"ok": False, "error": "service_unavailable"}
        except (OSError, ValueError):
            return {"ok": False, "error": "service_unavailable"}

    def get_state(self) -> Result:
        return self._call("get_state")

    def get_config(self) -> Result:
        return self._call("get_config")

    def get_history(self) -> Result:
        return self._call("get_history")

    def save_profiles(self, profiles, app_rules) -> Result:
        return self._call("save_profiles", profiles=profiles, app_rules=app_rules)

    def save_schedules(self, schedules) -> Result:
        return self._call("save_schedules", schedules=schedules)

    def save_events(self, events) -> Result:
        return self._call("save_events", events=events)

    def get_habits(self) -> Result:
        return self._call("get_habits")

    def save_habits(self, habits) -> Result:
        return self._call("save_habits", habits=habits)

    def mark_habit(self, habit_id, day, done) -> Result:
        return self._call("mark_habit", habit_id=habit_id, day=day, done=done)

    def complete_task(self, item_id) -> Result:
        return self._call("complete_task", item_id=item_id)

    def undo_task(self, item_id) -> Result:
        return self._call("undo_task", item_id=item_id)

    def save_checklist(self, categories, items) -> Result:
        return self._call("save_checklist", categories=categories, items=items)

    def update_session_checklist(self, items) -> Result:
        return self._call("update_session_checklist", items=items)

    def start_block(self, duration_seconds, profile) -> Result:
        return self._call("start_block", duration_seconds=duration_seconds, profile=profile)

    def pick_executable(self) -> Result:
        return pick_executable_dialog()

    def ack_completed(self) -> Result:
        return self._call("ack_completed")
