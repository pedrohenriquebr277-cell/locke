(function (root) {
  "use strict";

  const MAX_SECONDS = 8 * 3600;
  const LABEL = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)$/;

  // Normaliza uma entrada de site para um domínio puro. Retorna {ok, value|error}.
  function normalizeDomain(input) {
    let s = String(input || "").trim().toLowerCase();
    if (!s) return { ok: false, error: "Digite um endereço, como exemplo.com." };
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");   // protocolo
    s = s.split(/[/?#]/)[0];                          // caminho, query, hash
    s = s.replace(/^.*@/, "");                        // usuário:senha@
    s = s.replace(/:\d+$/, "");                       // porta
    s = s.replace(/^www\./, "").replace(/\.$/, "");
    const labels = s.split(".");
    const tld = labels[labels.length - 1];
    if (labels.length < 2 || !labels.every((l) => LABEL.test(l)) || !/^([a-z]{2,}|xn--[a-z0-9-]+)$/.test(tld) || s.length > 253) {
      return { ok: false, error: "Esse endereço não parece válido. Tente algo como exemplo.com." };
    }
    return { ok: true, value: s };
  }

  // Normaliza o nome de um executável (sem caminho). Retorna {ok, value|error}.
  function normalizeExe(input) {
    let s = String(input || "").trim().replace(/^["']|["']$/g, "");
    if (!s) return { ok: false, error: "Digite o nome do programa, como discord.exe." };
    s = s.split(/[\\/]/).pop().trim();
    if (!/\.exe$/i.test(s)) {
      if (s.includes(".")) return { ok: false, error: "Só consigo bloquear arquivos .exe." };
      s += ".exe";
    }
    if (/[<>:"|?*\x00-\x1f]/.test(s) || s.length < 5 || s.length > 128) {
      return { ok: false, error: "Esse nome de programa não parece válido." };
    }
    return { ok: true, value: s.toLowerCase() };
  }

  function hasItem(list, value) {
    return list.some((x) => x.toLowerCase() === value.toLowerCase());
  }

  // Duração em segundos a partir de horas/minutos (strings ou números).
  function customSeconds(hours, minutes) {
    const h = hours === "" || hours == null ? 0 : Number(hours);
    const m = minutes === "" || minutes == null ? 0 : Number(minutes);
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || m < 0) return NaN;
    return Math.round(h * 3600 + m * 60);
  }

  // {ok, seconds} | {ok:false, error}
  function checkDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return { ok: false, error: "" };
    if (seconds > MAX_SECONDS) {
      return { ok: false, error: "O limite é de 8 horas. Faça uma pausa no meio do caminho — você merece." };
    }
    return { ok: true, seconds: seconds };
  }

  function formatClock(totalSeconds) {
    const t = Math.max(0, Math.ceil(totalSeconds));
    const p = (n) => String(n).padStart(2, "0");
    return p(Math.floor(t / 3600)) + ":" + p(Math.floor((t % 3600) / 60)) + ":" + p(t % 60);
  }

  function formatDuration(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    if (!h) return m === 1 ? "1 minuto" : m + " minutos";
    if (!m) return h === 1 ? "1 hora" : h + " horas";
    return h + " h " + m + " min";
  }

  function formatTimeOfDay(epochMs) {
    return new Date(epochMs).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  }

  const DAYS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];   // 0 = segunda

  const pad = (n) => String(n).padStart(2, "0");
  const isoDate = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());   // data local
  const brDate = (iso) => iso.slice(8) + "/" + iso.slice(5, 7);

  function formatSchedule(s) {
    const days = s.date ? brDate(s.date)
      : s.days.length === 7 ? "Todo dia" : s.days.map((d) => DAYS[d]).join(", ");
    return days + " · " + s.start + "–" + s.end;
  }

  // Os 7 dias (segunda a domingo) da semana `offset` semanas após a de `now`.
  function weekDates(offset, now) {
    const back = (now.getDay() + 6) % 7;
    return DAYS.map((_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back + offset * 7 + i));
  }

  // Horários que começam em `date`, em ordem.
  function eventsOn(schedules, date) {
    const weekday = (date.getDay() + 6) % 7;
    const iso = isoDate(date);
    return schedules
      .filter((s) => (s.date ? s.date === iso : s.days.includes(weekday)))
      .sort((a, b) => a.start.localeCompare(b.start));
  }

  const hhmm = (d) => pad(d.getHours()) + ":" + pad(d.getMinutes());

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function profileSummary(p) {
    const parts = [];
    if (p.sites.length) parts.push(p.sites.length + (p.sites.length === 1 ? " site" : " sites"));
    if (p.apps.length) parts.push(p.apps.length + (p.apps.length === 1 ? " app" : " apps"));
    return parts.join(" · ") || "Vazio";
  }

  // "hoje", "amanhã" ou "sex 28/11".
  function dayLabel(epochMs, nowMs) {
    const d = new Date(epochMs), n = new Date(nowMs);
    const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
    if (diff === 0) return "hoje";
    if (diff === 1) return "amanhã";
    return DAYS[(d.getDay() + 6) % 7].toLowerCase() + " " + brDate(isoDate(d));
  }

  // Horas por dia, sessões e tarefas de uma semana (7 datas) do histórico.
  function weekStats(history, week) {
    const isos = week.map(isoDate);
    const perDay = isos.map(() => 0);
    const sessions = [], tasks = [];
    history.forEach((h) => {
      const i = isos.indexOf(isoDate(new Date(h.started_at * 1000)));
      if (i < 0) return;
      perDay[i] += h.seconds;
      sessions.push(h);
      tasks.push(...h.tasks);
    });
    sessions.sort((a, b) => a.started_at - b.started_at);
    return { perDay, total: perDay.reduce((a, b) => a + b, 0), sessions, tasks };
  }

  // Dias seguidos com ao menos uma sessão, até hoje (ou até ontem, se hoje ainda não teve).
  function streak(history, now) {
    const days = new Set(history.map((h) => isoDate(new Date(h.started_at * 1000))));
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (!days.has(isoDate(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (days.has(isoDate(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  const api = {
    DAYS, formatSchedule, isoDate, brDate, weekDates, eventsOn,
    hhmm, newId, profileSummary, dayLabel, weekStats, streak,
    MAX_SECONDS, normalizeDomain, normalizeExe, hasItem, customSeconds,
    checkDuration, formatClock, formatDuration, formatTimeOfDay,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Validate = api;
})(typeof window !== "undefined" ? window : globalThis);
