const test = require("node:test");
const assert = require("node:assert");
const Core = require("../lib/core.js");
const { TOPICS } = require("../lib/topics.js");

test("site list parsing normalizes entries", () => {
  assert.deepStrictEqual(
    Core.parseSiteList("https://www.YouTube.com/watch?v=1\n*.reddit.com\n\n# comment\nx.com, x.com"),
    ["youtube.com", "reddit.com", "x.com"]);
});

test("blocking matches domains and subdomains only", () => {
  const sites = ["youtube.com", "x.com"];
  assert.ok(Core.isBlockedUrl("https://m.youtube.com/feed", sites));
  assert.ok(Core.isBlockedUrl("https://x.com/home", sites));
  assert.ok(!Core.isBlockedUrl("https://notyoutube.com/", sites));
  assert.ok(!Core.isBlockedUrl("https://box.com/", sites));
  assert.ok(!Core.isBlockedUrl("https://leetcode.com/problems/two-sum/", ["leetcode.com"]));
  assert.ok(!Core.isBlockedUrl("moz-extension://abc/pages/blocked.html", sites));
});

test("solved today counts only today's unique accepts and drops revealed ones", () => {
  const now = new Date(2026, 9, 14, 15, 0).getTime();
  const today = Core.startOfDay(now);
  const acList = [
    { titleSlug: "two-sum", timestamp: String((today + 3600e3) / 1000) },
    { titleSlug: "two-sum", timestamp: String((today + 7200e3) / 1000) },
    { titleSlug: "3sum", timestamp: String((today - 3600e3) / 1000) },
    { titleSlug: "subsets", timestamp: String((today + 60e3) / 1000) }
  ];
  const localAccepts = { "valid-anagram": today + 10, "old": today - 10 };
  const base = { acList, localAccepts, now };
  assert.deepStrictEqual(Core.solvedTodaySlugs(base).sort(), ["subsets", "two-sum", "valid-anagram"]);
  assert.deepStrictEqual(Core.solvedTodaySlugs({ ...base, revealed: { subsets: 1 } }).sort(), ["two-sum", "valid-anagram"]);
  assert.strictEqual(Core.solvedTodaySlugs({ ...base, revealed: { subsets: 1 }, countRevealed: true }).length, 3);
});

test("attempt quality falls with hints and is zero when revealed", () => {
  const now = Date.now();
  assert.strictEqual(Core.attemptQuality({ solvedAt: now, hints: 0 }, now), 1);
  assert.ok(Math.abs(Core.attemptQuality({ solvedAt: now, hints: 2 }, now) - 0.76) < 1e-9);
  assert.strictEqual(Core.attemptQuality({ solvedAt: now, hints: 5, revealed: true }, now), 0);
  assert.strictEqual(Core.attemptQuality({ startedAt: now - 1000 }, now), null);
  assert.strictEqual(Core.attemptQuality({ startedAt: now - 2 * Core.DAY_MS }, now), 0.15);
});

test("strengths blend LeetCode history with practice", () => {
  const now = Date.now();
  const tagCounts = { "dynamic-programming": 30, "two-pointers": 0, "array": 120 };
  const attempts = {
    "3sum": { topics: ["two-pointers"], startedAt: now - 10, solvedAt: now, hints: 0 },
    "valid-palindrome": { topics: ["two-pointers"], startedAt: now - 20, solvedAt: now, hints: 0 },
    "container-with-most-water": { topics: ["two-pointers"], startedAt: now - 30, solvedAt: now, hints: 0 },
    "coin-change": { topics: ["dp-1d"], startedAt: now - 5, revealed: true, hints: 5 }
  };
  const s = Object.fromEntries(Core.topicStrengths(tagCounts, attempts, now).map((t) => [t.id, t]));
  assert.strictEqual(s["arrays-hashing"].strength, 1);
  assert.strictEqual(s["two-pointers"].history, 0);
  assert.ok(s["two-pointers"].strength > 0.6, "three clean solves lift a topic with no history");
  assert.ok(s["dp-1d"].strength < 1, "revealed solution pulls a strong history down");
  assert.strictEqual(s["tries"].strength, 0);
  // No history and no attempts: unknown, neutral.
  const blank = Core.topicStrengths({}, {}, now);
  assert.ok(blank.every((t) => t.strength === 0.5 && !t.known));
});

