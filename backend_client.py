"""Contrato entre a interface do Locke e o backend.

A interface só conhece esta camada. Para trocar o mock pelo backend real,
implemente `Backend` (ex.: um cliente do serviço do Windows) e altere
`get_backend()` — é o único ponto de troca.

Todas as funções retornam dicts simples. Em caso de falha:
    {"ok": False, "error": "<código>", "message": "<texto opcional>"}
Códigos de erro conhecidos: "service_unavailable", "not_admin",
"block_active", "invalid", "cancelled".
"""

from __future__ import annotations

from typing import Any

Result = dict[str, Any]


class Backend:
    def get_state(self) -> Result:
        """{ok, active, ends_at (epoch s), server_now (epoch s), total_seconds, profile,
        blocked_sites, blocked_apps, waiting, wait_apps, checklist (rascunho da sessão),
        completed, apps_terminated | None, tasks_done | None,
        next_start: {starts_at, ends_at, profile} | None (próximo horário agendado, até amanhã)}.

        `completed` fica True após o fim de um bloqueio, até ack_completed()."""
        raise NotImplementedError

    def get_config(self) -> Result:
        """{ok, profiles: [{id, name, sites, apps}], app_rules: {exe: "kill" | "wait"},
        recent_sites, recent_apps, schedules, events, checklist: {categories, items}}"""
        raise NotImplementedError

    def get_history(self) -> Result:
        """{ok, history: [{started_at, seconds, profile, scheduled, apps_terminated, tasks}],
        tasks: [{at, text, category}] (concluídas fora de sessão)}"""
        raise NotImplementedError

    def save_profiles(self, profiles: list[dict], app_rules: dict) -> Result:
        """Perfis de bloqueio e a regra de cada app ("kill" = encerrar na hora, "wait" = Esperar fechar)."""
        raise NotImplementedError

    def save_schedules(self, schedules: list[dict]) -> Result:
        """Rotinas [{days, start, end, profile}] e sessões marcadas [{date, start, end, profile}]."""
        raise NotImplementedError

    def save_events(self, events: list[dict]) -> Result:
        """Compromissos e sono: [{kind: "appointment" | "sleep", title, days | date, start, end}]. Não bloqueiam nada."""
        raise NotImplementedError

    def get_habits(self) -> Result:
        """{ok, habits: [{id, name, plan: [{from: "AAAA-MM-DD", days}]}], log: {id: ["AAAA-MM-DD"]}}.

        `plan` guarda os dias da semana que valem a partir de cada data; days vazio = hábito apagado."""
        raise NotImplementedError

    def save_habits(self, habits: list[dict]) -> Result:
        """Hábitos atuais [{id, name, days}], na ordem da grade. Os que faltarem são apagados (o histórico fica)."""
        raise NotImplementedError

    def mark_habit(self, habit_id: str, day: str, done: bool) -> Result:
        """Marca ou desmarca o hábito em `day` (hoje ou antes)."""
        raise NotImplementedError

    def complete_task(self, item_id: str) -> Result:
        """Conclui um item da checklist fora de sessão. Recusa (block_active) durante uma sessão."""
        raise NotImplementedError

    def undo_task(self, item_id: str) -> Result:
        """Devolve à checklist um item concluído com complete_task."""
        raise NotImplementedError

    def save_checklist(self, categories: list[dict], items: list[dict]) -> Result:
        """Lista principal da checklist. Recusa (block_active) durante uma sessão."""
        raise NotImplementedError

    def update_session_checklist(self, items: list[dict]) -> Result:
        """Rascunho da checklist da sessão [{id, text, category, done, urgency?, due?}]."""
        raise NotImplementedError

    def start_block(self, duration_seconds: int, profile: str) -> Result:
        """Inicia o bloqueio com o perfil escolhido. O backend decide se aceita."""
        raise NotImplementedError

    def pick_executable(self) -> Result:
        """Abre o seletor de arquivos do Windows. {ok, name} ou error="cancelled"."""
        raise NotImplementedError

    def ack_completed(self) -> Result:
        """Marca a sessão concluída como vista ("Nova sessão")."""
        raise NotImplementedError


def pick_executable_dialog() -> Result:
    """Seletor de .exe do Windows (roda na interface, não no serviço)."""
    import os

    import webview

    if not webview.windows:
        return {"ok": False, "error": "service_unavailable"}
    picked = webview.windows[0].create_file_dialog(
        webview.OPEN_DIALOG,
        file_types=("Aplicativos (*.exe)", "Todos os arquivos (*.*)"),
    )
    if not picked:
        return {"ok": False, "error": "cancelled"}
    return {"ok": True, "name": os.path.basename(picked[0])}


def get_backend() -> Backend:
    """ÚNICO ponto de troca entre o mock e o backend real.

    Por padrão usa o serviço real. Para desenvolver a interface sem o serviço:
    defina LOCKE_BACKEND=mock."""
    import os

    if os.environ.get("LOCKE_BACKEND", "real").lower() == "mock":
        from backend_mock import MockBackend

        return MockBackend()
    from backend_real import RealBackend

    return RealBackend()
