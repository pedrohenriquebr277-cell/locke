// Área "Agenda": calendário semanal com rotinas e sessões marcadas; criar, editar e apagar.
(function () {
  "use strict";

  const { $, V } = App;
  let weekOffset = 0;
  let kind = "marked";
  let editing = null;   // horário em edição (objeto de App.config.schedules)

  function profileName(id) {
    const p = App.config.profiles.find((x) => x.id === id);
    return p ? p.name : "";
  }

  function render() {
    renderPlanner();
    const select = $("sched-profile");
    const keep = select.value;
    select.replaceChildren(...App.config.profiles.map((p) => new Option(p.name, p.id)));
    if (App.config.profiles.some((p) => p.id === keep)) select.value = keep;
  }

  function renderPlanner() {
    const now = new Date();
    const today = V.isoDate(now);
    const week = V.weekDates(weekOffset, now);
    $("week-label").textContent = V.brDate(V.isoDate(week[0])) + " a " + V.brDate(V.isoDate(week[6]));
    $("week-prev").disabled = weekOffset <= 0;
    $("week-today").hidden = weekOffset === 0;
    $("planner").replaceChildren(...week.map((date, i) => {
      const iso = V.isoDate(date);
      const box = App.el("div", "day" + (iso === today ? " today" : "") + (iso < today ? " past" : ""));
      const head = App.el("div", "day-head", V.DAYS[i]);
      head.appendChild(App.el("strong", "", String(date.getDate())));
      box.appendChild(head);
      V.eventsOn(App.config.schedules, date).forEach((item) => {
        const b = App.el("button", "event " + (item.date ? "marked" : "routine") + (item === editing ? " editing" : ""));
        b.type = "button";
        b.append(item.start + "–" + item.end, App.el("small", "", profileName(item.profile)));
        b.setAttribute("aria-label", "Editar " + V.formatSchedule(item) + ", " + profileName(item.profile));
        b.addEventListener("click", () => startEdit(item));
        box.appendChild(b);
      });
      return box;
    }));
  }

  function setKind(value) {
    kind = value;
    document.querySelectorAll("#sched-kind [data-kind]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.kind === value)));
    $("sched-days").hidden = value !== "routine";
    $("sched-date-wrap").hidden = value !== "marked";
    $("sched-date").min = V.isoDate(new Date());
    App.setHint("sched-hint", "");
  }

  function setDays(days) {
    document.querySelectorAll("#sched-days button").forEach((b) => b.setAttribute("aria-pressed", String(days.includes(Number(b.dataset.day)))));
  }

  function startEdit(item) {
    editing = item;
    setKind(item.date ? "marked" : "routine");
    $("sched-profile").value = item.profile;
    setDays(item.days || []);
    $("sched-date").value = item.date || "";
    $("sched-start").value = item.start;
    $("sched-end").value = item.end;
    $("sched-title").textContent = item.date ? "Editar sessão marcada" : "Editar rotina";
    $("sched-submit").textContent = "Salvar";
    $("sched-delete").hidden = $("sched-cancel").hidden = false;
    renderPlanner();
    $("sched-start").focus();
  }

  function resetForm() {
    editing = null;
    $("sched-form").reset();
    setDays([]);
    $("sched-title").textContent = "Novo horário";
    $("sched-submit").textContent = "Agendar";
    $("sched-delete").hidden = $("sched-cancel").hidden = true;
    renderPlanner();
  }

  async function save(next) {
    if (!App.handleSave(await Backend.saveSchedules(next), "sched-hint")) return false;
    await App.loadConfig();   // o serviço descarta sessões marcadas que já passaram
    App.setHint("sched-hint", "");
    return true;
  }

  async function onSubmit(e) {
    e.preventDefault();
    const marked = kind === "marked";
    const item = { start: $("sched-start").value, end: $("sched-end").value, profile: $("sched-profile").value };
    if (marked) item.date = $("sched-date").value;
    else item.days = [...document.querySelectorAll('#sched-days [aria-pressed="true"]')].map((b) => Number(b.dataset.day));
    if (!(marked ? item.date : item.days.length) || !item.start || !item.end) {
      return App.setHint("sched-hint", marked ? "Escolha a data, o início e o fim." : "Escolha os dias, o início e o fim.", true);
    }
    if (marked && new Date(item.date + "T" + item.start) <= new Date() && !(editing && editing.date === item.date && editing.start === item.start)) {
      return App.setHint("sched-hint", "A sessão marcada precisa começar no futuro.", true);
    }
    const ok = await UI.confirmStart([[marked ? "Sessão marcada" : "Rotina", V.formatSchedule(item)], ["Perfil", profileName(item.profile)]], {
      title: editing ? "Salvar alterações?" : marked ? "Marcar sessão?" : "Criar rotina?",
      warning: "Quando o horário começar, não é possível cancelar. O Aviso prévio chega antes." + (marked ? "" : " Se ele já estiver em andamento, vale a partir da próxima vez."),
      go: editing ? "Salvar" : "Agendar",
    });
    if (!ok) return;
    const list = App.config.schedules;
    if (!(await save(editing ? list.map((s) => (s === editing ? item : s)) : list.concat(item)))) return;
    if (marked) {   // mostra a semana da sessão
      const monday = V.weekDates(0, new Date())[0];
      weekOffset = Math.max(0, Math.floor(Math.round((new Date(item.date + "T00:00") - monday) / 86400000) / 7));
    }
    resetForm();
  }

  async function onDelete() {
    const item = editing;
    const ok = await UI.confirmStart([["Horário", V.formatSchedule(item)], ["Perfil", profileName(item.profile)]], item.date
      ? { title: "Apagar sessão marcada?", warning: "Ela não vai mais começar.", go: "Apagar" }
      : { title: "Apagar rotina?", warning: "Ela sai de todos os dias e de todas as semanas.", go: "Apagar" });
    if (ok && (await save(App.config.schedules.filter((s) => s !== item)))) resetForm();
  }

  function init() {
    V.DAYS.forEach((name, day) => {
      const b = App.el("button", "preset", name);
      b.type = "button";
      b.dataset.day = day;
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true")));
      $("sched-days").appendChild(b);
    });
    setKind(kind);
    $("sched-form").addEventListener("submit", onSubmit);
    $("sched-delete").addEventListener("click", onDelete);
    $("sched-cancel").addEventListener("click", resetForm);
    document.querySelectorAll("#sched-kind [data-kind]").forEach((b) => b.addEventListener("click", () => setKind(b.dataset.kind)));
    $("week-prev").addEventListener("click", () => { weekOffset -= 1; renderPlanner(); });
    $("week-next").addEventListener("click", () => { weekOffset += 1; renderPlanner(); });
    $("week-today").addEventListener("click", () => { weekOffset = 0; renderPlanner(); });
  }

  App.areas.agenda = {
    init,
    render() {
      if (editing && !App.config.schedules.includes(editing)) resetForm();
      render();
    },
  };
})();