test("assessment picks one problem per uncovered topic, least-practiced first", () => {
  const strengths = Core.topicStrengths({ "array": 100, "two-pointers": 15, "trie": 0 }, {});
  const assessment = { startedAt: 0 };
  const picks = Core.pickDaily({ strengths, assessment, count: 2 });
  assert.strictEqual(picks.length, 2);
  assert.notStrictEqual(picks[0].topicId, picks[1].topicId);
  assert.ok(picks.every((p) => p.reason === "Assessment"));
  assert.ok(!picks.some((p) => p.topicId === "arrays-hashing" || p.topicId === "two-pointers"));
  // Topic with zero history starts at Easy when it has one, else Medium.
  for (const p of picks) assert.ok(["Easy", "Medium"].includes(p.difficulty));
});

test("after assessment, picks target the weakest topics at a fitting difficulty", () => {
  const tagCounts = {};
  for (const t of TOPICS) for (const tag of t.tags) tagCounts[tag] = 1000;
  tagCounts["sliding-window"] = 0;
  tagCounts["heap-priority-queue"] = 5; // 50% of target 10 -> Medium
  const strengths = Core.topicStrengths(tagCounts, {});
  const picks = Core.pickDaily({ strengths, assessment: { startedAt: 0, completedAt: 1 }, count: 2 });
  assert.deepStrictEqual(picks.map((p) => p.topicId), ["sliding-window", "heap"]);
  assert.strictEqual(picks[0].difficulty, "Easy");
  assert.strictEqual(picks[1].difficulty, "Medium");
});

test("picks skip solved problems and never repeat", () => {
  const strengths = Core.topicStrengths({}, {});
  const exclude = new Set(["valid-palindrome", "contains-duplicate"]);
  const picks = Core.pickDaily({ strengths, exclude, count: 5 });
  const slugs = picks.map((p) => p.slug);
  assert.strictEqual(new Set(slugs).size, 5);
  assert.ok(!slugs.some((s) => exclude.has(s)));
});

test("assessment coverage needs a scored attempt after the start", () => {
  const now = Date.now();
  const attempts = {
    a: { topics: ["stack"], startedAt: now - 10, solvedAt: now },
    b: { topics: ["trees"], startedAt: now - 10 },               // pending
    c: { topics: ["heap"], startedAt: 5, solvedAt: 6 }           // before start
  };
  const cov = Core.assessmentCoverage(attempts, { startedAt: 100 }, now);
  assert.deepStrictEqual([...cov], ["stack"]);
});

test("every curated problem slug is unique per topic and difficulty is valid", () => {
  for (const t of TOPICS) {
    assert.ok(t.problems.length >= 3, t.id);
    for (const [slug, d] of t.problems) {
      assert.match(slug, /^[a-z0-9-]+$/);
      assert.ok(["Easy", "Medium", "Hard"].includes(d), slug);
    }
  }
  assert.strictEqual(new Set(TOPICS.map((t) => t.id)).size, TOPICS.length);
});

test("problems outside the curated list map to topics by tag", () => {
  assert.deepStrictEqual(Core.topicsForProblem("two-sum", []), ["arrays-hashing"]);
  assert.deepStrictEqual(Core.topicsForProblem("some-new-problem", ["trie", "string"]), ["tries"]);
});

