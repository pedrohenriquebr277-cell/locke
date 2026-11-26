"""Regras de sessão: configuração, início, término. Sem efeitos no sistema.

O fim do bloqueio é sempre um horário absoluto (`ends_at`) guardado no estado.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from datetime import date, datetime, timedelta
from typing import Callable

log = logging.getLogger("locke")

MAX_SECONDS = 8 * 3600
MAX_RECENT = 20
MAX_SCHEDULES = 20
MIN_GAP_MINUTES = 15   # sem folga, horários emendados bloqueariam para sempre (e sem poder editar)

_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_DOMAIN = re.compile(rf"^(?:{_LABEL}\.)+(?:[a-z]{{2,}}|xn--[a-z0-9-]+)$")
_EXE = re.compile(r'^[^\\/:*?"<>|\x00-\x1f]{1,124}\.exe$')
_DATE = re.compile(r"20\d\d-\d\d-\d\d")
_TIME = re.compile(r"(?:[01]\d|2[0-3]):[0-5]\d")

# Nunca encerrar processos que derrubariam o Windows ou o próprio Locke.
PROTECTED_EXES = frozenset({
    "explorer.exe", "svchost.exe", "csrss.exe", "winlogon.exe", "lsass.exe",
    "services.exe", "wininit.exe", "smss.exe", "dwm.exe", "taskmgr.exe",
    "locke.exe", "lockeservice.exe",
})


def clean_domain(value: str) -> str | None:
    s = str(value).strip().lower()
    return s if len(s) <= 253 and _DOMAIN.match(s) else None


def clean_exe(value: str) -> str | None:
    s = str(value).strip().lower()
    return s if _EXE.match(s) and s not in PROTECTED_EXES else None


def _minutes(hhmm: str) -> int:
    return int(hhmm[:2]) * 60 + int(hhmm[3:])


def _length(s: dict) -> int:
    """Duração em minutos; fim menor que o início cruza a meia-noite."""
    return (_minutes(s["end"]) - _minutes(s["start"])) % 1440


def clean_schedule(item) -> dict | None:
    """Rotina: {days: [0=segunda..6=domingo], start, end}. Sessão marcada: {date: "AAAA-MM-DD", start, end}."""
    if not isinstance(item, dict):
        return None
    start, end = item.get("start"), item.get("end")
    if not all(isinstance(t, str) and _TIME.fullmatch(t) for t in (start, end)):
        return None
    if "date" in item:
        day = item["date"]
        if not isinstance(day, str) or not _DATE.fullmatch(day):
            return None
        try:
            date.fromisoformat(day)
        except ValueError:
            return None
        out = {"date": day, "start": start, "end": end}
    else:
        days = item.get("days")
        if not isinstance(days, list) or not days or not all(type(d) is int and 0 <= d <= 6 for d in days):
            return None
        out = {"days": sorted(set(days)), "start": start, "end": end}
    return out if 0 < _length(out) <= MAX_SECONDS // 60 else None


def _key(s: dict) -> tuple:
    return (s.get("date"), tuple(s.get("days", ())), s["start"], s["end"])


def _window(s: dict, day: date) -> tuple[float, float]:
    """Início e fim (epoch) do horário que começa em `day`."""
    start = datetime.combine(day, datetime.strptime(s["start"], "%H:%M").time())
    return start.timestamp(), (start + timedelta(minutes=_length(s))).timestamp()


def _too_close(a: tuple[int, int], b: tuple[int, int]) -> bool:
    """a, b: (início, duração) em minutos."""
    return b[0] - sum(a) < MIN_GAP_MINUTES and a[0] - sum(b) < MIN_GAP_MINUTES


def _has_gaps(schedules: list[dict]) -> bool:
    routines = [s for s in schedules if "days" in s]
    week = sorted((day * 1440 + _minutes(s["start"]), _length(s)) for s in routines for day in s["days"])
    nexts = week[1:] + [(week[0][0] + 7 * 1440, 0)] if week else []
    if any(nxt[0] - sum(cur) < MIN_GAP_MINUTES for cur, nxt in zip(week, nexts)):
        return False
    marked: list[tuple[int, int]] = []
    for s in (s for s in schedules if "date" in s):
        day = date.fromisoformat(s["date"]).toordinal()
        span = (day * 1440 + _minutes(s["start"]), _length(s))
        near = [(d * 1440 + _minutes(r["start"]), _length(r)) for r in routines
                for d in (day - 1, day, day + 1) if date.fromordinal(d).weekday() in r["days"]]
        if any(_too_close(span, other) for other in marked + near):
            return False
        marked.append(span)
    return True


def _expired(s: dict, now: float) -> bool:
    return "date" in s and _window(s, date.fromisoformat(s["date"]))[1] <= now


def _due(schedules: list[dict], now: float) -> float | None:
    """Fim (epoch) do horário agendado em andamento, se houver."""
    today = datetime.fromtimestamp(now).date()
    for s in schedules:
        for day in (today - timedelta(days=1), today):   # ontem: horários que cruzam a meia-noite
            runs = s["date"] == day.isoformat() if "date" in s else day.weekday() in s["days"]
            if not runs:
                continue
            begin, end = _window(s, day)
            # um horário criado já em andamento só vale da próxima vez
            if s["created"] <= begin <= now < end:
                return end
    return None


def _dedupe(items: list[str]) -> list[str]:
    seen, out = set(), []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def _remember(recent: list[str], used: list[str]) -> list[str]:
    used_set = set(used)
    return (list(used) + [r for r in recent if r not in used_set])[:MAX_RECENT]


class Controller:
    def __init__(self, store, *, clock: Callable[[], float] = time.time,
                 precheck: Callable[[], dict | None] | None = None,
                 on_change: Callable[[], None] | None = None):
        self._store = store
        self._clock = clock
        self._precheck = precheck      # devolve um erro (dict) se o sistema não permite bloquear
        self.on_change = on_change     # chamado após iniciar um bloqueio
        self._lock = threading.RLock()

    # --- uso interno do serviço ---------------------------------------
    def _settle(self, data: dict) -> dict:
        block = data["block"]
        if block and self._clock() >= block["ends_at"]:
            data["completed"] = {
                "total_seconds": block["total_seconds"],
                "apps_terminated": len(set(block.get("terminated_apps", []))),
            }
            data["block"] = None
            self._store.save(data)
            log.info("sessão concluída")
        if not data["block"] and (data["sites"] or data["apps"]):
            now = self._clock()
            end = _due(data["schedules"], now)
            if end:
                self._begin(data, end, max(1, int(end - now)))
                log.info("sessão agendada iniciada")
        return data

    def _begin(self, data: dict, ends_at: float, seconds: int) -> None:
        data["block"] = {
            "ends_at": ends_at,
            "total_seconds": seconds,
            "sites": list(data["sites"]),
            "apps": list(data["apps"]),
            "terminated_apps": [],
        }
        data["completed"] = None
        data["recent_sites"] = _remember(data["recent_sites"], data["sites"])
        data["recent_apps"] = _remember(data["recent_apps"], data["apps"])
        self._store.save(data)

    def active_block(self) -> dict | None:
        with self._lock:
            return self._settle(self._store.load())["block"]

    def record_terminated(self, names) -> None:
        with self._lock:
            data = self._store.load()
            block = data["block"]
            if not block:
                return
            known = set(block.get("terminated_apps", []))
            if set(names) - known:
                block["terminated_apps"] = sorted(known | set(names))
                self._store.save(data)

    # --- contrato exposto à interface ---------------------------------
    def get_state(self) -> dict:
        with self._lock:
            data = self._settle(self._store.load())
            block, done = data["block"], data["completed"]
            return {
                "ok": True,
                "active": block is not None,
                "ends_at": block["ends_at"] if block else None,
                "server_now": self._clock(),
                "total_seconds": block["total_seconds"] if block else (done or {}).get("total_seconds", 0),
                "blocked_sites": block["sites"] if block else [],
                "blocked_apps": block["apps"] if block else [],
                "completed": done is not None and block is None,
                "apps_terminated": (done or {}).get("apps_terminated"),
            }

    def get_config(self) -> dict:
        with self._lock:
            data = self._store.load()
            return {"ok": True, "sites": data["sites"], "apps": data["apps"],
                    "recent_sites": data["recent_sites"], "recent_apps": data["recent_apps"],
                    "schedules": [{k: v for k, v in s.items() if k != "created"}
                                  for s in data["schedules"] if not _expired(s, self._clock())]}

    def save_schedules(self, schedules: list) -> dict:
        with self._lock:
            data = self._settle(self._store.load())
            if data["block"]:
                return {"ok": False, "error": "block_active"}
            if not isinstance(schedules, list) or len(schedules) > MAX_SCHEDULES:
                return {"ok": False, "error": "invalid", "message": "Há horários demais."}
            good = [clean_schedule(s) for s in schedules]
            if None in good:
                return {"ok": False, "error": "invalid", "message": "Cada horário precisa de dia e durar no máximo 8 horas."}
            now = self._clock()
            created = {_key(s): s["created"] for s in data["schedules"]}
            for s in good:
                if _key(s) not in created and "date" in s and _window(s, date.fromisoformat(s["date"]))[0] <= now:
                    return {"ok": False, "error": "invalid", "message": "A sessão marcada precisa começar no futuro."}
            good = [s for s in good if not _expired(s, now)]
            if not _has_gaps(good):
                return {"ok": False, "error": "invalid",
                        "message": f"Deixe ao menos {MIN_GAP_MINUTES} minutos livres entre os horários."}
            for s in good:
                s["created"] = created.get(_key(s), now)
            data["schedules"] = good
            self._store.save(data)
            return {"ok": True}

    def save_config(self, sites: list, apps: list) -> dict:
        with self._lock:
            data = self._settle(self._store.load())
            if data["block"]:
                return {"ok": False, "error": "block_active"}
            if not isinstance(sites, list) or not isinstance(apps, list):
                return {"ok": False, "error": "invalid"}
            good_sites = [clean_domain(s) for s in sites]
            good_apps = [clean_exe(a) for a in apps]
            if None in good_sites or None in good_apps:
                return {"ok": False, "error": "invalid", "message": "Algum item da lista não é válido."}
            data["sites"] = _dedupe(good_sites)
            data["apps"] = _dedupe(good_apps)
            self._store.save(data)
            return {"ok": True}

    def start_block(self, duration_seconds) -> dict:
        with self._lock:
            data = self._settle(self._store.load())
            if data["block"]:
                return {"ok": False, "error": "block_active"}
            if (isinstance(duration_seconds, bool) or not isinstance(duration_seconds, (int, float))
                    or not 0 < duration_seconds <= MAX_SECONDS):
                return {"ok": False, "error": "invalid", "message": "Duração fora do limite."}
            if not data["sites"] and not data["apps"]:
                return {"ok": False, "error": "invalid", "message": "Nada para bloquear."}
            if self._precheck and (err := self._precheck()):
                return err
            seconds = int(duration_seconds)
            self._begin(data, self._clock() + seconds, seconds)
        log.info("sessão iniciada: %ds, %d sites, %d apps", seconds, len(data["sites"]), len(data["apps"]))
        if self.on_change:
            self.on_change()
        return {"ok": True}

    def ack_completed(self) -> dict:
        with self._lock:
            data = self._store.load()
            data["completed"] = None
            self._store.save(data)
            return {"ok": True}
