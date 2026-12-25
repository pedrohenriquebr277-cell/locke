// Tela "Nova sessão", aberta pelo Início: preparar (perfil, duração, agora ou marcar horário, checklist),
// sessão em andamento (cronômetro + checklist) e sessão concluída.
(function () {
  "use strict";

  const { $, V } = App;
  const RING_C = 2 * Math.PI * 140;
  const PRESETS = [
    { label: "25 min", s: 25 * 60 },
    { label: "50 min", s: 50 * 60 },
    { label: "1 h", s: 3600 },
    { label: "2 h", s: 2 * 3600 },
    { label: "4 h", s: 4 * 3600 },
  ];

  let selectedSeconds = null;
  let profileId = null;
  let when = "now";

  function profile() {
    return App.config.profiles.find((p) => p.id === profileId);
  }

  function render() {
    const st = App.state;
    $("session-prepare").hidden = st.active || st.completed;
    $("session-active").hidden = !st.active;
    $("session-done").hidden = st.active || !st.completed;
    if (st.active) renderActive();
    else if (st.completed) renderDone();
    else renderPrepare();
  }

  // ---------- preparar ----------
  function renderPrepare() {
    const profiles = App.config.profiles;
    if (!profile()) profileId = profiles[0].id;
    $("profile-pick").replaceChildren(...profiles.map((p) => {
      const b = App.el("button", "profile-card");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(p.id === profileId));
      b.append(App.el("strong", "", p.name), App.el("span", "profile-meta", V.profileSummary(p)),
        App.el("span", "profile-items", p.sites.concat(p.apps).join(", ") || "Adicione sites e apps em Bloqueios."));
      b.addEventListener("click", () => {
        profileId = p.id;
        $("profile-pick").querySelectorAll(".profile-card").forEach((c) => c.setAttribute("aria-checked", String(c === b)));
        updateStart();
      });
      return b;
    }));
    renderPresets();
    renderChecklist();
    updateStart();
    tick();
  }

  function renderChecklist() {
    const cl = App.config.checklist;
    Checklist($("checklist-view"), { mode: "view", items: cl.items, categories: cl.categories });
  }

  function renderPresets() {
    const items = App.testMode ? [{ label: "1 min (teste)", s: 60 }].concat(PRESETS) : PRESETS;
    $("presets").replaceChildren(...items.map((p) => {
      const b = App.el("button", "preset", p.label);
      b.type = "button";
      b.dataset.seconds = p.s;
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(selectedSeconds === p.s));
      b.addEventListener("click", () => {
        $("dur-h").value = "";
        $("dur-m").value = "";
        setDuration(p.s);
      });
      return b;
    }));
  }

  function setDuration(seconds) {
    selectedSeconds = seconds;
    document.querySelectorAll("#presets .preset").forEach((b) => {
      b.setAttribute("aria-checked", String(Number(b.dataset.seconds) === seconds));
    });
    const check = V.checkDuration(seconds);
    App.setHint("dur-hint", check.ok || seconds == null ? "" : check.error, !check.ok);
    updateStart();
  }

  function onCustomDuration() {
    const h = $("dur-h").value, m = $("dur-m").value;
    if (h === "" && m === "") return setDuration(null);
    setDuration(V.customSeconds(h, m));
  }

  function setWhen(value) {
    when = value;
    document.querySelectorAll("#when [data-when]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.when === value)));
    $("when-fields").hidden = value !== "later";
    $("when-date").min = V.isoDate(new Date());
    $("start").textContent = value === "later" ? "Marcar sessão" : "Iniciar bloqueio";
    updateStart();
  }

  function updateStart() {
    const p = profile();
    const hasItems = !!p && p.sites.length + p.apps.length > 0;
    const durOk = selectedSeconds != null && V.checkDuration(selectedSeconds).ok;
    $("start").disabled = !(hasItems && durOk);
    App.setHint("start-hint", !hasItems ? "Esse perfil está vazio. Adicione sites ou apps em Bloqueios." : !durOk && selectedSeconds == null ? "Escolha uma duração." : "");
  }

  async function onStart() {
    const p = profile();
    if (when === "later") return markLater(p);
    const ok = await UI.confirmStart([
      ["Perfil", p.name],
      ["Duração", V.formatDuration(selectedSeconds)],
      ["Término previsto", "às " + V.formatTimeOfDay(App.now() + selectedSeconds * 1000)],
    ]);
    if (!ok) return;
    $("start").disabled = true;
    const res = await Backend.startBlock(selectedSeconds, p.id);
    if (res.ok || res.error === "block_active") return App.refresh();
    if (res.error === "not_admin" || res.error === "service_unavailable") return App.showError(res.error);
    App.setHint("start-hint", res.message || "Não foi possível iniciar agora. Revise as escolhas e tente de novo.", true);
    updateStart();
  }

  async function markLater(p) {
    const date = $("when-date").value, start = $("when-time").value;
    if (!date || !start) return App.setHint("start-hint", "Escolha a data e o horário de início.", true);
    const begin = new Date(date + "T" + start);
    if (begin <= new Date()) return App.setHint("start-hint", "A sessão marcada precisa começar no futuro.", true);
    if (selectedSeconds % 60) return App.setHint("start-hint", "Use uma duração em minutos inteiros.", true);
    const item = { date, start, end: V.hhmm(new Date(begin.getTime() + selectedSeconds * 1000)), profile: p.id };
    const ok = await UI.confirmStart([["Perfil", p.name], ["Quando", V.formatSchedule(item)]], {
      title: "Marcar sessão?",
      warning: "Quando o horário começar, não é possível cancelar. O Aviso prévio chega antes.",
      go: "Marcar",
    });
    if (!ok) return;
    if (!App.handleSave(await Backend.saveSchedules(App.config.schedules.concat(item)), "start-hint")) return;
    await App.loadConfig();
    $("when-date").value = "";
    $("when-time").value = "";
    setWhen("now");
    App.setHint("start-hint", "Sessão marcada para " + V.formatSchedule(item) + ". Ela aparece na Agenda.");
  }

  // ---------- sessão em andamento ----------
  function renderActive() {
    const st = App.state;
    UI.renderChips($("blocked-sites"), st.blocked_sites || []);
    UI.renderChips($("blocked-apps"), st.blocked_apps || []);
    $("blocked-sites-wrap").hidden = !(st.blocked_sites || []).length;
    $("blocked-apps-wrap").hidden = !(st.blocked_apps || []).length;
    $("ends-at").textContent = (st.profile ? st.profile + " · " : "") + "termina às " + V.formatTimeOfDay(st.ends_at * 1000);
    Checklist($("checklist-session"), {
      mode: "session",
      items: st.checklist || [],
      categories: App.config.checklist.categories,
      onChange: async (items) => {
        if (!App.handleSave(await Backend.updateSessionChecklist(items), "checklist-session-hint")) return false;
        App.setHint("checklist-session-hint", "");
        return true;
      },
    });
    tick();
  }

  function renderCountdown() {
    const s = App.state;
    const remaining = s.ends_at - App.now() / 1000;
    const progress = Math.min(1, Math.max(0, 1 - remaining / (s.total_seconds || 1)));
    $("countdown").textContent = V.formatClock(remaining);
    const ring = $("ring-progress");
    ring.style.strokeDasharray = RING_C;
    ring.style.strokeDashoffset = RING_C * (1 - progress);
  }

  // ---------- concluída ----------
  function renderDone() {
    const st = App.state;
    const rows = [["Duração", V.formatDuration(st.total_seconds || 0)]];
    if (typeof st.tasks_done === "number") rows.push(["Tarefas concluídas", String(st.tasks_done)]);
    if (typeof st.apps_terminated === "number") rows.push(["Apps encerrados", String(st.apps_terminated)]);
    $("done-summary").replaceChildren(...rows.map(([k, v]) => {
      const d = App.el("div");
      d.append(App.el("dt", "", k), App.el("dd", "", v));
      return d;
    }));
  }

  async function onNewSession() {
    const res = await Backend.ackCompleted();
    if (!res.ok) return App.showError(res.error);
    selectedSeconds = App.testMode ? 60 : null;
    App.refresh();
  }

  // ---------- a cada segundo ----------
  function tick() {
    const st = App.state;
    if (!st || (App.area !== "session" && App.area !== "home")) return;
    if (st.active) {
      renderCountdown();
      const wait = $("wait-note");
      wait.hidden = !st.waiting;
      if (st.waiting) wait.textContent = "Esperar fechar: " + st.wait_apps.join(", ") + " continua aberto até você fechar. Depois disso, não abre mais.";
      return;
    }
    const notice = $(App.area === "home" ? "home-notice" : "notice");   // próximo bloqueio
    const nxt = st.next_start;
    if (!nxt || st.completed) { notice.hidden = true; return; }
    const left = nxt.starts_at - App.now() / 1000;
    const lead = (App.settings.lead_minutes || 10) * 60;
    notice.hidden = false;
    notice.classList.toggle("notice-warn", left <= lead);
    notice.textContent = left <= lead
      ? "Aviso prévio: o bloqueio “" + nxt.profile + "” começa em " + V.formatClock(left).slice(3) + ". Salve o que estiver fazendo."
      : "Próxima sessão: " + V.dayLabel(nxt.starts_at * 1000, App.now()) + " às " + V.formatTimeOfDay(nxt.starts_at * 1000) + " · " + nxt.profile;
  }

  function init() {
    if (App.testMode) selectedSeconds = 60;
    $("dur-h").addEventListener("input", onCustomDuration);
    $("dur-m").addEventListener("input", onCustomDuration);
    $("start").addEventListener("click", onStart);
    $("new-session").addEventListener("click", onNewSession);
    document.querySelectorAll("#when [data-when]").forEach((b) => b.addEventListener("click", () => setWhen(b.dataset.when)));
  }

  App.areas.session = { init, render, tick };
})();