test("warm-up ramp: 1 Easy + 1 Medium for weeks, second Medium eased in, Hards after day 63", () => {
  const caps = (done) => Core.rampCaps(done, 2);
  const mediums = (done) => caps(done).filter((d) => d === "Medium").length;
  for (let d = 0; d < 35; d++) assert.deepStrictEqual(caps(d), ["Easy", "Medium"], `day ${d + 1}`);
  // Days 36-49: two Mediums one day in four.
  const mid = [];
  for (let d = 35; d < 49; d++) mid.push(mediums(d));
  assert.ok(mid.every((n) => n === 1 || n === 2));
  assert.ok(mid.filter((n) => n === 2).length >= 3 && mid.filter((n) => n === 2).length <= 4, mid.join(""));
  for (let d = 35; d < 48; d++) assert.ok(!(mid[d - 35] === 2 && mid[d - 34] === 2), "never two heavy days in a row");
  // Days 50-63: every other day.
  const late = [];
  for (let d = 49; d < 63; d++) late.push(mediums(d));
  assert.strictEqual(late.filter((n) => n === 2).length, 7, late.join(""));
  assert.strictEqual(caps(63), null); // day 64: normal
  // Never an all-Medium-plus day during the ramp, and never Hard.
  for (let d = 0; d < 63; d++) assert.ok(caps(d).every((c) => c === "Easy" || c === "Medium"));
  // One a day: a Medium every other day.
  const one = [];
  for (let d = 0; d < 10; d++) one.push(Core.rampCaps(d, 1)[0]);
  assert.strictEqual(one.filter((c) => c === "Medium").length, 5);
  assert.ok(Core.rampGentle(0) && Core.rampGentle(13) && !Core.rampGentle(14));
  assert.match(Core.rampStage(0).label, /day 1 of 63: 1 Easy \+ 1 easier Medium/);
  assert.strictEqual(Core.rampStage(63), null);
});

test("gentle ramp slots take the most accepted next Medium among the weakest topics", () => {
  const strengths = Core.topicStrengths({}, {});
  const done = { startedAt: 0, completedAt: 1 };
  const ordered = strengths.slice().sort((a, b) => a.strength - b.strength);
  const byId = Object.fromEntries(TOPICS.map((t) => [t.id, t]));
  const nextMedium = (id) => byId[id].problems.find((p) => p[1] === "Medium")[0];
  const third = ordered[2].id;
  const sixth = ordered[5].id; // ordered[0] gets the Easy, so the 4 weakest left are 1-4
  const acRates = Object.fromEntries(ordered.map((s) => [nextMedium(s.id), 40]));
  acRates[nextMedium(third)] = 70;
  acRates[nextMedium(sixth)] = 95; // outside the 4 weakest left: not considered
  const [easy, med] = Core.pickDaily({ strengths, assessment: done, count: 2, caps: ["Easy", "Medium"], gentle: true, acRates });
  assert.strictEqual(easy.difficulty, "Easy");
  assert.strictEqual(med.difficulty, "Medium");
  assert.strictEqual(med.slug, nextMedium(third));
  assert.match(med.reason, /easier Medium/);
  // No rates (offline): the weakest unused topic's first Medium, like before.
  const [, plain] = Core.pickDaily({ strengths, assessment: done, count: 2, caps: ["Easy", "Medium"], gentle: true });
  assert.strictEqual(plain.slug, nextMedium(ordered.find((s) => s.id !== easy.topicId).id));
  assert.ok(Core.nextMediums().includes("group-anagrams"));
});

