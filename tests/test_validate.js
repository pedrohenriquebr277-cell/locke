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

console.log("validate.js ok");
