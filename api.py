"""Ponte fina entre o JavaScript (js_api) e o backend_client."""

from __future__ import annotations

import desktop
from backend_client import Backend, Result


class Api:
    def __init__(self, backend: Backend, test_mode: bool = False):
        self._backend = backend
        self._test_mode = test_mode
        self._maximized = False
        self._fullscreen = False
        self._window = None
        self._tray = None
        self.minimized = False
        self.quitting = False

    def attach(self, window, tray) -> None:
        self._window, self._tray = window, tray

    def _to_tray(self) -> bool:
        return bool(self._tray) and not self.quitting and desktop.load_settings()["close_to_tray"]

    def on_closing(self):
        """Alt+F4 e afins: com a bandeja ativa, esconde em vez de fechar."""
        if self._to_tray():
            self._window.hide()
            return False
        return True

    def show(self) -> None:
        if self._window:
            self._window.show()
            if self.minimized:
                self._window.restore()

    def win_minimize(self) -> Result:
        if self._window:
            self._window.minimize()
        return {"ok": True}

    def win_toggle_maximize(self) -> Result:
        if self._window:
            self._window.restore() if self._maximized else self._window.maximize()
            self._maximized = not self._maximized
        return {"ok": True, "maximized": self._maximized}

    def win_toggle_fullscreen(self) -> Result:
        if self._window:
            self._window.toggle_fullscreen()
            self._fullscreen = not self._fullscreen
        return {"ok": True, "fullscreen": self._fullscreen}

    def win_close(self) -> Result:
        if self._window:
            if self._to_tray():
                self._window.hide()
            else:
                self.quitting = True
                if self._tray:
                    self._tray.stop()
                self._window.destroy()
        return {"ok": True}

    def _guard(self, fn, *args) -> Result:
        try:
            return fn(*args)
        except Exception as exc:  # qualquer falha de comunicação vira estado de erro na UI
            return {"ok": False, "error": "service_unavailable", "message": str(exc)}

    def app_info(self) -> Result:
        return {"ok": True, "test_mode": self._test_mode, "tray": bool(self._tray)}

    def get_settings(self) -> Result:
        return {"ok": True, "settings": {**desktop.load_settings(), "autostart": desktop.autostart_enabled()},
                "autostart_available": desktop.autostart_available()}

    def save_settings(self, raw) -> Result:
        settings = desktop.clean_settings(raw)
        if settings is None:
            return {"ok": False, "error": "invalid"}
        try:
            desktop.save_settings(settings)
            if "autostart" in raw:
                desktop.set_autostart(bool(raw["autostart"]))
        except OSError as exc:
            return {"ok": False, "error": "invalid", "message": str(exc)}
        return self.get_settings()

    def get_state(self) -> Result:
        return self._guard(self._backend.get_state)

    def get_config(self) -> Result:
        return self._guard(self._backend.get_config)

    def get_history(self) -> Result:
        return self._guard(self._backend.get_history)

    def save_profiles(self, profiles, app_rules) -> Result:
        return self._guard(self._backend.save_profiles, list(profiles), dict(app_rules))

    def save_schedules(self, schedules) -> Result:
        return self._guard(self._backend.save_schedules, list(schedules))

    def save_events(self, events) -> Result:
        return self._guard(self._backend.save_events, list(events))

    def get_habits(self) -> Result:
        return self._guard(self._backend.get_habits)

    def save_habits(self, habits) -> Result:
        return self._guard(self._backend.save_habits, list(habits))

    def mark_habit(self, habit_id, day, done) -> Result:
        return self._guard(self._backend.mark_habit, habit_id, day, done)

    def complete_task(self, item_id) -> Result:
        return self._guard(self._backend.complete_task, item_id)

    def undo_task(self, item_id) -> Result:
        return self._guard(self._backend.undo_task, item_id)

    def save_checklist(self, categories, items) -> Result:
        return self._guard(self._backend.save_checklist, list(categories), list(items))

    def update_session_checklist(self, items) -> Result:
        return self._guard(self._backend.update_session_checklist, list(items))

    def start_block(self, duration_seconds, profile) -> Result:
        return self._guard(self._backend.start_block, duration_seconds, profile)

    def pick_executable(self) -> Result:
        return self._guard(self._backend.pick_executable)

    def ack_completed(self) -> Result:
        return self._guard(self._backend.ack_completed)