test("ramp caps keep picks at or below the allowed difficulty", () => {
  const tagCounts = {};
  for (const t of TOPICS) for (const tag of t.tags) tagCounts[tag] = 1000; // strong everywhere -> would pick Hard
  const strengths = Core.topicStrengths(tagCounts, {});
  const done = { startedAt: 0, completedAt: 1 };
  assert.deepStrictEqual(Core.pickDaily({ strengths, assessment: done, count: 2, caps: ["Easy", "Easy"] }).map((p) => p.difficulty), ["Easy", "Easy"]);
  assert.deepStrictEqual(Core.pickDaily({ strengths, assessment: done, count: 2, caps: ["Easy", "Medium"] }).map((p) => p.difficulty), ["Easy", "Medium"]);
  assert.ok(Core.pickDaily({ strengths, assessment: done, count: 2 }).some((p) => p.difficulty === "Hard"));
  // Assessment picks follow the caps too.
  const fresh = Core.pickDaily({ strengths: Core.topicStrengths({}, {}), assessment: { startedAt: 0 }, count: 2, caps: ["Easy", "Easy"] });
  assert.ok(fresh.every((p) => p.difficulty === "Easy" && p.reason === "Assessment"));
});

test("when every Easy is used up, the ramp steps up one level instead of skipping", () => {
  const strengths = Core.topicStrengths({}, {});
  const allEasy = new Set(TOPICS.flatMap((t) => t.problems.filter((p) => p[1] === "Easy").map((p) => p[0])));
  const picks = Core.pickDaily({ strengths, exclude: allEasy, count: 2, caps: ["Easy", "Easy"] });
  assert.deepStrictEqual(picks.map((p) => p.difficulty), ["Medium", "Medium"]);
});

test("a Medium ramp slot moves to the next weak topic instead of giving an Easy", () => {
  const strengths = Core.topicStrengths({}, {});
  const done = { startedAt: 0, completedAt: 1 };
  const weakest = strengths.slice().sort((a, b) => a.strength - b.strength)[0].id;
  const topic = TOPICS.find((t) => t.id === weakest);
  // The weakest topic's Mediums are all solved already; its Easys are not.
  const exclude = new Set(topic.problems.filter((p) => p[1] === "Medium").map((p) => p[0]));
  const [pick] = Core.pickDaily({ strengths, assessment: done, exclude, count: 1, caps: ["Medium"] });
  assert.strictEqual(pick.difficulty, "Medium");
  assert.notStrictEqual(pick.topicId, weakest);
});

test("a Medium ramp slot falls back to Easy only when no Medium is left anywhere", () => {
  const strengths = Core.topicStrengths({}, {});
  const done = { startedAt: 0, completedAt: 1 };
  const noMediumOrHard = new Set(TOPICS.flatMap((t) => t.problems.filter((p) => p[1] !== "Easy").map((p) => p[0])));
  const picks = Core.pickDaily({ strengths, assessment: done, exclude: noMediumOrHard, count: 1, caps: ["Medium"] });
  assert.deepStrictEqual(picks.map((p) => p.difficulty), ["Easy"]);
});

test("weekday schedule picks the task type, falling back to LeetCode", () => {
  const tue = new Date(2026, 9, 13, 9).getTime(); // a Tuesday
  assert.strictEqual(Core.taskTypeFor(tue, Core.DEFAULT_SETTINGS.schedule), "design");
  assert.strictEqual(Core.taskTypeFor(new Date(2026, 9, 17, 9).getTime(), Core.DEFAULT_SETTINGS.schedule), "behavioral");
  assert.strictEqual(Core.taskTypeFor(tue, ["x", "x", "nonsense", "x", "x", "x", "x"]), "leetcode");
});

test("next lesson: first undone, low scores come back for review, then oldest", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const now = new Date(2026, 9, 14).getTime();
  const day = 864e5;
  assert.deepStrictEqual(Core.nextItem(items, {}, now), { item: items[0], review: false });
  const log = { a: [{ ts: now - 2 * day, score: 0.4 }] };
  assert.strictEqual(Core.nextItem(items, log, now, 7).item.id, "b", "too soon to review a");
  assert.deepStrictEqual(Core.nextItem(items, log, now + 6 * day, 7), { item: items[0], review: true });
  const all = { a: [{ ts: now - 3 * day, score: 0.9 }], b: [{ ts: now - 5 * day, score: 0.8 }], c: [{ ts: now - day, score: 1 }] };
  assert.deepStrictEqual(Core.nextItem(items, all, now), { item: items[1], review: true });
});

