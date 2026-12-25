// Área "Agenda": grade semanal por hora, com bloqueios (rotinas e sessões marcadas), compromissos e sono.
// O formulário é uma janelinha (<dialog>) que o Início também usa.
(function () {
  "use strict";

  const { $, V } = App;
  const HOUR = 44;   // altura de uma hora na grade; igual a --hour em screens.css
  let weekOffset = 0;
  let type = "appointment";   // block | appointment | sleep
  let repeat = "once";        // once | weekly
  let editing = null;         // item em edição
  let scrolled = false;

  // Troca `target` na lista. Compara o conteúdo: a configuração pode ser relida com a janelinha aberta.
  function replace(list, target, next) {
    const at = list.findIndex((s) => JSON.stringify(s) === JSON.stringify(target));
    return at < 0 ? list.concat(next) : list.slice(0, at).concat(next, list.slice(at + 1));
  }
  const typeOf = (item) => item.kind || (item.date ? "marked" : "routine");

  function profileName(id) {
    const p = App.config.profiles.find((x) => x.id === id);
    return p ? p.name : "";
  }

  function title(item) {
    return item.kind === "sleep" ? "Dormir" : item.kind ? item.title : profileName(item.profile);
  }

  // ---------- grade ----------
  function render() {
    const now = new Date();
    const today = V.isoDate(now);
    const week = V.weekDates(weekOffset, now);
    const all = App.config.schedules.concat(App.config.events);
    $("week-label").textContent = V.brDate(V.isoDate(week[0])) + " a " + V.brDate(V.isoDate(week[6]));
    $("week-prev").disabled = weekOffset <= 0;
    $("week-today").hidden = weekOffset === 0;

    const hours = App.el("div", "hours");
    for (let h = 1; h < 24; h++) {
      const label = App.el("span", "", String(h).padStart(2, "0") + ":00");
      label.style.top = h * HOUR + "px";
      hours.appendChild(label);
    }
    const heads = [App.el("div", "day-head corner")], cols = [hours];
    week.forEach((date, i) => {
      const iso = V.isoDate(date);
      const cls = (iso === today ? " today" : "") + (iso < today ? " past" : "");
      const head = App.el("div", "day-head" + cls, V.DAYS[i]);
      head.appendChild(App.el("strong", "", String(date.getDate())));
      heads.push(head);

      const col = App.el("div", "day" + cls);
      col.addEventListener("click", (e) => {
        if (e.target !== col) return;
        const half = Math.min(46, Math.floor(e.offsetY / (HOUR / 2)));   // meia hora mais próxima acima, até 23:00
        const at = (n) => String(Math.floor(n / 2) % 24).padStart(2, "0") + (n % 2 ? ":30" : ":00");
        create({ date: iso, start: at(half), end: at(half + 2) });
      });
      V.daySegments(all, date).forEach((s) => col.appendChild(eventButton(s, iso)));
      if (iso === today) {
        const line = App.el("div", "now-line");
        line.id = "now-line";
        col.appendChild(line);
      }
      cols.push(col);
    });
    $("planner").replaceChildren(...heads, ...cols);
    tick();
    if (!scrolled) {   // abre perto da hora atual
      scrolled = true;
      $("planner-scroll").scrollTop = Math.max(0, now.getHours() - 2) * HOUR;
    }
  }

  function eventButton(s, iso) {
    const item = s.item;
    const b = App.el("button", "event " + typeOf(item) + (s.to - s.from < 45 ? " short" : ""));
    b.type = "button";
    b.style.top = (s.from / 60) * HOUR + "px";
    b.style.height = Math.max(18, ((s.to - s.from) / 60) * HOUR - 2) + "px";
    b.style.left = (s.lane / s.lanes) * 100 + "%";
    b.style.width = "calc(" + 100 / s.lanes + "% - 2px)";
    b.append(App.el("strong", "", title(item)), App.el("small", "", item.start + "–" + item.end));
    b.title = title(item) + " · " + V.formatSchedule(item);
    b.setAttribute("aria-label", "Editar " + title(item) + ", " + V.brDate(iso) + ", " + item.start + "–" + item.end);
    b.addEventListener("click", () => edit(item));
    return b;
  }

  function tick() {
    const line = $("now-line");
    if (!line) return;
    const now = new Date();
    line.style.top = (now.getHours() + now.getMinutes() / 60) * HOUR + "px";
  }

  // ---------- janelinha ----------
  function check(groupId, key, value) {
    document.querySelectorAll("#" + groupId + " button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset[key] === value)));
  }

  function setType(value) {
    type = value;
    check("sched-type", "type", value);
    $("sched-title-wrap").hidden = value !== "appointment";
    $("sched-profile-wrap").hidden = value !== "block";
    $("sched-note").textContent = value === "block" ? "Bloqueia sozinho no horário, depois do Aviso prévio." : "Só ocupa a Agenda: não bloqueia nada.";
    App.setHint("sched-hint", "");
  }

  function setRepeat(value) {
    repeat = value;
    check("sched-repeat", "repeat", value);
    $("sched-days").hidden = value !== "weekly";
    $("sched-date-wrap").hidden = value !== "once";
    App.setHint("sched-hint", "");
  }

  function open(item, slot) {
    editing = item;
    const v = item || slot || {};
    $("sched-profile").replaceChildren(...App.config.profiles.map((p) => new Option(p.name, p.id)));
    if (v.profile) $("sched-profile").value = v.profile;
    setType(item ? item.kind || "block" : "appointment");
    setRepeat(v.days ? "weekly" : "once");
    // Ao trocar para "Toda semana", o dia clicado já vem marcado.
    const days = v.days || (v.date ? [(new Date(v.date + "T00:00").getDay() + 6) % 7] : []);
    document.querySelectorAll("#sched-days button").forEach((b) => b.setAttribute("aria-pressed", String(days.includes(Number(b.dataset.day)))));
    $("sched-name").value = v.title || "";
    $("sched-date").value = v.date || V.isoDate(new Date());
    $("sched-start").value = v.start || "";
    $("sched-end").value = v.end || "";
    $("sched-title").textContent = item ? "Editar horário" : "Novo horário";
    $("sched-type").hidden = !!item;
    $("sched-delete").hidden = !item;
    $("sched-dialog").showModal();
    (type === "appointment" ? $("sched-name") : $("sched-start")).focus();
  }

  const create = (slot) => open(null, slot);
  const edit = (item) => open(item);

  // Grava na lista certa: bloqueios em schedules, o resto em events.
  async function save(blocking, change) {
    const list = blocking ? App.config.schedules : App.config.events;
    const res = await (blocking ? Backend.saveSchedules : Backend.saveEvents)(change(list));
    if (!App.handleSave(res, "sched-hint")) return false;
    await App.loadConfig();   // o serviço descarta o que já passou
    return true;
  }

  // Fecha a janelinha, confirma se for preciso e grava; se não der, ela volta como estava.
  async function finish(blocking, confirm, change) {
    $("sched-dialog").close();
    App.setHint("sched-hint", "");
    if (confirm && !(await confirm())) return $("sched-dialog").showModal();
    if (await save(blocking, change)) return true;
    if ($("sched-hint").textContent) $("sched-dialog").showModal();
  }

  async function onSubmit(e) {
    e.preventDefault();
    const blocking = type === "block", once = repeat === "once";
    const fail = (msg) => App.setHint("sched-hint", msg, true);
    const item = { start: $("sched-start").value, end: $("sched-end").value };
    if (once) item.date = $("sched-date").value;
    else item.days = [...document.querySelectorAll('#sched-days [aria-pressed="true"]')].map((b) => Number(b.dataset.day));
    if (blocking) item.profile = $("sched-profile").value;
    else item.kind = type;
    if (type === "appointment") {
      item.title = $("sched-name").value.trim();
      if (!item.title) return fail("Dê um título ao compromisso.");
    }
    if (!(once ? item.date : item.days.length) || !item.start || !item.end) {
      return fail(once ? "Escolha a data, o início e o fim." : "Escolha os dias, o início e o fim.");
    }
    if (blocking && once && new Date(item.date + "T" + item.start) <= new Date() && !(editing && editing.date === item.date && editing.start === item.start)) {
      return fail("A sessão marcada precisa começar no futuro.");
    }
    const target = editing;
    const confirm = blocking && (() => UI.confirmStart([[once ? "Sessão marcada" : "Rotina", V.formatSchedule(item)], ["Perfil", profileName(item.profile)]], {
      title: target ? "Salvar alterações?" : once ? "Marcar sessão?" : "Criar rotina?",
      warning: "Quando o horário começar, não é possível cancelar. O Aviso prévio chega antes." + (once ? "" : " Se ele já estiver em andamento, vale a partir da próxima vez."),
      go: target ? "Salvar" : "Agendar",
    }));
    if (!(await finish(blocking, confirm, (list) => (target ? replace(list, target, [item]) : list.concat(item))))) return;
    if (once) {   // mostra a semana do horário
      const monday = V.weekDates(0, new Date())[0];
      weekOffset = Math.max(0, Math.floor(Math.round((new Date(item.date + "T00:00") - monday) / 86400000) / 7));
    }
    App.areas[App.area].render();
  }

  async function onDelete() {
    const item = editing;
    const confirm = () => UI.confirmStart([["Horário", V.formatSchedule(item)], [item.kind ? "Título" : "Perfil", title(item)]], {
      title: "Apagar horário?",
      warning: item.date ? "Ele sai da Agenda." : "Ele sai de todos os dias e de todas as semanas.",
      go: "Apagar",
    });
    if (await finish(!item.kind, confirm, (list) => replace(list, item, []))) App.areas[App.area].render();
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
    $("sched-form").addEventListener("submit", onSubmit);
    $("sched-delete").addEventListener("click", onDelete);
    $("sched-cancel").addEventListener("click", () => $("sched-dialog").close());
    document.querySelectorAll("#sched-type button").forEach((b) => b.addEventListener("click", () => setType(b.dataset.type)));
    document.querySelectorAll("#sched-repeat button").forEach((b) => b.addEventListener("click", () => setRepeat(b.dataset.repeat)));
    $("sched-new").addEventListener("click", () => create());
    const move = (offset) => () => { weekOffset = offset === 0 ? 0 : weekOffset + offset; render(); };
    $("week-prev").addEventListener("click", move(-1));
    $("week-next").addEventListener("click", move(1));
    $("week-today").addEventListener("click", move(0));
  }

  App.areas.agenda = { init, render, tick, create, edit, title, typeOf };
})();
