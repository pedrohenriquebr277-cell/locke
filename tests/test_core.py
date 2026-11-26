import json
import socket
import sys
import tempfile
import threading
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from locke_core import protocol  # noqa: E402
from locke_core.controller import Controller  # noqa: E402
from locke_core.enforcer import Enforcer  # noqa: E402
from locke_core.hosts_manager import BEGIN, HostsManager  # noqa: E402
from locke_core.process_blocker import ProcessBlocker  # noqa: E402
from locke_core.server import Server  # noqa: E402
from locke_core.state_store import StateStore  # noqa: E402

ORIGINAL = "# hosts original\r\n127.0.0.1 localhost\r\n"


class FakeProc:
    def __init__(self, pid, name):
        self.pid, self.info, self.killed = pid, {"name": name}, False

    def kill(self):
        self.killed = True


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.hosts_path = self.dir / "hosts"
        self.hosts_path.write_text(ORIGINAL, newline="")
        self.now = [1000.0]
        self.flushes = []
        self.hosts = HostsManager(self.hosts_path, flush=lambda: self.flushes.append(1))
        self.ctrl = Controller(StateStore(self.dir / "state.json"), clock=lambda: self.now[0],
                               precheck=self.hosts.precheck)
        self.procs = [FakeProc(1, "Discord.exe"), FakeProc(2, "notepad.exe")]
        self.enf = Enforcer(self.ctrl, self.hosts, ProcessBlocker(lambda: self.procs))
        self.ctrl.on_change = self.enf.tick

    def tearDown(self):
        self.tmp.cleanup()

    def hosts_text(self):
        return self.hosts_path.read_bytes().decode("utf-8")

    def lists(self, sites, apps, rules=None):
        """Grava o perfil padrão."""
        return self.ctrl.save_profiles([{"id": "padrao", "name": "Padrão", "sites": sites, "apps": apps}], rules or {})


class HostsTest(Base):
    def test_apply_is_idempotent_and_clear_restores_original(self):
        self.assertTrue(self.hosts.apply(["youtube.com"]))
        text = self.hosts_text()
        self.assertIn("0.0.0.0 youtube.com", text)
        self.assertIn("0.0.0.0 www.youtube.com", text)
        self.assertTrue(text.startswith(ORIGINAL.rstrip()))
        self.assertFalse(self.hosts.apply(["youtube.com"]))  # nada muda => sem escrita
        self.assertTrue(self.hosts.clear())
        self.assertEqual(self.hosts_text(), ORIGINAL)
        self.assertFalse(self.hosts.clear())

    def test_apply_replaces_block_and_repairs_tampering(self):
        self.hosts.apply(["a.com"])
        self.hosts.apply(["b.com"])
        self.assertNotIn("a.com", self.hosts_text())
        self.assertEqual(self.hosts_text().count(BEGIN), 1)
        self.hosts_path.write_text(ORIGINAL)  # usuário apaga o bloco
        self.hosts.apply(["b.com"])
        self.assertIn("0.0.0.0 b.com", self.hosts_text())


class EnforcementTest(Base):
    def test_full_session(self):
        self.lists(["youtube.com"], ["discord.exe"])
        self.assertTrue(self.ctrl.start_block(60)["ok"])
        self.assertIn("0.0.0.0 youtube.com", self.hosts_text())  # aplicado já no início
        self.assertTrue(self.procs[0].killed)
        self.assertFalse(self.procs[1].killed)
        self.enf.tick()
        self.now[0] += 61
        self.enf.tick()
        self.assertNotIn(BEGIN, self.hosts_text())
        st = self.ctrl.get_state()
        self.assertTrue(st["completed"])
        self.assertEqual(st["apps_terminated"], 1)

    def test_resume_after_restart_and_cleanup_when_idle(self):
        self.lists(["a.com"], [])
        self.ctrl.start_block(60)
        self.hosts_path.write_text(ORIGINAL)  # serviço reiniciado, hosts adulterado
        self.enf.tick()
        self.assertIn("0.0.0.0 a.com", self.hosts_text())

    def test_validation_and_protected_apps(self):
        self.assertEqual(self.lists(["bad domain\n0.0.0.0 x"], [])["error"], "invalid")
        for exe in ("explorer.exe", "vgc.exe", "a.txt"):
            self.assertEqual(self.lists([], [exe])["error"], "invalid", exe)
        self.assertTrue(self.lists(["A.com", "a.com"], ["X.EXE"])["ok"])
        p = self.ctrl.get_config()["profiles"][0]
        self.assertEqual((p["sites"], p["apps"]), (["a.com"], ["x.exe"]))

    def test_no_cancel_and_checklist_locked(self):
        self.lists(["a.com"], [])
        self.ctrl.start_block(60)
        self.assertEqual(self.ctrl.save_checklist([], [])["error"], "block_active")
        self.assertEqual(self.ctrl.start_block(60)["error"], "block_active")

    def test_wait_apps_are_spared_until_closed(self):
        league = FakeProc(3, "LeagueClient.exe")
        self.procs.append(league)
        self.lists([], ["leagueclient.exe", "discord.exe"])
        self.assertEqual(self.ctrl.get_config()["app_rules"]["leagueclient.exe"], "wait")
        self.ctrl.start_block(60)
        self.enf.tick()
        self.assertTrue(self.procs[0].killed)
        self.assertFalse(league.killed)
        self.assertTrue(self.ctrl.get_state()["waiting"])
        self.procs.remove(league)               # partida acabou, cliente fechado
        self.enf.tick()
        self.assertFalse(self.ctrl.get_state()["waiting"])
        reopened = FakeProc(4, "LeagueClient.exe")
        self.procs.append(reopened)
        self.enf.tick()
        self.assertTrue(reopened.killed)

    def test_rule_can_be_changed(self):
        self.lists([], ["leagueclient.exe", "steam.exe"], {"leagueclient.exe": "kill", "steam.exe": "wait"})
        self.assertEqual(self.ctrl.get_config()["app_rules"], {"leagueclient.exe": "kill", "steam.exe": "wait"})


