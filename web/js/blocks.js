// Área "Bloqueios": perfis de bloqueio (nome, sites, apps) e a regra de cada app.
(function () {
  "use strict";

  const { $, V } = App;
  const SUGGEST_SITES = ["youtube.com", "instagram.com", "x.com", "facebook.com", "tiktok.com", "reddit.com", "netflix.com", "twitch.tv", "web.whatsapp.com", "9gag.com"];
  const SUGGEST_APPS = ["discord.exe", "steam.exe", "spotify.exe", "whatsapp.exe", "telegram.exe", "epicgameslauncher.exe", "leagueclient.exe"];
  const WAIT_BY_DEFAULT = ["riotclient", "leagueclient", "league of legends", "valorant"];   // igual ao serviço

  let selectedId = null;

  const profiles = () => App.config.profiles;
  const selected = () => profiles().find((p) => p.id === selectedId);
  const ruleOf = (exe) => App.config.app_rules[exe] || (WAIT_BY_DEFAULT.some((p) => exe.startsWith(p)) ? "wait" : "kill");

  // Grava todos os perfis (com `change` aplicado ao selecionado) e redesenha.
  async function persist(change, rules, hintId) {
    const next = profiles().map((p) => (p.id === selectedId && change ? Object.assign({}, p, change) : p));
    const res = await Backend.saveProfiles(next, rules || App.config.app_rules);
    if (!App.handleSave(res, hintId || "profile-hint")) return false;
    await App.loadConfig();
    render();
    return true;
  }

  function render() {
    if (!selected()) selectedId = profiles()[0].id;
    const p = selected();
    const tabs = profiles().map((x) => {
      const b = App.el("button", "tab", x.name);
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(x.id === selectedId));
      b.addEventListener("click", () => { selectedId = x.id; App.setHint("profile-hint", ""); render(); });
      return b;
    });
    const add = App.el("button", "tab tab-add", "+ Novo perfil");
    add.type = "button";
    add.addEventListener("click", newProfile);
    $("profile-tabs").replaceChildren(...tabs, add);

    if (document.activeElement !== $("profile-name")) $("profile-name").value = p.name;
    $("profile-delete").disabled = profiles().length < 2;
    UI.renderChips($("site-list"), p.sites, (item) => persist({ sites: p.sites.filter((x) => x !== item) }));
    renderApps(p);
    renderSuggest("site", p.sites, App.config.recent_sites, SUGGEST_SITES, "sites");
    renderSuggest("app", p.apps, App.config.recent_apps, SUGGEST_APPS, "apps");
  }

  function renderApps(p) {
    $("app-list").replaceChildren(...p.apps.map((exe) => {
      const li = App.el("li", "app-row");
      li.appendChild(App.el("span", "app-name", exe));
      const seg = App.el("div", "segmented segmented-sm");
      seg.setAttribute("role", "radiogroup");
      seg.setAttribute("aria-label", "Regra para " + exe);
      [["kill", "Encerrar na hora"], ["wait", "Esperar fechar"]].forEach(([rule, label]) => {
        const b = App.el("button", "", label);
        b.type = "button";
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(ruleOf(exe) === rule));
        b.addEventListener("click", () => persist(null, Object.assign({}, App.config.app_rules, { [exe]: rule }), "app-hint"));
        seg.appendChild(b);
      });
      const remove = App.el("button", "chip-remove");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remover " + exe);
      remove.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
      remove.addEventListener("click", () => persist({ apps: p.apps.filter((x) => x !== exe) }));
      li.append(seg, remove);
      return li;
    }));
  }

  // Mostra "Recentes" e "Sugestões" que ainda não estão no perfil.
  function renderSuggest(prefix, current, recent, suggested, kind) {
    const taken = (x) => V.hasItem(current, x);
    const recents = recent.filter((x) => !taken(x));
    const sugg = suggested.filter((x) => !taken(x) && !V.hasItem(recent, x)).slice(0, 6);
    [["recent", recents], ["suggest", sugg]].forEach(([suffix, items]) => {
      const box = $(prefix + "-" + suffix);
      box.querySelector(".suggest-items").replaceChildren(...items.map((item) => {
        const b = App.el("button", "suggest-btn", item);
        b.type = "button";
        b.setAttribute("aria-label", "Adicionar " + item);
        b.addEventListener("click", () => addItem(kind, item));
        return b;
      }));
      box.hidden = items.length === 0;
    });
  }

  async function addItem(kind, raw) {
    const isSite = kind === "sites";
    const input = $(isSite ? "site-input" : "app-input");
    const hint = isSite ? "site-hint" : "app-hint";
    const list = selected()[kind];
    const res = isSite ? V.normalizeDomain(raw) : V.normalizeExe(raw);
    input.classList.toggle("invalid", !res.ok);
    if (!res.ok) return App.setHint(hint, res.error, true);
    if (V.hasItem(list, res.value)) {
      input.classList.add("invalid");
      return App.setHint(hint, isSite ? "Esse site já está no perfil." : "Esse app já está no perfil.", true);
    }
    if (await persist({ [kind]: list.concat(res.value) }, null, hint)) {
      input.value = "";
      App.setHint(hint, "");
    }
  }

  async function newProfile() {
    const p = { id: V.newId(), name: "Novo perfil", sites: [], apps: [] };
    const res = await Backend.saveProfiles(profiles().concat(p), App.config.app_rules);
    if (!App.handleSave(res, "profile-hint")) return;
    selectedId = p.id;
    await App.loadConfig();
    render();
    $("profile-name").focus();
    $("profile-name").select();
  }

  async function rename() {
    const name = $("profile-name").value.trim();
    if (!name) { $("profile-name").value = selected().name; return; }
    if (name !== selected().name) await persist({ name });
  }

  async function removeProfile() {
    const p = selected();
    const ok = await UI.confirmStart([["Perfil", p.name], ["Itens", V.profileSummary(p)]],
      { title: "Apagar perfil?", warning: "Os sites e apps dele saem do Locke.", go: "Apagar" });
    if (!ok) return;
    const res = await Backend.saveProfiles(profiles().filter((x) => x !== p), App.config.app_rules);
    if (!App.handleSave(res, "profile-hint")) return;
    selectedId = null;
    await App.loadConfig();
    render();
  }

  function init() {
    $("site-form").addEventListener("submit", (e) => { e.preventDefault(); addItem("sites", $("site-input").value); });
    $("app-form").addEventListener("submit", (e) => { e.preventDefault(); addItem("apps", $("app-input").value); });
    $("site-input").addEventListener("input", () => { $("site-input").classList.remove("invalid"); App.setHint("site-hint", ""); });
    $("app-input").addEventListener("input", () => { $("app-input").classList.remove("invalid"); App.setHint("app-hint", ""); });
    $("app-pick").addEventListener("click", async () => {
      const res = await Backend.pickExecutable();
      if (res.ok) addItem("apps", res.name);
      else if (res.error !== "cancelled") App.setHint("app-hint", "Não consegui abrir o seletor de arquivos.", true);
    });
    $("profile-name").addEventListener("change", rename);
    $("profile-name").addEventListener("keydown", (e) => { if (e.key === "Enter") $("profile-name").blur(); });
    $("profile-delete").addEventListener("click", removeProfile);
  }

  App.areas.blocks = { init, render };
})();
