const assert = require("assert");
const V = require("../web/js/validate.js");

const dom = (s) => V.normalizeDomain(s);
assert.strictEqual(dom("https://www.YouTube.com/watch?v=1").value, "youtube.com");
assert.strictEqual(dom("  http://user:pw@reddit.com:8080/r/x ").value, "reddit.com");
assert.strictEqual(dom("x.com").value, "x.com");
assert.strictEqual(dom("news.ycombinator.com/").value, "news.ycombinator.com");
["", "abc", "-a.com", "a..com", "exa mple.com", "a.c", "http://"].forEach((s) => assert.strictEqual(dom(s).ok, false, s));

const exe = (s) => V.normalizeExe(s);
assert.strictEqual(exe("C:\\Program Files\\Discord\\Discord.exe").value, "discord.exe");
assert.strictEqual(exe('"steam"').value, "steam.exe");
assert.strictEqual(exe("a.txt").ok, false);
assert.strictEqual(exe("").ok, false);

assert.strictEqual(V.checkDuration(8 * 3600).ok, true);
assert.strictEqual(V.checkDuration(8 * 3600 + 1).ok, false);
assert.strictEqual(V.checkDuration(0).ok, false);
assert.strictEqual(V.customSeconds("1", "30"), 5400);
assert.strictEqual(V.customSeconds("", "25"), 1500);
assert.strictEqual(V.formatClock(3725), "01:02:05");
assert.strictEqual(V.formatClock(-4), "00:00:00");
assert.strictEqual(V.formatDuration(5400), "1 h 30 min");
assert.strictEqual(V.hasItem(["a.com"], "A.com"), true);

const week = V.weekDates(0, new Date(2026, 10, 29));   // domingo: a semana começou na segunda, 23
assert.deepStrictEqual([V.isoDate(week[0]), V.isoDate(week[6])], ["2026-11-23", "2026-11-29"]);
assert.strictEqual(V.isoDate(V.weekDates(1, new Date(2026, 11, 28))[0]), "2027-01-04");
const items = [{ days: [0], start: "10:00", end: "11:00" }, { date: "2026-11-23", start: "08:00", end: "09:00" }];
assert.deepStrictEqual(V.eventsOn(items, week[0]).map((s) => s.start), ["08:00", "10:00"]);
assert.strictEqual(V.eventsOn(items, week[1]).length, 0);
assert.strictEqual(V.formatSchedule(items[1]), "23/11 · 08:00–09:00");

const at = (d, h) => new Date(2026, 10, d, h).getTime() / 1000;
const history = [
  { started_at: at(23, 9), seconds: 3600, tasks: [{ text: "a", category: null }] },
  { started_at: at(24, 9), seconds: 1800, tasks: [] },
  { started_at: at(25, 22), seconds: 600, tasks: [] },
  { started_at: at(30, 9), seconds: 900, tasks: [] },
];
const stats = V.weekStats(history, week);
assert.deepStrictEqual(stats.perDay, [3600, 1800, 600, 0, 0, 0, 0]);
assert.strictEqual(stats.total, 6000);
assert.strictEqual(stats.tasks.length, 1);
assert.strictEqual(V.streak(history, new Date(2026, 10, 25, 23)), 3);
assert.strictEqual(V.streak(history, new Date(2026, 10, 26, 8)), 3);   // hoje ainda sem sessão
assert.strictEqual(V.streak(history, new Date(2026, 10, 27, 8)), 0);
assert.strictEqual(V.dayLabel(new Date(2026, 10, 27, 8).getTime(), new Date(2026, 10, 26, 23).getTime()), "amanhã");
assert.strictEqual(V.profileSummary({ sites: ["a.com"], apps: ["x.exe", "y.exe"] }), "1 site · 2 apps");

// Agenda: o que cruza a meia-noite continua no dia seguinte; o que coincide divide a largura
const fri = new Date(2026, 11, 25), shape = (s) => [s.from, s.to, s.lane, s.lanes];
const segs = V.daySegments([
  { days: [3, 4], start: "23:00", end: "07:00" },
  { date: "2026-12-25", start: "09:00", end: "11:00" },
  { date: "2026-12-25", start: "10:00", end: "12:00" },
  { date: "2026-12-25", start: "11:00", end: "11:30" },
  { date: "2026-12-25", start: "12:00", end: "13:00" },
  { date: "2026-12-24", start: "20:00", end: "00:00" },
], fri);
assert.deepStrictEqual(segs.map(shape), [[0, 420, 0, 1], [540, 660, 0, 2], [600, 720, 1, 2], [660, 690, 0, 2], [720, 780, 0, 1], [1380, 1440, 0, 1]]);

// Prazo e prioridades
assert.strictEqual(V.dueLabel("2026-12-24", fri), "atrasada · 24/12");
assert.strictEqual(V.dueLabel("2026-12-25", fri), "hoje");
assert.strictEqual(V.dueLabel("2030-01-05", fri), "05/01/2030");
const ids = V.priorities([{ id: 1 }, { id: 2, urgency: "high" }, { id: 3, due: "2026-12-27" }, { id: 4, due: "2026-12-28" }, { id: 5, due: "2026-12-20", urgency: "low" }], fri).map((i) => i.id);
assert.deepStrictEqual(ids, [5, 3, 2]);
assert.strictEqual(V.weekStats([], V.weekDates(0, fri), [{ at: fri / 1000, text: "x" }, { at: 0, text: "y" }]).tasks.length, 1);

// Hábitos: 25/12/2026 é sexta; "gym" vale seg/qua/sex e passou a valer só sex em 23/12
const gym = { id: "g", name: "Gym", plan: [{ from: "2026-12-14", days: [0, 2, 4] }, { from: "2026-12-23", days: [4] }] };
const read = { id: "r", name: "Ler", plan: [{ from: "2026-12-20", days: [0, 1, 2, 3, 4, 5, 6] }] };
const gone = { id: "x", name: "Velho", plan: [{ from: "2026-12-01", days: [1] }, { from: "2026-12-10", days: [] }] };
const month = Array.from({ length: 31 }, (_, i) => "2026-12-" + String(i + 1).padStart(2, "0"));
const log = { g: ["2026-12-14", "2026-12-18", "2026-12-21"], r: ["2026-12-20", "2026-12-21", "2026-12-23", "2026-12-24"], x: ["2026-12-01"] };
assert.deepStrictEqual(V.habitStats(gym, log, month, "2026-12-25"), { goal: 5, done: 3, past: 4, pct: 0.75 });   // 14, 16, 18, 21, 25
assert.deepStrictEqual(V.habitStats(gone, log, month, "2026-12-25"), { goal: 2, done: 1, past: 2, pct: 0.5 });
assert.strictEqual(V.habitStats(read, log, ["2026-12-25"], "2026-12-25").pct, null);
assert.strictEqual(V.habitStreak([gym, read, gone], log, "2026-12-25"), 2);    // 23 e 24; dia 22 falhou; hoje em aberto
assert.strictEqual(V.habitStreak([], {}, "2026-12-25"), 0);
assert.deepStrictEqual(V.topHabits([read, gym, gone], log, "2026-12-25", 5).map((s) => s.habit.id), ["r", "g"]);

console.log("validate.js ok");