class ProfileTest(Base):
    def test_migrates_old_lists_and_starts_chosen_profile(self):
        (self.dir / "state.json").write_text(json.dumps({"sites": ["a.com"], "apps": ["x.exe"],
                                                         "schedules": [{"days": [0], "start": "08:00", "end": "09:00", "created": 0}]}))
        cfg = self.ctrl.get_config()
        self.assertEqual(cfg["profiles"], [{"id": "padrao", "name": "Padrão", "sites": ["a.com"], "apps": ["x.exe"]}])
        self.assertEqual(cfg["schedules"][0]["profile"], "padrao")
        self.assertEqual(self.ctrl.save_profiles([{"id": "estudo", "name": "Estudo", "sites": ["b.com"], "apps": []}], {})["error"],
                         "invalid")   # o padrão ainda está na Agenda
        profiles = cfg["profiles"] + [{"id": "estudo", "name": "Estudo", "sites": ["b.com"], "apps": []}]
        self.assertTrue(self.ctrl.save_profiles(profiles, {})["ok"])
        self.assertTrue(self.ctrl.start_block(60, "estudo")["ok"])
        st = self.ctrl.get_state()
        self.assertEqual((st["profile"], st["blocked_sites"]), ("Estudo", ["b.com"]))
        self.assertEqual(self.ctrl.save_profiles([], {})["error"], "invalid")


class ChecklistTest(Base):
    def test_done_items_go_to_history_and_leave_the_list(self):
        self.lists(["a.com"], [])
        cats = [{"id": "c1", "name": "Faculdade"}]
        items = [{"id": "i1", "text": "Ler capítulo 3", "category": "c1"}, {"id": "i2", "text": "Lavar louça", "category": None}]
        self.assertTrue(self.ctrl.save_checklist(cats, items)["ok"])
        self.assertEqual(self.ctrl.save_checklist(cats, [dict(items[0], category="x")])["error"], "invalid")
        self.ctrl.start_block(60)
        draft = self.ctrl.get_state()["checklist"]
        draft[0]["done"] = True
        draft.append({"id": "i3", "text": "Novo na sessão", "category": "c1", "done": False})
        self.assertTrue(self.ctrl.update_session_checklist(draft)["ok"])
        self.assertEqual(len(self.ctrl.get_config()["checklist"]["items"]), 2)   # só muda no fim
        self.now[0] += 61
        st = self.ctrl.get_state()
        self.assertEqual(st["tasks_done"], 1)
        self.assertEqual([i["id"] for i in self.ctrl.get_config()["checklist"]["items"]], ["i2", "i3"])
        entry = self.ctrl.get_history()["history"][-1]
        self.assertEqual(entry["tasks"], [{"text": "Ler capítulo 3", "category": "Faculdade"}])
        self.assertEqual((entry["seconds"], entry["profile"], entry["scheduled"]), (60, "Padrão", False))
        self.assertEqual(self.ctrl.update_session_checklist([])["error"], "invalid")   # sem sessão