test("failed behavioral question doesn't come back every week", () => {
  const B = require("../lib/curriculum.js").BEHAVIORAL;
  const week = 7 * 864e5;
  let now = new Date(2026, 10, 29, 9).getTime(); // a Sunday
  const log = {};
  const seen = [];
  for (let i = 0; i < 9; i++) {
    const { item } = Core.nextBehavioral(log, now);
    seen.push(item.id);
    // Fails the first question every time, passes the rest.
    (log[item.id] ||= []).push({ ts: now, score: item.id === B[0].id ? 0.4 : 0.8 });
    now += week;
  }
  for (let i = 1; i < seen.length; i++) assert.notStrictEqual(seen[i], seen[i - 1], `week ${i + 1} repeats ${seen[i]}`);
  assert.deepStrictEqual(seen.slice(0, 4), [B[0].id, B[1].id, B[2].id, B[0].id], "comes back after 2 new questions");
  assert.strictEqual(seen.filter((id) => id === B[0].id).length, 3);
});

test("failed system design lesson: new lessons for two weeks, then it comes back", () => {
  const L = require("../lib/curriculum.js").DESIGN_LESSONS;
  const day = 864e5;
  const tue = new Date(2026, 10, 3, 21).getTime(); // failed late on a Tuesday evening
  const log = { [L[0].id]: [{ ts: tue, score: 0.3 }] };
  const thu = new Date(2026, 10, 5, 9).getTime();
  assert.deepStrictEqual(Core.nextLesson(log, thu), { item: L[1], review: false }, "moves on to a new lesson");
  const nextTue = new Date(2026, 10, 10, 9).getTime();
  assert.strictEqual(Core.nextLesson(log, nextTue).item.id, L[1].id, "not back after one week");
  // Two weeks later on the same weekday, even earlier in the day than the fail.
  const twoWeeks = new Date(2026, 10, 17, 8).getTime();
  assert.deepStrictEqual(Core.nextLesson(log, twoWeeks), { item: L[0], review: true });
  assert.strictEqual(Core.LESSON_REVIEW_DAYS, 14);
  // Failing the review again pushes it out another two weeks.
  const again = { [L[0].id]: [{ ts: tue, score: 0.3 }, { ts: twoWeeks, score: 0.4 }] };
  assert.strictEqual(Core.nextLesson(again, twoWeeks + 2 * day).item.id, L[1].id);
});

test("streaks: today not done yet keeps the current streak", () => {
  const now = new Date(2026, 9, 14, 12).getTime();
  const days = { "2026-10-10": "leetcode", "2026-10-11": "design", "2026-10-12": true, "2026-10-13": "leetcode", "2026-10-01": "leetcode", "2026-10-02": true };
  assert.deepStrictEqual(Core.streaks(days, now), { current: 4, longest: 4 });
  assert.deepStrictEqual(Core.streaks({ ...days, "2026-10-14": "behavioral" }, now), { current: 5, longest: 5 });
  assert.strictEqual(Core.streaks(days, new Date(2026, 9, 16).getTime()).current, 0);
});

