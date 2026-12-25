"""Locke — interface. Uso: python main.py [--teste] [--bandeja]"""

from __future__ import annotations

import argparse
import sys
import threading
from pathlib import Path

import webview

import desktop
from api import Api
from backend_client import get_backend


def resource_path(relative: str) -> str:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
    return str(base / relative)


def main() -> None:
    parser = argparse.ArgumentParser(prog="Locke")
    parser.add_argument("--teste", action="store_true", help="duração padrão de 1 minuto")
    parser.add_argument("--bandeja", action="store_true", help="aberto pelo Windows: respeita o ajuste Começar minimizado")
    args = parser.parse_args()

    if not desktop.claim_instance():   # já aberto (ex.: na bandeja): só traz a janela
        desktop.signal_show()
        return

    backend = get_backend()
    api = Api(backend, test_mode=args.teste)
    window = webview.create_window(
        "Locke",
        resource_path("web/index.html"),
        js_api=api,
        width=760,
        height=860,
        min_size=(480, 640),
        background_color="#F5F4ED" if desktop.is_light(desktop.load_settings()["theme"]) else "#1c1c1a",
        frameless=True,
        easy_drag=False,  # só a barra superior arrasta a janela
        hidden=args.bandeja and desktop.load_settings()["start_hidden"],
    )
    stop = threading.Event()

    def quit_app():
        api.quitting = True
        stop.set()
        window.destroy()

    tray = desktop.make_tray(resource_path("icon.ico"), api.show, quit_app)
    api.attach(window, tray)
    window.events.closing += api.on_closing
    window.events.minimized += lambda: setattr(api, "minimized", True)
    window.events.restored += lambda: setattr(api, "minimized", False)
    desktop.on_show_request(api.show)

    def background():
        if tray:
            tray.start()
            threading.Thread(target=desktop.watch_schedule, args=(backend, tray.notify, stop), daemon=True).start()

    webview.start(background, debug=False, icon=resource_path("icon.ico"))
    stop.set()
    if tray:
        tray.stop()


if __name__ == "__main__":
    main()