class ScheduleTest(Base):
    def at(self, day, hour, minute=0):   # 2026-11-23 é uma segunda
        self.now[0] = datetime(2026, 11, 23 + day, hour, minute).timestamp()

    def save(self, *items):
        return self.ctrl.save_schedules([{"days": d, "start": s, "end": e, "profile": "padrao"} for d, s, e in items])

    def marked(self, d, s, e):
        return {"date": d, "start": s, "end": e, "profile": "padrao"}

    def test_starts_on_time_across_midnight_and_does_not_repeat(self):
        self.lists(["a.com"], [])
        self.at(0, 12)
        self.assertTrue(self.save(([0], "23:00", "01:00"))["ok"])
        self.assertIsNone(self.ctrl.active_block())
        self.assertEqual(self.ctrl.get_state()["next_start"]["starts_at"], datetime(2026, 11, 23, 23).timestamp())
        self.at(1, 0, 30)                       # PC ligado no meio: vale o restante
        block = self.ctrl.active_block()
        self.assertEqual((block["total_seconds"], block["scheduled"]), (30 * 60, True))
        self.at(1, 1)
        self.assertIsNone(self.ctrl.active_block())
        self.assertEqual(self.ctrl.get_history()["history"][-1]["scheduled"], True)

    def test_created_during_window_waits_for_next_week(self):
        self.lists(["a.com"], [])
        self.at(0, 9)
        self.assertTrue(self.save(([0], "08:00", "12:00"))["ok"])
        self.assertIsNone(self.ctrl.active_block())
        self.at(7, 8)
        self.assertIsNotNone(self.ctrl.active_block())

    def test_marked_session_runs_once(self):
        self.lists(["a.com"], [])
        self.at(0, 7)
        item = self.marked("2026-11-23", "08:00", "09:00")
        self.assertTrue(self.ctrl.save_schedules([item])["ok"])
        self.at(0, 8)
        self.assertIsNotNone(self.ctrl.active_block())
        self.at(7, 8)                            # mesma hora na semana seguinte
        self.assertIsNone(self.ctrl.active_block())
        self.assertEqual(self.ctrl.get_config()["schedules"], [])
        self.ctrl.save_schedules([item])         # reenviada depois de passar: descartada
        self.assertEqual(StateStore(self.dir / "state.json").load()["schedules"], [])
        self.assertEqual(self.ctrl.save_schedules([item])["error"], "invalid")   # nova no passado

    def test_marked_validation(self):
        self.at(0, 7)
        routine = {"days": [0], "start": "08:00", "end": "12:00", "profile": "padrao"}
        self.assertTrue(self.ctrl.save_schedules([routine, self.marked("2026-11-24", "08:00", "12:00")])["ok"])
        for bad in [[routine, self.marked("2026-11-30", "11:00", "13:00")],
                    [self.marked("2026-11-24", "20:00", "00:00"), self.marked("2026-11-25", "00:00", "02:00")],
                    [self.marked("2026-02-30", "08:00", "09:00")], [self.marked("20261124", "08:00", "09:00")],
                    [dict(routine, profile="nao-existe")]]:
            self.assertEqual(self.ctrl.save_schedules(bad)["error"], "invalid", bad)

    def test_validation(self):
        self.assertTrue(self.save(([0], "08:00", "12:00"), ([0], "12:15", "13:00"))["ok"])
        for bad in [(([], "08:00", "09:00"),), (([7], "08:00", "09:00"),), (([0], "8:00", "09:00"),),
                    (([0], "08:00", "08:00"),), (([0], "08:00", "17:00"),),
                    (([0], "08:00", "10:00"), ([0], "09:00", "11:00")),
                    (([6], "20:00", "00:00"), ([0], "00:00", "02:00"))]:
            self.assertEqual(self.save(*bad)["error"], "invalid", bad)


class FakeGuard:
    def __init__(self, ok=True):
        self.calls, self.ok = [], ok

    def set_locked(self, locked):
        self.calls.append(locked)
        return self.ok


class GuardTest(Base):
    def test_locks_during_session_and_unlocks_after(self):
        guard = FakeGuard()
        enf = Enforcer(self.ctrl, self.hosts, ProcessBlocker(lambda: []), guard)
        self.ctrl.on_change = enf.tick
        enf.tick()
        self.lists(["a.com"], [])
        self.ctrl.start_block(60)
        enf.tick()                      # sem mudança de estado: não chama de novo
        self.now[0] += 61
        enf.tick()
        self.assertEqual(guard.calls, [False, True, False])

    def test_retries_when_guard_fails(self):
        guard = FakeGuard(ok=False)
        enf = Enforcer(self.ctrl, self.hosts, ProcessBlocker(lambda: []), guard)
        enf.tick()
        enf.tick()
        self.assertEqual(guard.calls, [False, False])


class ServerTest(Base):
    def test_roundtrip_and_unknown_command(self):
        server = Server(self.ctrl, port=0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        port = server.server_address[1]

        def call(cmd, **args):
            with socket.create_connection((protocol.HOST, port), timeout=2) as s:
                s.sendall((json.dumps({"cmd": cmd, "args": args}) + "\n").encode())
                return json.loads(s.makefile().readline())

        try:
            profile = {"id": "padrao", "name": "Padrão", "sites": ["a.com"], "apps": []}
            self.assertTrue(call("save_profiles", profiles=[profile], app_rules={})["ok"])
            self.assertTrue(call("start_block", duration_seconds=30, profile="padrao")["ok"])
            self.assertTrue(call("get_state")["active"])
            self.assertEqual(call("cancel_block")["error"], "invalid")
            self.assertEqual(call("_settle")["error"], "invalid")
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