test("stats: calendar, weekly totals and per-type summaries", () => {
  const now = new Date(2026, 9, 14, 18).getTime();
  const at = (d, h = 10) => new Date(2026, 9, d, h).getTime();
  const st = Core.computeStats({
    now,
    solveLog: {
      "two-sum": { ts: at(14), title: "Two Sum", difficulty: "Easy", topics: ["arrays-hashing"], hints: 0 },
      "3sum": { ts: at(12), title: "3Sum", difficulty: "Medium", topics: ["two-pointers"], hints: 2 },
      "subsets": { ts: at(12, 20), title: "Subsets", difficulty: "Medium", topics: ["backtracking"], revealed: true }
    },
    lessonLog: { caching: [{ ts: at(13), score: 0.5 }, { ts: at(14), score: 0.9 }] },
    behavioralLog: { failure: [{ ts: at(11), score: 0.7 }] },
    practiceDays: { "2026-10-11": "behavioral", "2026-10-12": "leetcode", "2026-10-13": "design", "2026-10-14": "leetcode" }
  });
  assert.strictEqual(st.calendar.length % 7, 4, "26 weeks ending on Wednesday");
  assert.strictEqual(st.calendar[0].date, "2026-04-19");
  const today = st.calendar[st.calendar.length - 1];
  assert.deepStrictEqual(today, { date: "2026-10-14", leetcode: 1, design: 1, behavioral: 0, total: 2, goalMet: true });
  assert.strictEqual(st.weekly.length, 12);
  assert.deepStrictEqual(st.weekly[11], { weekStart: "2026-10-11", leetcode: 3, design: 2, behavioral: 1 });
  assert.strictEqual(st.activity[0].title, "Two Sum");
  assert.strictEqual(st.activity.find((a) => a.type === "behavioral").title, "Tell me about a time you failed.");
  assert.deepStrictEqual({ current: st.current, longest: st.longest }, { current: 4, longest: 4 });
  const t = st.totals;
  assert.deepStrictEqual(t.byDifficulty, { Easy: 1, Medium: 2, Hard: 0 });
  assert.strictEqual(t.byTopic["two-pointers"], 1);
  assert.strictEqual(t.noHintRate, 1 / 3);
  assert.strictEqual(t.lessons, 1);
  assert.strictEqual(t.avgLessonScore, 0.7);
  assert.strictEqual(t.avgBehavioralScore, 0.7);
  assert.strictEqual(t.goalDays, 4);
  assert.strictEqual(t.last30, 4);
});

test("SQL problems: study-plan order, tagged as SQL, skipped once solved", () => {
  assert.strictEqual(Core.taskTypeFor(new Date(2026, 9, 16, 9).getTime(), Core.DEFAULT_SETTINGS.schedule), "sql");
  const first = Core.nextSqlPick(new Set());
  assert.deepStrictEqual(first, { slug: "recyclable-and-low-fat-products", difficulty: "Easy", topicId: "sql", topicName: "SQL & Databases", reason: "Select" });
  assert.strictEqual(Core.nextSqlPick(new Set([first.slug])).slug, "find-customer-referee");
  assert.deepStrictEqual(Core.topicsForProblem("big-countries"), ["sql"]);
  assert.deepStrictEqual(Core.topicsForProblem("some-other-sql", ["database"]), ["sql"]);
  assert.ok(Core.isSqlProblem("second-highest-salary") && !Core.isSqlProblem("two-sum"));
  const { SQL_PROBLEMS } = require("../lib/curriculum.js");
  assert.strictEqual(SQL_PROBLEMS.length, 50);
  assert.strictEqual(new Set(SQL_PROBLEMS.map((p) => p.slug)).size, 50);
});

test("every system design lesson has a fixed interactive quiz", () => {
  const L = require("../lib/curriculum.js").DESIGN_LESSONS;
  const { LESSON_QUIZZES } = require("../lib/quizzes.js");
  const Quiz = require("../lib/quiz.js");
  assert.deepStrictEqual(Object.keys(LESSON_QUIZZES).sort(), L.map((l) => l.id).sort());
  for (const l of L) {
    const raw = LESSON_QUIZZES[l.id];
    const qs = Quiz.normalizeAll(raw);
    assert.strictEqual(qs.length, raw.length, `${l.id}: every question is valid`);
    const ai = qs.filter(Quiz.isAiGraded).length;
    assert.ok(ai >= 1 && ai <= 2, `${l.id}: 1-2 written or design questions`);
    assert.ok(qs.length - ai >= 3, `${l.id}: at least 3 checked right away`);
    assert.ok(qs.some((q) => q.type === "mc"), `${l.id}: has multiple choice`);
    assert.ok(qs.some((q) => ["order", "match", "fill", "estimate"].includes(q.type)), `${l.id}: has an interactive question`);
  }
});

