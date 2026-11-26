"""Regras do Locke: perfis de bloqueio, agenda, checklist, sessões e histórico. Sem efeitos no sistema.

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
MAX_SCHEDULES = 40
MAX_PROFILES = 20
MAX_ITEMS = 200
MAX_HISTORY = 2000
MIN_GAP_MINUTES = 15   # sem folga, horários emendados bloqueariam para sempre (e sem poder editar)

_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_DOMAIN = re.compile(rf"^(?:{_LABEL}\.)+(?:[a-z]{{2,}}|xn--[a-z0-9-]+)$")
_EXE = re.compile(r'^[^\\/:*?"<>|\x00-\x1f]{1,124}\.exe$')
_DATE = re.compile(r"20\d\d-\d\d-\d\d")
_TIME = re.compile(r"(?:[01]\d|2[0-3]):[0-5]\d")
_ID = re.compile(r"[A-Za-z0-9_-]{1,40}")

# Nunca encerrar processos que derrubariam o Windows, o próprio Locke ou o anti-cheat da Riot.
PROTECTED_EXES = frozenset({
    "explorer.exe", "svchost.exe", "csrss.exe", "winlogon.exe", "lsass.exe",
    "services.exe", "wininit.exe", "smss.exe", "dwm.exe", "taskmgr.exe",
    "locke.exe", "lockeservice.exe", "vgc.exe", "vgtray.exe",
})

# Fechar estes no meio de uma partida dá punição por abandono: por padrão, esperam fechar.
WAIT_BY_DEFAULT = ("riotclient", "leagueclient", "league of legends", "valorant")


def clean_domain(value: str) -> str | None:
    s = str(value).strip().lower()
    return s if len(s) <= 253 and _DOMAIN.match(s) else None


def clean_exe(value: str) -> str | None:
    s = str(value).strip().lower()
    return s if _EXE.match(s) and s not in PROTECTED_EXES else None


def default_rule(exe: str) -> str:
    """"wait" (Esperar fechar) ou "kill" (encerrar na hora)."""
    return "wait" if exe.startswith(WAIT_BY_DEFAULT) else "kill"


def _text(value, limit: int) -> str | None:
    s = value.strip() if isinstance(value, str) else ""
    return s if 0 < len(s) <= limit else None


def _id(value) -> str | None:
    return value if isinstance(value, str) and _ID.fullmatch(value) else None


def _dedupe(items: list) -> list:
    seen, out = set(), []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def _remember(recent: list[str], used: list[str]) -> list[str]:
    used_set = set(used)
    return (list(used) + [r for r in recent if r not in used_set])[:MAX_RECENT]


def clean_profile(p) -> dict | None:
    """Perfil de bloqueio: {id, name, sites, apps}."""
    if not isinstance(p, dict):
        return None
    pid, name, sites, apps = _id(p.get("id")), _text(p.get("name"), 40), p.get("sites"), p.get("apps")
    if not (pid and name and isinstance(sites, list) and isinstance(apps, list)):
        return None
    sites, apps = [clean_domain(s) for s in sites], [clean_exe(a) for a in apps]
    if None in sites or None in apps:
        return None
    return {"id": pid, "name": name, "sites": _dedupe(sites), "apps": _dedupe(apps)}


def clean_item(item, categories: set, session: bool = False) -> dict | None:
    """Item da checklist: {id, text, category | None}; na sessão, também {done}."""
    if not isinstance(item, dict):
        return None
    iid, text, cat = _id(item.get("id")), _text(item.get("text"), 200), item.get("category")
    if not (iid and text) or (cat is not None and cat not in categories):
        return None
    out = {"id": iid, "text": text, "category": cat}
    if session:
        if not isinstance(item.get("done"), bool):
            return None
        out["done"] = item["done"]
    return out


# --- agenda -------------------------------------------------------------

def _minutes(hhmm: str) -> int:
    return int(hhmm[:2]) * 60 + int(hhmm[3:])


def _length(s: dict) -> int:
    """Duração em minutos; fim menor que o início cruza a meia-noite."""
    return (_minutes(s["end"]) - _minutes(s["start"])) % 1440


def clean_schedule(item) -> dict | None:
    """Rotina: {days: [0=segunda..6=domingo], start, end, profile}.
    Sessão marcada: {date: "AAAA-MM-DD", start, end, profile}."""
    if not isinstance(item, dict):
        return None
    start, end, profile = item.get("start"), item.get("end"), _id(item.get("profile"))
    if not profile or not all(isinstance(t, str) and _TIME.fullmatch(t) for t in (start, end)):
        return None
    if "date" in item:
        day = item["date"]
        if not isinstance(day, str) or not _DATE.fullmatch(day):
            return None
        try:
            date.fromisoformat(day)
        except ValueError:
            return None
        out = {"date": day, "start": start, "end": end, "profile": profile}
    else:
        days = item.get("days")
        if not isinstance(days, list) or not days or not all(type(d) is int and 0 <= d <= 6 for d in days):
            return None
        out = {"days": sorted(set(days)), "start": start, "end": end, "profile": profile}
    return out if 0 < _length(out) <= MAX_SECONDS // 60 else None


def _key(s: dict) -> tuple:
    return (s.get("date"), tuple(s.get("days", ())), s["start"], s["end"], s["profile"])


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


def _windows(schedules: list[dict], now: float):
    """(horário, início, fim) de ontem a amanhã. Um horário só vale nas vezes que começam depois de criado."""
    today = datetime.fromtimestamp(now).date()
    for s in schedules:
        for day in (today - timedelta(days=1), today, today + timedelta(days=1)):
            runs = s["date"] == day.isoformat() if "date" in s else day.weekday() in s["days"]
            if runs:
                begin, end = _window(s, day)
                if s["created"] <= begin:
                    yield s, begin, end


def _due(schedules: list[dict], now: float) -> tuple[dict, float] | None:
    """Horário em andamento e seu fim (epoch), se houver."""
    return next(((s, end) for s, begin, end in _windows(schedules, now) if begin <= now < end), None)


def _next(schedules: list[dict], now: float) -> tuple[dict, float, float] | None:
    """Próximo horário a começar (até amanhã)."""
    return min(((s, b, e) for s, b, e in _windows(schedules, now) if b > now), key=lambda w: w[1], default=None)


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
    @staticmethod
    def _rule(data: dict, exe: str) -> str:
        return data["app_rules"].get(exe) or default_rule(exe)

    @staticmethod
    def _profile(data: dict, pid) -> dict | None:
        return next((p for p in data["profiles"] if p["id"] == pid), None)

    def _settle(self, data: dict) -> dict:
        now = self._clock()
        if data["block"] and now >= data["block"]["ends_at"]:
            self._finish(data)
        if not data["block"] and (hit := _due(data["schedules"], now)):
            schedule, end = hit
            profile = self._profile(data, schedule["profile"])
            if profile and (profile["sites"] or profile["apps"]):
                self._begin(data, profile, end, max(1, int(end - now)), scheduled=True)
                log.info("sessão agendada iniciada (%s)", profile["name"])
        return data

    def _begin(self, data: dict, profile: dict, ends_at: float, seconds: int, scheduled: bool) -> None:
        wait = [a for a in profile["apps"] if self._rule(data, a) == "wait"]
        data["block"] = {
            "started_at": self._clock(),
            "ends_at": ends_at,
            "total_seconds": seconds,
            "profile": profile["name"],
            "scheduled": scheduled,
            "sites": list(profile["sites"]),
            "apps": list(profile["apps"]),
            "wait_apps": wait,
            "waiting": bool(wait),
            "terminated_apps": [],
            "checklist": [dict(item, done=False) for item in data["checklist"]["items"]],
        }
        data["completed"] = None
        data["recent_sites"] = _remember(data["recent_sites"], profile["sites"])
        data["recent_apps"] = _remember(data["recent_apps"], profile["apps"])
        self._store.save(data)

    def _finish(self, data: dict) -> None:
        """Fecha a sessão: registra no histórico e aplica a checklist (itens feitos saem da lista)."""
        block = data["block"]
        items = block.get("checklist", [])
        done = [i for i in items if i["done"]]
        names = {c["id"]: c["name"] for c in data["checklist"]["categories"]}
        terminated = len(set(block.get("terminated_apps", [])))
        data["history"] = (data["history"] + [{
            "started_at": block.get("started_at", block["ends_at"] - block["total_seconds"]),
            "seconds": block["total_seconds"],
            "profile": block.get("profile", ""),
            "scheduled": block.get("scheduled", False),
            "apps_terminated": terminated,
            "tasks": [{"text": i["text"], "category": names.get(i["category"])} for i in done],
        }])[-MAX_HISTORY:]
        if "checklist" in block:   # sessões de versões antigas não têm checklist
            data["checklist"]["items"] = [{k: i[k] for k in ("id", "text", "category")} for i in items if not i["done"]]
        data["completed"] = {"total_seconds": block["total_seconds"], "apps_terminated": terminated,
                             "tasks_done": len(done)}
        data["block"] = None
        self._store.save(data)
        log.info("sessão concluída")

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

    def stop_waiting(self) -> None:
        """Os apps em Esperar fechar foram fechados: a partir de agora, também são bloqueados."""
        with self._lock:
            data = self._store.load()
            if data["block"] and data["block"].get("waiting"):
                data["block"]["waiting"] = False
                self._store.save(data)
                log.info("apps em Esperar fechar foram fechados; bloqueio completo")

    # --- contrato exposto à interface ---------------------------------
    def get_state(self) -> dict:
        with self._lock:
            data = self._settle(self._store.load())
            block, done, now = data["block"], data["completed"], self._clock()
            nxt = _next(data["schedules"], now)
            nxt_profile = nxt and self._profile(data, nxt[0]["profile"])
            return {
                "ok": True,
                "active": block is not None,
                "ends_at": block["ends_at"] if block else None,
                "server_now": now,
                "total_seconds": block["total_seconds"] if block else (done or {}).get("total_seconds", 0),
                "profile": block.get("profile") if block else None,
                "blocked_sites": block["sites"] if block else [],
                "blocked_apps": block["apps"] if block else [],
                "waiting": bool(block and block.get("waiting")),
                "wait_apps": block.get("wait_apps", []) if block else [],
                "checklist": block.get("checklist", []) if block else [],
                "completed": done is not None and block is None,
                "apps_terminated": (done or {}).get("apps_terminated"),
                "tasks_done": (done or {}).get("tasks_done"),
                "next_start": {"starts_at": nxt[1], "ends_at": nxt[2],
                               "profile": nxt_profile["name"] if nxt_profile else ""} if nxt else None,
            }

    def get_config(self) -> dict:
        with self._lock:
            data, now = self._store.load(), self._clock()
            return {
                "ok": True,
                "profiles": data["profiles"],
                "app_rules": {a: self._rule(data, a) for p in data["profiles"] for a in p["apps"]},
                "recent_sites": data["recent_sites"],
                "recent_apps": data["recent_apps"],
                "schedules": [{k: v for k, v in s.items() if k != "created"}
                              for s in data["schedules"] if not _expired(s, now)],
                "checklist": data["checklist"],
            }

    def get_history(self) -> dict:
        with self._lock:
            return {"ok": True, "history": self._settle(self._store.load())["history"]}

    def save_profiles(self, profiles: list, app_rules: dict) -> dict:
        """Pode mudar durante uma sessão: o bloqueio ativo guarda a própria cópia das listas."""
        with self._lock:
            data = self._settle(self._store.load())
            if not isinstance(profiles, list) or not 0 < len(profiles) <= MAX_PROFILES or not isinstance(app_rules, dict):
                return {"ok": False, "error": "invalid", "message": "Mantenha de 1 a 20 perfis."}
            good = [clean_profile(p) for p in profiles]
            if None in good:
                return {"ok": False, "error": "invalid", "message": "Algum item da lista não é válido."}
            ids = [p["id"] for p in good]
            if len(set(ids)) != len(ids):
                return {"ok": False, "error": "invalid"}
            if {s["profile"] for s in data["schedules"]} - set(ids):
                return {"ok": False, "error": "invalid",
                        "message": "Esse perfil está na Agenda. Apague ou troque os horários dele antes."}
            rules = {}
            for exe, rule in app_rules.items():
                if (name := clean_exe(exe)) and rule in ("wait", "kill") and rule != default_rule(name):
                    rules[name] = rule
            data["profiles"], data["app_rules"] = good, rules
            self._store.save(data)
            return {"ok": True}

    def save_schedules(self, schedules: list) -> dict:
        with self._lock:
            data = self._settle(self._store.load())
            if not isinstance(schedules, list) or len(schedules) > MAX_SCHEDULES:
                return {"ok": False, "error": "invalid", "message": "Há horários demais."}
            good = [clean_schedule(s) for s in schedules]
            if None in good:
                return {"ok": False, "error": "invalid", "message": "Cada horário precisa de dia e durar no máximo 8 horas."}
            if any(not self._profile(data, s["profile"]) for s in good):
                return {"ok": False, "error": "invalid", "message": "Escolha um perfil de bloqueio que exista."}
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

    def save_checklist(self, categories: list, items: list) -> dict:
        """Lista principal. Durante a sessão fica travada: ela só muda quando a sessão acaba."""
        with self._lock:
            data = self._settle(self._store.load())
            if data["block"]:
                return {"ok": False, "error": "block_active"}
            if not isinstance(categories, list) or not isinstance(items, list) or len(items) > MAX_ITEMS or len(categories) > 30:
                return {"ok": False, "error": "invalid", "message": "Há itens demais."}
            cats = [{"id": _id(c.get("id")), "name": _text(c.get("name"), 30)} if isinstance(c, dict) else {}
                    for c in categories]
            if not all(c.get("id") and c.get("name") for c in cats):
                return {"ok": False, "error": "invalid", "message": "Dê um nome para cada categoria."}
            good = [clean_item(i, {c["id"] for c in cats}) for i in items]
            if None in good:
                return {"ok": False, "error": "invalid", "message": "Algum item da checklist não é válido."}
            data["checklist"] = {"categories": cats, "items": good}
            self._store.save(data)
            return {"ok": True}

    def update_session_checklist(self, items: list) -> dict:
        """Rascunho da sessão (marcações e itens novos). Vai para a lista principal no fim da sessão."""
        with self._lock:
            data = self._settle(self._store.load())
            if not data["block"]:
                return {"ok": False, "error": "invalid", "message": "Nenhuma sessão em andamento."}
            if not isinstance(items, list) or len(items) > MAX_ITEMS:
                return {"ok": False, "error": "invalid", "message": "Há itens demais."}
            cats = {c["id"] for c in data["checklist"]["categories"]}
            good = [clean_item(i, cats, session=True) for i in items]
            if None in good:
                return {"ok": False, "error": "invalid", "message": "Algum item da checklist não é válido."}
            data["block"]["checklist"] = good
            self._store.save(data)
            return {"ok": True}

    def start_block(self, duration_seconds, profile=None) -> dict:
        with self._lock:
            data = self._settle(self._store.load())
            if data["block"]:
                return {"ok": False, "error": "block_active"}
            if (isinstance(duration_seconds, bool) or not isinstance(duration_seconds, (int, float))
                    or not 0 < duration_seconds <= MAX_SECONDS):
                return {"ok": False, "error": "invalid", "message": "Duração fora do limite."}
            chosen = self._profile(data, profile) if profile is not None else data["profiles"][0]
            if not chosen:
                return {"ok": False, "error": "invalid", "message": "Perfil de bloqueio não encontrado."}
            if not chosen["sites"] and not chosen["apps"]:
                return {"ok": False, "error": "invalid", "message": "Esse perfil não tem nada para bloquear."}
            if self._precheck and (err := self._precheck()):
                return err
            seconds = int(duration_seconds)
            self._begin(data, chosen, self._clock() + seconds, seconds, scheduled=False)
        log.info("sessão iniciada: %ds, perfil %s", seconds, chosen["name"])
        if self.on_change:
            self.on_change()
        return {"ok": True}

    def ack_completed(self) -> dict:
        with self._lock:
            data = self._store.load()
            data["completed"] = None
            self._store.save(data)
            return {"ok": True}
