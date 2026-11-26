// Área "Ajustes": notificações, inicialização, bandeja e meta semanal (gravados na interface, não no serviço).
(function () {
  "use strict";

  const { $ } = App;

  function render() {
    const s = App.settings;
    App.applyTheme(s.theme);
    document.querySelectorAll("#s-theme [data-theme-choice]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.themeChoice === (s.theme || "system"))));
    $("s-notify").checked = !!s.notify;
    document.querySelectorAll("#s-lead [data-lead]").forEach((b) => b.setAttribute("aria-checked", String(Number(b.dataset.lead) === s.lead_minutes)));
    $("s-autostart").checked = !!s.autostart;
    $("s-autostart").disabled = !s.autostart_available;
    $("s-autostart-note").textContent = s.autostart_available
      ? "Necessário para receber o Aviso prévio."
      : "Disponível só na versão instalada.";
    $("s-hidden").checked = !!s.start_hidden;
    $("s-tray").checked = !!s.close_to_tray;
    $("s-tray").disabled = !App.tray;
    if (document.activeElement !== $("s-goal")) $("s-goal").value = s.weekly_goal_hours;
  }

  async function save(change) {
    const res = await Backend.saveSettings(change);
    if (!res.ok) {
      App.setHint("settings-hint", "Não consegui salvar esse ajuste.", true);
      return render();
    }
    Object.assign(App.settings, res.settings, { autostart_available: res.autostart_available });
    App.setHint("settings-hint", "");
    render();
  }

  function init() {
    document.querySelectorAll("#s-theme [data-theme-choice]").forEach((b) => b.addEventListener("click", () => save({ theme: b.dataset.themeChoice })));
    $("s-notify").addEventListener("change", () => save({ notify: $("s-notify").checked }));
    $("s-autostart").addEventListener("change", () => save({ autostart: $("s-autostart").checked }));
    $("s-hidden").addEventListener("change", () => save({ start_hidden: $("s-hidden").checked }));
    $("s-tray").addEventListener("change", () => save({ close_to_tray: $("s-tray").checked }));
    document.querySelectorAll("#s-lead [data-lead]").forEach((b) => b.addEventListener("click", () => save({ lead_minutes: Number(b.dataset.lead) })));
    $("s-goal").addEventListener("change", () => {
      const goal = Math.round(Number($("s-goal").value));
      if (goal >= 1 && goal <= 80) save({ weekly_goal_hours: goal });
      else { App.setHint("settings-hint", "A meta vai de 1 a 80 horas.", true); render(); }
    });
  }

  App.areas.settings = { init, render };
})();
