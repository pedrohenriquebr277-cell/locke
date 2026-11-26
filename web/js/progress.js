// Área "Progresso": tempo focado, sequência, horas por dia, sessões e tarefas de cada semana.
(function () {
  "use strict";

  const { $, V } = App;
  let history = [];
  let offset = 0;   // 0 = esta semana; negativo = semanas anteriores

  async function render() {
    const res = await Backend.getHistory();
    history = res.ok ? res.history : [];
    draw();
  }

  function short(seconds) {
    const m = Math.round(seconds / 60);
    return m < 60 ? m + " min" : Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) : "");
  }

  function draw() {
    const now = new Date();
    const week = V.weekDates(offset, now);
    const stats = V.weekStats(history, week);
    const goal = App.settings.weekly_goal_hours || 10;
    const pct = Math.round((stats.total / (goal * 3600)) * 100);

    $("p-label").textContent = V.brDate(V.isoDate(week[0])) + " a " + V.brDate(V.isoDate(week[6]));
    $("p-next").disabled = offset >= 0;
    $("p-today").hidden = offset === 0;
    $("p-total").textContent = stats.total ? short(stats.total) : "0 min";
    $("p-meter").style.width = Math.min(100, pct) + "%";
    $("p-goal").textContent = pct + "% da meta de " + goal + " h";
    const days = V.streak(history, now);
    $("p-streak").textContent = days + (days === 1 ? " dia" : " dias");
    $("p-tasks").textContent = String(stats.tasks.length);
    $("p-sessions-count").textContent = stats.sessions.length === 1 ? "em 1 sessão" : "em " + stats.sessions.length + " sessões";

    // Barras: uma série (horas por dia), escala com piso de 1 h para dias curtos não parecerem enormes.
    const max = Math.max(3600, ...stats.perDay);
    const today = V.isoDate(now);
    $("p-bars").replaceChildren(...stats.perDay.map((s, i) => {
      const col = App.el("div", "bar-col" + (V.isoDate(week[i]) === today ? " today" : ""));
      const label = V.DAYS[i] + ", " + V.brDate(V.isoDate(week[i])) + ": " + (s ? short(s) : "sem sessões");
      col.title = label;
      col.setAttribute("aria-label", label);
      col.setAttribute("role", "img");
      const track = App.el("div", "bar-track");
      const bar = App.el("div", "bar");
      bar.style.height = (s / max) * 100 + "%";
      track.appendChild(bar);
      col.append(App.el("span", "bar-value", s ? short(s) : ""), track, App.el("span", "bar-day", V.DAYS[i]));
      return col;
    }));

    $("p-sessions").replaceChildren(...(stats.sessions.length ? stats.sessions.map((h) => {
      const li = App.el("li", "history-row");
      const d = new Date(h.started_at * 1000);
      li.append(
        App.el("span", "history-when", V.DAYS[(d.getDay() + 6) % 7] + " " + V.brDate(V.isoDate(d)) + " · " + V.hhmm(d)),
        App.el("span", "history-what", short(h.seconds) + (h.profile ? " · " + h.profile : "") + (h.scheduled ? " · agendada" : "")),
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
    }) : [App.el("p", "cl-empty", "As tarefas que você marcar durante as sessões aparecem aqui.")]));
  }

  function init() {
    $("p-prev").addEventListener("click", () => { offset -= 1; draw(); });
    $("p-next").addEventListener("click", () => { offset += 1; draw(); });
    $("p-today").addEventListener("click", () => { offset = 0; draw(); });
  }

  App.areas.progress = { init, render };
})();
