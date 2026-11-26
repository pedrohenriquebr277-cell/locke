"""Integração com a área de trabalho (só na interface; o serviço não tem tela):
ajustes, início com o Windows, bandeja, notificações e instância única."""

from __future__ import annotations

import json
import logging
import math
import os
import sys
import threading
import time
from pathlib import Path

log = logging.getLogger("locke.ui")

DEFAULTS = {"notify": True, "lead_minutes": 10, "close_to_tray": True, "start_hidden": True, "weekly_goal_hours": 10,
            "theme": "system"}
LEAD_CHOICES = (5, 10, 15)
THEMES = ("system", "light", "dark")
_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
_RUN_NAME = "Locke"


# --- ajustes ------------------------------------------------------------

def _settings_path() -> Path:
    return Path(os.environ.get("APPDATA") or Path.home()) / "Locke" / "settings.json"


def load_settings() -> dict:
    try:
        data = json.loads(_settings_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    return {**DEFAULTS, **{k: v for k, v in data.items() if k in DEFAULTS}}


def clean_settings(raw) -> dict | None:
    """Mescla `raw` nos ajustes atuais; None se algum valor for inválido."""
    if not isinstance(raw, dict):
        return None
    out = load_settings()
    for key in ("notify", "close_to_tray", "start_hidden"):
        if key in raw:
            if not isinstance(raw[key], bool):
                return None
            out[key] = raw[key]
    if "lead_minutes" in raw:
        if raw["lead_minutes"] not in LEAD_CHOICES:
            return None
        out["lead_minutes"] = raw["lead_minutes"]
    if "theme" in raw:
        if raw["theme"] not in THEMES:
            return None
        out["theme"] = raw["theme"]
    if "weekly_goal_hours" in raw:
        goal = raw["weekly_goal_hours"]
        if type(goal) is not int or not 1 <= goal <= 80:
            return None
        out["weekly_goal_hours"] = goal
    return out


def is_light(theme: str) -> bool:
    """Tema efetivo; "system" lê o modo de apps do Windows."""
    if theme in ("light", "dark"):
        return theme == "light"
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize") as key:
            return winreg.QueryValueEx(key, "AppsUseLightTheme")[0] == 1
    except OSError:
        return False


def save_settings(settings: dict) -> None:
    path = _settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(settings, indent=2), encoding="utf-8")


# --- início com o Windows (HKCU\...\Run, sem precisar de administrador) ---

def autostart_available() -> bool:
    return bool(getattr(sys, "frozen", False))   # em desenvolvimento registraria o python.exe


def autostart_enabled() -> bool:
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY) as key:
            winreg.QueryValueEx(key, _RUN_NAME)
        return True
    except OSError:
        return False


def set_autostart(enabled: bool, hidden: bool) -> None:
    import winreg

    if not autostart_available():
        return
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
        if enabled:
            winreg.SetValueEx(key, _RUN_NAME, 0, winreg.REG_SZ, f'"{sys.executable}"' + (" --bandeja" if hidden else ""))
        else:
            try:
                winreg.DeleteValue(key, _RUN_NAME)
            except FileNotFoundError:
                pass


# --- notificações -------------------------------------------------------

def check_notifications(state: dict, settings: dict, memo: dict) -> list[tuple[str, str]]:
    """Notificações devidas para este estado. `memo` guarda o que já foi avisado."""
    out: list[tuple[str, str]] = []
    if not state.get("ok"):
        return out
    nxt = state.get("next_start")
    if settings["notify"] and nxt and not state["active"]:
        left = nxt["starts_at"] - state["server_now"]
        if 0 < left <= settings["lead_minutes"] * 60 and nxt["starts_at"] not in memo.setdefault("warned", set()):
            memo["warned"].add(nxt["starts_at"])
            out.append(("Aviso prévio", f"O bloqueio “{nxt['profile']}” começa em {math.ceil(left / 60)} min. "
                                        "Salve o que estiver fazendo."))
    if settings["notify"] and memo.get("active") is False and state["active"]:
        msg = f"Perfil “{state.get('profile') or ''}” até {time.strftime('%H:%M', time.localtime(state['ends_at']))}."
        if state.get("waiting"):
            msg += " Apps em Esperar fechar continuam até você fechá-los."
        out.append(("Bloqueio iniciado", msg))
    memo["active"] = state["active"]
    return out


def watch_schedule(backend, notify, stop: threading.Event, interval: float = 10) -> None:
    memo: dict = {}
    while not stop.wait(interval):
        try:
            for title, message in check_notifications(backend.get_state(), load_settings(), memo):
                notify(title, message)
        except Exception:
            log.exception("Falha ao verificar a agenda")


# --- bandeja ------------------------------------------------------------

class Tray:
    def __init__(self, icon_path: str, on_show, on_quit):
        import pystray
        from PIL import Image

        menu = pystray.Menu(pystray.MenuItem("Abrir o Locke", lambda: on_show(), default=True),
                            pystray.MenuItem("Sair", lambda: on_quit()))
        self._icon = pystray.Icon("Locke", Image.open(icon_path), "Locke", menu)

    def start(self) -> None:
        self._icon.run_detached()

    def notify(self, title: str, message: str) -> None:
        try:
            self._icon.notify(message, title)
        except Exception:
            log.exception("Falha ao notificar")

    def stop(self) -> None:
        try:
            self._icon.stop()
        except Exception:
            pass


def make_tray(icon_path: str, on_show, on_quit) -> Tray | None:
    try:
        return Tray(icon_path, on_show, on_quit)
    except Exception:   # sem pystray (ex.: ambiente de desenvolvimento): o app funciona sem bandeja
        log.exception("Bandeja indisponível")
        return None


# --- instância única ----------------------------------------------------

_MUTEX_NAME = "Local\\LockeInterface"
_SHOW_EVENT = "Local\\LockeMostrarJanela"
_handles: list = []


def claim_instance() -> bool:
    """True se esta é a única interface aberta."""
    import win32api
    import win32event
    import winerror

    _handles.append(win32event.CreateMutex(None, False, _MUTEX_NAME))
    return win32api.GetLastError() != winerror.ERROR_ALREADY_EXISTS


def signal_show() -> None:
    """Pede para a interface já aberta aparecer."""
    import win32event

    try:
        win32event.SetEvent(win32event.OpenEvent(win32event.EVENT_MODIFY_STATE, False, _SHOW_EVENT))
    except Exception:
        pass


def on_show_request(callback) -> None:
    import win32event

    event = win32event.CreateEvent(None, False, False, _SHOW_EVENT)
    _handles.append(event)

    def loop():
        while True:
            win32event.WaitForSingleObject(event, win32event.INFINITE)
            callback()

    threading.Thread(target=loop, daemon=True).start()
