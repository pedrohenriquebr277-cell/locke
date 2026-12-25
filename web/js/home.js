// Área "Início": gerenciar o dia num lugar só — tarefas, agenda de hoje e progresso da semana.
(function () {
  "use strict";

  const { $, V } = App;

  function reload() {
    renderTasks();
    renderWeek();
  }

  function renderTasks() {
    const cl = App.config.checklist;
    Checklist($("home-tasks"), {
      mode: "home",
      items: cl.items,
      categories: cl.categories,
      onDone: (item) => Tasks.complete(item, reload),
      onChange: async (items) => {
        if (!App.handleSave(await Backend.saveChecklist(cl.categories, items), "home-hint")) return false;
        App.setHint("home-hint", "");
        return App.loadConfig();
      },
    });
  }

  async function renderHabits() {
    const area = App.areas.habits;
    await area.load();
    const iso = V.isoDate(new Date());
    const due = App.habits.habits.filter((h) => V.habitOn(h, iso));
    $("home-habits").replaceChildren(...(due.length ? due.map((h) => {
      const done = area.isDone(h, iso);
      const li = App.el("li", "cl-item" + (done ? " done" : ""));
      const label = App.el("label", "cl-check"), box = App.el("input");
      box.type = "checkbox";
      box.checked = done;
      box.dataset.habit = h.id;
      box.addEventListener("change", async () => {
        await area.toggle(h, iso, box.checked, "home-habits-hint");
        await renderHabits();
        const again = $("home-habits").querySelector('[data-habit="' + h.id + '"]');
        if (again) again.focus();
      });
      label.append(box, App.el("span", "cl-text", h.name));
      li.appendChild(label);
      return li;
    }) : [App.el("li", "cl-empty", App.habits.habits.length ? "Nenhum hábito para hoje." : "Crie seus hábitos na aba Hábitos.")]));
  }

  function renderToday() {
    const now = new Date();
    const minute = now.getHours() * 60 + now.getMinutes();
    const segs = V.daySegments(App.config.schedules.concat(App.config.events), now);
    $("home-today").replaceChildren(...(segs.length ? segs.map((s) => {
      const li = App.el("li");
      const b = App.el("button", "today-row " + App.areas.agenda.typeOf(s.item) + (s.to <= minute ? " past" : ""));
      b.type = "button";
      b.append(App.el("span", "today-time", s.item.start + "–" + s.item.end), App.el("span", "today-what", App.areas.agenda.title(s.item)));
      b.addEventListener("click", () => App.areas.agenda.edit(s.item));
      li.appendChild(b);
      return li;
    }) : [App.el("li", "cl-empty", "Nada marcado para hoje.")]));
  }

  async function renderWeek() {
    const res = await Backend.getHistory();
    if (!res.ok) return;
    const stats = V.weekStats(res.history, V.weekDates(0, new Date()), res.tasks);
    const goal = App.settings.weekly_goal_hours || 10;
    $("home-focus").textContent = V.shortDuration(stats.total);
    $("home-meter").style.width = Math.min(100, (stats.total / (goal * 3600)) * 100) + "%";
    $("home-goal").textContent = "de " + goal + " h · " + stats.tasks.length + (stats.tasks.length === 1 ? " tarefa concluída" : " tarefas concluídas");
  }

  function render() {
    App.setHint("home-hint", "");
    delete $("home-tasks").dataset.open;   // urgência e prazo começam fechados
    reload();
    App.setHint("home-habits-hint", "");
    renderHabits();
    renderToday();
    App.areas.session.tick();
  }

  function init() {
    $("home-new").addEventListener("click", () => App.areas.agenda.create());
  }

  App.areas.home = { init, render, reload };
})();