test("lesson prompt carries the fixed quiz and asks for Markdown only", () => {
  const P = require("../lib/prompts.js");
  const p = P.lessonPrompt({ lesson: { title: "Caching", points: "TTLs" }, questions: ["A?", "B?"], review: true });
  assert.match(p, /"Caching"/);
  assert.match(p, /review/);
  assert.match(p, /1\. A\?\n2\. B\?/);
  assert.match(p, /only the lesson in Markdown/);
});

test("the day rolls over at 5 AM, not midnight", () => {
  assert.strictEqual(Core.getDayStartHour(), 5);
  const late = new Date(2026, 10, 19, 4, 59).getTime(); // Thu 4:59 AM
  const early = new Date(2026, 10, 19, 5, 0).getTime(); // Thu 5:00 AM
  assert.strictEqual(Core.dateKey(late), "2026-11-18");
  assert.strictEqual(Core.dateKey(early), "2026-11-19");
  assert.strictEqual(Core.weekday(late), 3, "still Wednesday");
  assert.strictEqual(Core.taskTypeFor(late, ["a", "b", "design", "leetcode", "x", "x", "x"]), "leetcode");
  assert.strictEqual(Core.startOfDay(late), new Date(2026, 10, 18, 5).getTime());
  assert.strictEqual(Core.startOfDay(early), early);
  assert.strictEqual(Core.nextDayStart(late), early);
  // A solve at 1 AM counts for the day before.
  const solved = Core.solvedTodaySlugs({ localAccepts: { "two-sum": new Date(2026, 10, 19, 1).getTime() }, now: late });
  assert.deepStrictEqual(solved, ["two-sum"]);
  assert.deepStrictEqual(Core.solvedTodaySlugs({ localAccepts: { "two-sum": new Date(2026, 10, 19, 1).getTime() }, now: early }), []);
  // Streaks follow the shifted day.
  assert.deepStrictEqual(Core.streaks({ "2026-11-17": "leetcode" }, late), { current: 1, longest: 1 });
});

test("day start hour can be changed and is clamped", () => {
  try {
    assert.strictEqual(Core.setDayStartHour(0), 0);
    assert.strictEqual(Core.dateKey(new Date(2026, 10, 19, 1).getTime()), "2026-11-19");
    assert.strictEqual(Core.setDayStartHour("nonsense"), 5);
    assert.strictEqual(Core.setDayStartHour(30), 5);
    assert.strictEqual(Core.setDayStartHour(23), 23);
    assert.strictEqual(Core.dateKey(new Date(2026, 10, 19, 22).getTime()), "2026-11-18");
  } finally {
    Core.setDayStartHour(5);
  }
});

test("every behavioral question has a short fixed scenario", () => {
  const { BEHAVIORAL, BEHAVIORAL_SCENARIOS } = require("../lib/curriculum.js");
  assert.deepStrictEqual(Object.keys(BEHAVIORAL_SCENARIOS).sort(), BEHAVIORAL.map((q) => q.id).sort());
  for (const q of BEHAVIORAL) {
    assert.ok(q.scenario.length > 40 && q.scenario.split(/\s+/).length <= 60, q.id);
  }
});

test("behavioral prompt includes the scenario when there is one", () => {
  const P = require("../lib/prompts.js");
  const p = P.behavioralPrompt({ question: "Q?", tip: "T", scenario: "You broke staging.", answer: "A" });
  assert.match(p, /Practice scenario[^\n]*You broke staging\./);
  assert.doesNotMatch(P.behavioralPrompt({ question: "Q?", tip: "T", answer: "A" }), /scenario|\n\n\n/);
});
