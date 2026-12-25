// Área "Progresso": tempo focado, sequência, horas por dia, sessões e tarefas de cada semana.
(function () {
  "use strict";

  const { $, V } = App;
  let history = [];
  let tasks = [];   // concluídas fora de sessão
  let offset = 0;   // 0 = esta semana; negativo = semanas anteriores

  async function render() {
    if (await App.areas.habits.load()) drawTop();
    const res = await Backend.getHistory();
    history = res.ok ? res.history : [];
    tasks = res.ok ? res.tasks : [];
    draw();
  }

  // Top 5 fica aqui para a grade de Hábitos nunca mudar de ordem.
  function drawTop() {
    const top = V.topHabits(App.habits.habits, App.habits.log, V.isoDate(new Date()), 5);
    $("p-top").replaceChildren(...(top.length ? top.map((s, i) => {
      const li = App.el("li", "top-row");
      li.append(App.el("span", "top-rank", String(i + 1)), App.el("span", "top-name", s.habit.name),
        App.el("span", "top-count", s.done + " de " + s.past), App.areas.habits.meter(s.done, s.past));
      return li;
    }) : [App.el("li", "cl-empty", "Marque seus hábitos para ver os melhores aqui.")]));
  }

  function draw() {
    const now = new Date();
    const week = V.weekDates(offset, now);
    const stats = V.weekStats(history, week, tasks);
    const goal = App.settings.weekly_goal_hours || 10;
    const pct = Math.round((stats.total / (goal * 3600)) * 100);

    $("p-label").textContent = V.brDate(V.isoDate(week[0])) + " a " + V.brDate(V.isoDate(week[6]));
    $("p-next").disabled = offset >= 0;
    $("p-today").hidden = offset === 0;
    $("p-total").textContent = stats.total ? V.shortDuration(stats.total) : "0 min";
    $("p-meter").style.width = Math.min(100, pct) + "%";
    $("p-goal").textContent = pct + "% da meta de " + goal + " h";
    const days = V.streak(history, now);
    $("p-streak").textContent = days + (days === 1 ? " dia" : " dias");
    $("p-tasks").textContent = String(stats.tasks.length);

    // Barras: uma série (horas por dia), escala com piso de 1 h para dias curtos não parecerem enormes.
    const max = Math.max(3600, ...stats.perDay);
    const today = V.isoDate(now);
    $("p-bars").replaceChildren(...stats.perDay.map((s, i) => {
      const col = App.el("div", "bar-col" + (V.isoDate(week[i]) === today ? " today" : ""));
      const label = V.DAYS[i] + ", " + V.brDate(V.isoDate(week[i])) + ": " + (s ? V.shortDuration(s) : "sem sessões");
      col.title = label;
      col.setAttribute("aria-label", label);
      col.setAttribute("role", "img");
      const track = App.el("div", "bar-track");
      const bar = App.el("div", "bar");
      bar.style.height = (s / max) * 100 + "%";
      track.appendChild(bar);
      col.append(App.el("span", "bar-value", s ? V.shortDuration(s) : ""), track, App.el("span", "bar-day", V.DAYS[i]));
      return col;
    }));

    $("p-sessions").replaceChildren(...(stats.sessions.length ? stats.sessions.map((h) => {
      const li = App.el("li", "history-row");
      const d = new Date(h.started_at * 1000);
      li.append(
        App.el("span", "history-when", V.DAYS[(d.getDay() + 6) % 7] + " " + V.brDate(V.isoDate(d)) + " · " + V.hhmm(d)),
        App.el("span", "history-what", V.shortDuration(h.seconds) + (h.profile ? " · " + h.profile : "") + (h.scheduled ? " · agendada" : "")),
      );
      return li;
    }) : [App.el("li", "cl-empty", "Nenhuma sessão nesta semana.")]));

    const groups = new Map();
    stats.tasks.forEach((t) => {
      const key = t.category || "Sem categoria";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t.text);
    });
    $("p-tasklist").replaceChildren(...(groups.size ? [...groups].map(([name, texts]) => {
      const g = App.el("div", "cl-group");
      g.appendChild(App.el("div", "cl-head", name + " · " + texts.length));
      const ul = App.el("ul", "cl-list");
      texts.forEach((t) => ul.appendChild(App.el("li", "cl-item done", t)));
      g.appendChild(ul);
      return g;
    }) : [App.el("p", "cl-empty", "As tarefas que você concluir aparecem aqui.")]));
  }

  function init() {
    $("p-prev").addEventListener("click", () => { offset -= 1; draw(); });
    $("p-next").addEventListener("click", () => { offset += 1; draw(); });
    $("p-today").addEventListener("click", () => { offset = 0; draw(); });
  }

  App.areas.progress = { init, render };
})();
