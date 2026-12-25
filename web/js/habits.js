// Área "Hábitos": grade do mês (hábitos × dias), análise de cada hábito e edição numa janelinha (<dialog>).
// App.habits guarda {habits, log}; o Início e o Progresso usam load() e o Início usa toggle().
(function () {
  "use strict";

  const { $, V } = App;
  const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  let monthOffset = 0;   // 0 = este mês; negativo = meses anteriores
  let editing = null;    // hábito em edição

  App.habits = { habits: [], log: {} };

  const today = () => V.isoDate(new Date());
  const current = () => App.habits.habits.filter((h) => V.habitDays(h, today()).length);   // os apagados ficam só no histórico
  const isDone = (h, iso) => (App.habits.log[h.id] || []).includes(iso);
  const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0) + "%";

  async function load() {
    const res = await Backend.getHabits();
    if (res.ok) App.habits = { habits: res.habits, log: res.log };
    return res.ok;
  }

  // Marca ou desmarca; se o serviço recusar, avisa em hintId. App.habits sai daqui atualizado.
  async function toggle(habit, iso, done, hintId) {
    const ok = App.handleSave(await Backend.markHabit(habit.id, iso, done), hintId);
    if (ok) App.setHint(hintId, "");
    return (await load()) && ok;
  }

  // ---------- grade ----------
  async function render() {
    await load();
    if (App.area === "habits") draw(true);
  }

  function draw(scrollToToday) {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const isos = Array.from({ length: last }, (_, i) => V.isoDate(new Date(first.getFullYear(), first.getMonth(), i + 1)));
    const { habits, log } = App.habits;
    const day = today();
    const rows = habits.filter((h) => isos.some((iso) => V.habitOn(h, iso)));
    const stats = rows.map((h) => V.habitStats(h, log, isos, day));
    const sum = (key) => stats.reduce((n, s) => n + s[key], 0);

    $("h-label").textContent = MONTHS[first.getMonth()] + " de " + first.getFullYear();
    $("h-prev").disabled = !habits.some((h) => h.plan[0].from < isos[0]);
    $("h-next").disabled = monthOffset >= 0;
    $("h-today").hidden = monthOffset === 0;
    $("h-empty").hidden = rows.length > 0;
    $("h-content").hidden = !rows.length;

    const todays = habits.filter((h) => V.habitOn(h, day));
    const streak = V.habitStreak(habits, log, day);
    $("h-pct").textContent = percent(sum("done"), sum("past"));
    $("h-pct-sub").textContent = sum("done") + " de " + sum("past") + (monthOffset ? " no mês" : " até hoje");
    $("h-meter").style.width = percent(sum("done"), sum("past"));
    $("h-streak").textContent = streak + (streak === 1 ? " dia" : " dias");
    $("h-now").textContent = todays.filter((h) => isDone(h, day)).length + " de " + todays.length;

    drawBars(rows, isos, day);
    drawGrid(rows, stats, isos, day);
    if (scrollToToday) {   // em janelas estreitas a grade rola para o lado
      const cell = $("h-grid").querySelector("th.today");
      $("h-scroll").scrollLeft = cell ? cell.offsetLeft - $("h-scroll").clientWidth / 2 : 0;
    }
  }

  function drawBars(rows, isos, day) {
    $("h-bars").style.gridTemplateColumns = "repeat(" + isos.length + ", minmax(0, 1fr))";
    $("h-bars").replaceChildren(...isos.map((iso, i) => {
      const due = rows.filter((h) => V.habitOn(h, iso));
      const done = due.filter((h) => isDone(h, iso)).length;
      const col = App.el("div", "bar-col" + (iso === day ? " today" : ""));
      col.title = V.brDate(iso) + ": " + (due.length ? done + " de " + due.length : "sem hábitos");
      col.setAttribute("role", "img");
      col.setAttribute("aria-label", col.title);
      const track = App.el("div", "bar-track"), bar = App.el("div", "bar");
      bar.style.height = percent(done, due.length);
      track.appendChild(bar);
      col.append(track, App.el("span", "bar-day", String(i + 1)));
      return col;
    }));
  }

  function drawGrid(rows, stats, isos, day) {
    const cls = (iso) => (iso === day ? " today" : "") + (new Date(iso + "T00:00").getDay() === 1 ? " week-start" : "");
    const th = (className, text) => { const c = App.el("th", className, text); c.scope = "col"; return c; };

    const head = App.el("tr");
    head.appendChild(th("h-name", "Hábito"));
    isos.forEach((iso, i) => {
      const c = th("h-day" + cls(iso), V.DAYS[(new Date(iso + "T00:00").getDay() + 6) % 7][0]);
      c.appendChild(App.el("strong", "", String(i + 1)));
      head.appendChild(c);
    });
    ["Meta", "Feitos", "Faltam", "Progresso"].forEach((t) => head.appendChild(th("h-stat", t)));

    const body = rows.map((habit, r) => {
      const tr = App.el("tr");
      const name = App.el("th", "h-name");
      name.scope = "row";
      if (V.habitDays(habit, day).length) {
        const b = App.el("button", "h-edit", habit.name);
        b.type = "button";
        b.title = "Editar " + habit.name;
        b.addEventListener("click", () => open(habit));
        name.appendChild(b);
      } else {
        name.appendChild(App.el("span", "h-gone", habit.name));
        name.title = "Hábito apagado";
      }
      tr.appendChild(name);

      isos.forEach((iso) => {
        const td = App.el("td", "h-day" + cls(iso));
        if (V.habitOn(habit, iso)) {
          const box = App.el("input");
          box.type = "checkbox";
          box.checked = isDone(habit, iso);
          box.disabled = iso > day;
          box.dataset.cell = habit.id + iso;
          box.setAttribute("aria-label", habit.name + ", " + V.brDate(iso));
          box.addEventListener("change", async () => {
            await toggle(habit, iso, box.checked, "h-hint");
            draw();
            const again = $("h-grid").querySelector('[data-cell="' + box.dataset.cell + '"]');
            if (again) again.focus({ preventScroll: true });
          });
          td.appendChild(box);
        }
        tr.appendChild(td);
      });

      const s = stats[r];
      [s.goal, s.done, s.goal - s.done].forEach((n) => tr.appendChild(App.el("td", "h-stat", String(n))));
      const cell = App.el("td", "h-stat");
      cell.appendChild(meter(s.done, s.goal));
      tr.appendChild(cell);
      return tr;
    });
    const thead = App.el("thead"), tbody = App.el("tbody");
    thead.appendChild(head);
    tbody.append(...body);
    $("h-grid").replaceChildren(thead, tbody);
  }

  function meter(part, whole) {
    const box = App.el("div", "h-meter"), track = App.el("div", "meter"), fill = App.el("div");
    fill.style.width = percent(part, whole);
    track.appendChild(fill);
    box.append(track, App.el("span", "", percent(part, whole)));
    return box;
  }

  // ---------- janelinha ----------
  function open(habit) {
    editing = habit;
    const list = current();
    const days = habit ? V.habitDays(habit, today()) : [0, 1, 2, 3, 4, 5, 6];
    const spots = list.length + (habit ? 0 : 1);
    $("habit-title").textContent = habit ? "Editar hábito" : "Novo hábito";
    $("habit-name").value = habit ? habit.name : "";
    $("habit-days").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(days.includes(Number(b.dataset.day)))));
    $("habit-pos").replaceChildren(...Array.from({ length: spots }, (_, i) => new Option(i + 1 + "º", i)));
    $("habit-pos").value = habit ? list.indexOf(habit) : spots - 1;
    $("habit-pos-wrap").hidden = spots < 2;
    $("habit-delete").hidden = !habit;
    App.setHint("habit-hint", "");
    $("habit-dialog").showModal();
    $("habit-name").focus();
  }

  // Grava a lista atual com `next` no lugar do hábito em edição (null = apagar).
  async function save(next) {
    const list = current().filter((h) => !editing || h.id !== editing.id)
      .map((h) => ({ id: h.id, name: h.name, days: V.habitDays(h, today()) }));
    if (next) list.splice(Number($("habit-pos").value), 0, next);
    $("habit-dialog").close();
    App.setHint("habit-hint", "");
    if (App.handleSave(await Backend.saveHabits(list), "habit-hint")) {
      await load();
      return draw();
    }
    if ($("habit-hint").textContent) $("habit-dialog").showModal();
  }

  function onSubmit(e) {
    e.preventDefault();
    const name = $("habit-name").value.trim();
    const days = [...$("habit-days").querySelectorAll('[aria-pressed="true"]')].map((b) => Number(b.dataset.day));
    if (!name) return App.setHint("habit-hint", "Dê um nome ao hábito.", true);
    if (!days.length) return App.setHint("habit-hint", "Escolha ao menos um dia.", true);
    save({ id: editing ? editing.id : V.newId(), name, days });
  }

  async function onDelete() {
    $("habit-dialog").close();
    const ok = await UI.confirmStart([["Hábito", editing.name]], {
      title: "Apagar hábito?", warning: "Ele sai a partir de hoje. As marcações dos dias anteriores continuam no histórico.", go: "Apagar",
    });
    if (ok) save(null);
    else $("habit-dialog").showModal();
  }

  function init() {
    V.DAYS.forEach((name, day) => {
      const b = App.el("button", "preset", name);
      b.type = "button";
      b.dataset.day = day;
      b.addEventListener("click", () => b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true")));
      $("habit-days").appendChild(b);
    });
    $("habit-form").addEventListener("submit", onSubmit);
    $("habit-delete").addEventListener("click", onDelete);
    $("habit-cancel").addEventListener("click", () => $("habit-dialog").close());
    document.querySelectorAll("[data-new-habit]").forEach((b) => b.addEventListener("click", () => open(null)));
    const move = (offset) => () => { monthOffset = offset === 0 ? 0 : monthOffset + offset; draw(true); };
    $("h-prev").addEventListener("click", move(-1));
    $("h-next").addEventListener("click", move(1));
    $("h-today").addEventListener("click", move(0));
  }

  App.areas.habits = { init, render, load, toggle, isDone, meter };
})();
