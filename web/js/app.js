// Núcleo da interface: navegação entre áreas, estado do serviço e consulta a cada segundo.
// Cada área (session.js, agenda.js…) se registra em App.areas com init/render/tick.
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const AREAS = ["home", "session", "checklist", "habits", "progress", "agenda", "blocks", "settings"];

  const ERRORS = {
    service_unavailable: {
      title: "Não consegui falar com o serviço do Locke",
      text: "O serviço do Windows que cuida dos bloqueios não respondeu. Verifique se ele está em execução e tente novamente. Se você já iniciou uma sessão, ela continua protegida.",
    },
    not_admin: {
      title: "Preciso de permissão de administrador",
      text: "Para bloquear sites e apps, o Locke precisa rodar como administrador. Feche o app, clique com o botão direito no ícone e escolha “Executar como administrador”.",
    },
  };

  let view = null;
  let polling = false;

  const App = (window.App = {
    $,
    V: window.Validate,
    areas: {},
    area: "home",
    state: null,     // último get_state
    config: null,    // último get_config
    settings: {},    // ajustes da interface (get_settings)
    testMode: false,
    tray: false,
    clockOffsetMs: 0,  // relógio do serviço - relógio local

    now() { return Date.now() + App.clockOffsetMs; },

    // "system" segue o Windows (prefers-color-scheme); "light"/"dark" forçam o tema.
    applyTheme(theme) {
      if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
      else delete document.documentElement.dataset.theme;
    },

    el(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text != null) node.textContent = text;
      return node;
    },

    setHint(id, msg, isError) {
      const el = $(id);
      el.textContent = msg || "";
      el.classList.toggle("error", !!isError);
    },

    showError(code) {
      const e = ERRORS[code] || ERRORS.service_unavailable;
      $("error-title").textContent = e.title;
      $("error-text").textContent = e.text;
      show("error");
    },

    // Trata a resposta de uma gravação; true se gravou.
    handleSave(res, hintId) {
      if (res.ok) return true;
      if (res.error === "not_admin" || res.error === "service_unavailable") App.showError(res.error);
      else if (res.error === "block_active") App.setHint(hintId, "Não dá para mudar isso durante uma sessão.", true);
      else App.setHint(hintId, res.message || "Não consegui salvar. Revise e tente de novo.", true);
      return false;
    },

    async loadConfig() {
      const cfg = await Backend.getConfig();
      if (!cfg.ok) { App.showError(cfg.error); return false; }
      App.config = cfg;
      return true;
    },

    go(area) {
      // Com uma sessão em andamento (ou recém-concluída), o Início é a tela dela.
      if (area === "home" && (App.state.active || App.state.completed)) area = "session";
      const prev = App.areas[App.area];
      if (prev && prev.leave && App.area !== area) prev.leave();
      App.area = area;
      document.querySelectorAll(".nav-btn").forEach((b) => {
        if (b.dataset.area === (area === "session" ? "home" : area)) b.setAttribute("aria-current", "page");
        else b.removeAttribute("aria-current");
      });
      show(area);
      App.areas[area].render();
    },

    // Relê estado e configuração e redesenha a área atual.
    async refresh() {
      const st = await Backend.getState();
      if (!st.ok) return App.showError(st.error);
      setState(st);
      if (await App.loadConfig()) App.go(App.area);
    },
  });

  function show(name) {
    view = name;
    ["loading", "error"].forEach((v) => { $("view-" + v).hidden = v !== name; });
    AREAS.forEach((a) => { $("area-" + a).hidden = a !== name; });
  }

  function setState(st) {
    App.state = st;
    if (typeof st.server_now === "number") App.clockOffsetMs = st.server_now * 1000 - Date.now();
  }

  async function poll() {
    if (polling) return;
    polling = true;
    try {
      const st = await Backend.getState();
      if (!st.ok) {
        if (view !== "error" && view !== "loading") $("conn-banner").hidden = false;
        return;
      }
      $("conn-banner").hidden = true;
      const prev = App.state;
      setState(st);
      if (view === "error") return App.refresh();
      if (!prev || prev.active !== st.active || prev.completed !== st.completed) {
        if (!(await App.loadConfig())) return;
        if (App.area === "session" || App.area === "home") App.go(App.area);
      }
      AREAS.forEach((a) => App.areas[a].tick && App.areas[a].tick());
    } finally {
      polling = false;
    }
  }

  async function toggleFullscreen() {
    const res = await Backend.toggleFullscreen();
    if (res.ok) document.body.classList.toggle("is-fullscreen", !!res.fullscreen);
  }

  function bind() {
    document.querySelectorAll(".nav-btn").forEach((b) => b.addEventListener("click", () => App.go(b.dataset.area)));
    document.addEventListener("click", (e) => {
      const link = e.target.closest("[data-goto]");
      if (link) App.go(link.dataset.goto);
    });
    $("error-retry").addEventListener("click", () => { show("loading"); App.refresh(); });
    $("win-min").addEventListener("click", () => Backend.minimize());
    $("win-max").addEventListener("click", () => Backend.toggleMaximize());
    $("win-close").addEventListener("click", () => Backend.close());

    // Sem atalhos de recarga/devtools: recarregar não deve virar rota de fuga visual.
    document.addEventListener("keydown", (e) => {
      const k = e.key.toLowerCase();
      if (e.key === "F11") { e.preventDefault(); toggleFullscreen(); return; }
      if (e.key === "F5" || e.key === "F12" || (e.ctrlKey && (k === "r" || (e.shiftKey && k === "i")))) e.preventDefault();
    }, true);
    document.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  function mountMascots() {
    const tpl = $("tpl-mascot");
    document.querySelectorAll("[data-mascot]").forEach((el) => el.appendChild(tpl.content.cloneNode(true)));
  }

  async function init() {
    bind();
    mountMascots();
    show("loading");
    const info = await Backend.appInfo();
    App.testMode = !!info.test_mode;
    App.tray = !!info.tray;
    const s = await Backend.getSettings();
    if (s.ok) Object.assign(App.settings, s.settings, { autostart_available: s.autostart_available });
    App.applyTheme(App.settings.theme);
    AREAS.forEach((a) => App.areas[a].init && App.areas[a].init());
    await App.refresh();
    setInterval(poll, 1000);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
