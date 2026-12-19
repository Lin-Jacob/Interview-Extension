// Pure logic shared by the background page, extension pages, and tests:
// dates, site matching, daily progress, topic strength scoring, and daily picks.
(function (root) {
  const NODE = typeof module !== "undefined" && module.exports;
  const TOPICS = NODE ? require("./topics.js").TOPICS : root.TOPICS;
  const { DESIGN_LESSONS, BEHAVIORAL, SQL_PROBLEMS } = NODE ? require("./curriculum.js") : root;
  const SQL_SLUGS = new Set(SQL_PROBLEMS.map((p) => p.slug));
  const SQL_TOPIC = { id: "sql", name: "SQL & Databases" };

  const DAY_MS = 24 * 60 * 60 * 1000;
  const DIFFICULTY_ORDER = ["Easy", "Medium", "Hard"];

  const DEFAULT_SETTINGS = {
    username: "",
    // "claudecode": ask Claude Code on this computer through the native bridge;
    // "claudeai": open claude.ai with a ready prompt; "api": call the API with apiKey
    helpMode: "claudecode",
    // Which AI tool the bridge runs in "claudecode" mode: "claude" (Claude Code,
    // a Claude plan) or "codex" (OpenAI's Codex CLI, a ChatGPT plan).
    aiTool: "claude",
    apiKey: "",
    model: "claude-opus-5-5",
    dailyGoal: 1,
    dayStartHour: 5, // the day (task, goal, streak, blocking) rolls over at 5 AM
    mixedReviewEvery: 4, // every Nth system design day is a mixed review of past lessons (0 = never)
    // What today's task is, by weekday (0 = Sunday): LeetCode, a system design
    // lesson with a quiz, or a behavioral / communication question.
    schedule: ["leetcode", "leetcode", "design", "leetcode", "design", "sql", "behavioral"],
    hintsBeforeSolution: 5,
    countRevealedSolutions: false,
    rampUp: true, // start Easy and slowly add harder problems (see rampCaps)
    // Practice with friends: your first name, the password the dashboard's host
    // made for you, and its address (see server/). Blank means stats stay here.
    shareName: "",
    sharePassword: "",
    shareUrl: "",
    autocomplete: true, // suggestions while typing in LeetCode's editor (content/autocomplete.js)
    blockedSites: [
      "youtube.com", "reddit.com", "twitter.com", "x.com", "instagram.com",
      "facebook.com", "tiktok.com", "twitch.tv", "netflix.com"
    ],
    // Closed on the computer by the bridge's game blocker (native/gameguard.js)
    // until today's task is done. Entries with a slash match a folder in the
    // program's path; others match the program name.
    blockGames: true,
    blockedGames: [
      "steam.exe", "EpicGamesLauncher.exe", "RiotClientServices.exe", "LeagueClient.exe", "VALORANT.exe",
      "\\steamapps\\common\\", "\\Epic Games\\", "\\Riot Games\\"
    ]
  };

  function pad(n) { return String(n).padStart(2, "0"); }

  // The practice day starts at this local hour, not midnight (Jacob's ask: 5 AM).
  // Before then it is still the previous day: same task, goal, streak and
  // blocking. Set from settings.dayStartHour by the background page.
  let dayStartHour = DEFAULT_SETTINGS.dayStartHour;
  function clampHour(h) {
    const n = Math.floor(Number(h));
    return Number.isFinite(n) && n >= 0 && n <= 23 ? n : DEFAULT_SETTINGS.dayStartHour;
  }
  function setDayStartHour(h) { dayStartHour = clampHour(h); return dayStartHour; }
  function getDayStartHour() { return dayStartHour; }

  // Local calendar date (at noon) of the practice day that `now` falls in.
  function practiceDate(now = Date.now()) {
    const d = new Date(now);
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
    if (d.getHours() < dayStartHour) day.setDate(day.getDate() - 1);
    return day;
  }

  function dateKey(now = Date.now()) {
    const d = practiceDate(now);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // 0 = Sunday, for the practice day `now` falls in.
  function weekday(now = Date.now()) { return practiceDate(now).getDay(); }

  // When the current practice day began (dayStartHour local time).
  function startOfDay(now = Date.now()) {
    const d = practiceDate(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), dayStartHour).getTime();
  }

  // When the next practice day begins.
  function nextDayStart(now = Date.now()) {
    const d = practiceDate(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, dayStartHour).getTime();
  }

  // "https://www.YouTube.com/watch" -> "youtube.com"; "*.reddit.com" -> "reddit.com"
  function normalizeSite(entry) {
    let s = String(entry || "").trim().toLowerCase();
    if (!s || s.startsWith("#")) return "";
    s = s.replace(/^[a-z]+:\/\//, "").replace(/^\*\./, "").replace(/^www\./, "");
    s = s.split(/[/?#:]/)[0];
    return s;
  }

  function parseSiteList(text) {
    const list = Array.isArray(text) ? text : String(text || "").split(/[\n,]+/);
    return [...new Set(list.map(normalizeSite).filter(Boolean))];
  }

  function parseGameList(text) {
    const list = Array.isArray(text) ? text : String(text || "").split(/\r?\n/);
    const seen = new Set();
    return list.map((g) => String(g || "").trim()).filter((g) => g && !seen.has(g.toLowerCase()) && seen.add(g.toLowerCase()));
  }

  function isBlockedUrl(url, sites) {
    let u;
    try { u = new URL(url); } catch { return false; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host === "leetcode.com" || host.endsWith(".leetcode.com")) return false;
    return sites.some((d) => host === d || host.endsWith("." + d));
  }

  // Slugs that count toward today's goal. Sources: LeetCode's accepted list
  // (timestamps in seconds) and accepts the content script saw directly (ms).
  function solvedTodaySlugs({ acList = [], localAccepts = {}, revealed = {}, countRevealed = false, now = Date.now() }) {
    const start = startOfDay(now);
    const slugs = new Set();
    for (const s of acList) {
      if (Number(s.timestamp) * 1000 >= start) slugs.add(s.titleSlug);
    }
    for (const [slug, ts] of Object.entries(localAccepts)) {
      if (ts >= start) slugs.add(slug);
    }
    if (!countRevealed) {
      for (const slug of Object.keys(revealed)) slugs.delete(slug);
    }
    return [...slugs];
  }

  const SLUG_TOPIC = {};
  for (const t of TOPICS) for (const [slug] of t.problems) (SLUG_TOPIC[slug] ||= []).push(t.id);

  function topicsForProblem(slug, tagSlugs = []) {
    if (SQL_SLUGS.has(slug) || tagSlugs.includes("database")) return [SQL_TOPIC.id];
    if (SLUG_TOPIC[slug]) return SLUG_TOPIC[slug].slice(0, 1);
    const ids = TOPICS.filter((t) => t.tags.some((tag) => tagSlugs.includes(tag))).map((t) => t.id);
    return [...new Set(ids)];
  }

  // 0..1 score for one attempt. Pending attempts don't score until a day has passed.
  function attemptQuality(a, now = Date.now()) {
    if (a.revealed) return 0;
    const helpUsed = (a.hints || 0) + 0.5 * (a.questions || 0);
    if (a.solvedAt) return Math.max(0.2, 1 - 0.12 * helpUsed);
    if (now - (a.startedAt || now) > DAY_MS) return 0.15;
    return null;
  }

  // tagCounts: { tagSlug: problemsSolved } from LeetCode. attempts: { slug: attempt }.
  function topicStrengths(tagCounts = {}, attempts = {}, now = Date.now()) {
    const hasHistory = Object.keys(tagCounts).length > 0;
    const all = Object.values(attempts);
    return TOPICS.map((t) => {
      const solved = Math.max(0, ...t.tags.map((tag) => tagCounts[tag] || 0));
      const history = hasHistory ? Math.min(1, solved / t.target) : null;
      const scored = all
        .filter((a) => (a.topics || []).includes(t.id))
        .map((a) => ({ a, q: attemptQuality(a, now) }))
        .filter((x) => x.q !== null)
        .sort((x, y) => (y.a.startedAt || 0) - (x.a.startedAt || 0))
        .slice(0, 6);
      const practice = scored.length ? scored.reduce((s, x) => s + x.q, 0) / scored.length : null;
      let strength;
      if (practice === null) strength = history === null ? 0.5 : history;
      else if (history === null) strength = practice;
      else {
        const w = Math.min(1, scored.length / 3) * 0.7;
        strength = (1 - w) * history + w * practice;
      }
      return {
        id: t.id, name: t.name, solvedOnLeetCode: hasHistory ? solved : null,
        history, practice, attemptsScored: scored.length,
        strength: Math.round(strength * 100) / 100,
        known: history !== null || practice !== null
      };
    });
  }

  function assessmentCoverage(attempts = {}, assessment, now = Date.now()) {
    const covered = new Set();
    if (!assessment) return covered;
    for (const a of Object.values(attempts)) {
      if ((a.startedAt || 0) < assessment.startedAt) continue;
      if (attemptQuality(a, now) === null) continue;
      for (const id of a.topics || []) covered.add(id);
    }
    return covered;
  }

  function targetDifficulty(strength) {
    if (strength < 0.35) return "Easy";
    if (strength < 0.7) return "Medium";
    return "Hard";
  }

  // Picks the problem in a topic closest to the wanted difficulty, skipping done
  // ones and anything harder than `cap` when a cap is given.
  function pickProblem(topic, wanted, exclude, cap = null) {
    const ci = cap ? DIFFICULTY_ORDER.indexOf(cap) : 2;
    const open = topic.problems.filter(([slug, d]) => !exclude.has(slug) && DIFFICULTY_ORDER.indexOf(d) <= ci);
    if (!open.length) return null;
    const wi = DIFFICULTY_ORDER.indexOf(wanted);
    open.sort((a, b) =>
      Math.abs(DIFFICULTY_ORDER.indexOf(a[1]) - wi) - Math.abs(DIFFICULTY_ORDER.indexOf(b[1]) - wi));
    return { slug: open[0][0], difficulty: open[0][1] };
  }

  // Warm-up ramp. Given how many LeetCode days the goal has been met since the
  // ramp started, returns the hardest difficulty allowed for each of today's
  // picks, or null once the ramp is over. The share of Medium picks grows
  // slowly (Jacob found two Mediums a day too much, so most of the ramp is one
  // Easy plus one Medium on a two-problem day):
  //   days 1-14:  50%, and the Mediums are the easier ones (see rampGentle)
  //   days 15-35: 50%, any Medium
  //   days 36-49: 62.5% (two Mediums one day in four)
  //   days 50-63: 75% (two Mediums every other day)
  //   day 64+:    no cap, normal difficulty (Hards can appear)
  // Mediums are spread evenly across days, so with one problem a day a 50%
  // share means a Medium every other day.
  const RAMP_DAYS = 63;
  const GENTLE_DAYS = 14;
  function mediumShare(day) {
    if (day <= 35) return 0.5;
    if (day <= 49) return 0.625;
    return 0.75;
  }
  function rampCaps(daysDone, count) {
    const day = daysDone + 1;
    if (day > RAMP_DAYS) return null;
    const share = mediumShare(day);
    // Mediums owed by the end of today minus those owed by the end of yesterday.
    const owed = (d) => Math.floor(d * count * share + 1e-9);
    const prev = day > 1 ? Math.floor((day - 1) * count * mediumShare(day - 1) + 1e-9) : 0;
    const nMedium = Math.max(0, Math.min(count, owed(day) - Math.max(prev, owed(day - 1))));
    return Array.from({ length: count }, (_, i) => (i >= count - nMedium ? "Medium" : "Easy"));
  }
  // Early in the ramp, Medium picks are the easier Mediums: the most accepted
  // of the next Mediums in the weakest few topics.
  function rampGentle(daysDone) {
    return daysDone + 1 <= GENTLE_DAYS;
  }

  function rampStage(daysDone) {
    const day = daysDone + 1;
    const of = `Warm-up day ${day} of ${RAMP_DAYS}`;
    if (day <= GENTLE_DAYS) return { day, label: `${of}: 1 Easy + 1 easier Medium (any Medium from day ${GENTLE_DAYS + 1})` };
    if (day <= 35) return { day, label: `${of}: 1 Easy + 1 Medium (2 Mediums now and then from day 36)` };
    if (day <= 49) return { day, label: `${of}: mostly 1 Easy + 1 Medium, 2 Mediums one day in four` };
    if (day <= RAMP_DAYS) return { day, label: `${of}: 2 Mediums every other day (Hards start after day ${RAMP_DAYS})` };
    return null;
  }

  // Each topic's next open Medium (ladder order, so the easiest first). The
  // background looks up their acceptance rates for gentle ramp slots.
  function nextMediums(exclude = new Set()) {
    const out = [];
    for (const t of TOPICS) {
      const p = t.problems.find(([slug, d]) => d === "Medium" && !exclude.has(slug));
      if (p) out.push(p[0]);
    }
    return out;
  }
  const GENTLE_TOPICS = 4;

  // ---------- daily rotation ----------

  const TASK_TYPES = ["leetcode", "sql", "design", "behavioral"];
  // LeetCode and SQL days are both solved on leetcode.com.
  const isCodingType = (t) => t === "leetcode" || t === "sql";
  const isSqlProblem = (slug) => SQL_SLUGS.has(slug);

  // Next SQL problem in study-plan order that isn't excluded.
  function nextSqlPick(exclude = new Set()) {
    const p = SQL_PROBLEMS.find((x) => !exclude.has(x.slug));
    return p ? { slug: p.slug, difficulty: p.difficulty, topicId: SQL_TOPIC.id, topicName: SQL_TOPIC.name, reason: p.group } : null;
  }
  function taskTypeFor(now, schedule) {
    const t = (schedule || DEFAULT_SETTINGS.schedule)[weekday(now)];
    return TASK_TYPES.includes(t) ? t : "leetcode";
  }

  // Next item from an ordered list. Items scored below 60% come back for review
  // `reviewDays` calendar days later (so a Tuesday fail returns on a Tuesday);
  // until then the next new item is given instead. Otherwise the first
  // never-done item; once everything is done, the least recently practiced one.
  // `between` also makes a failed item wait until that many other items have
  // been done since its last try, so a weekly task doesn't repeat every week.
  function nextItem(items, log = {}, now = Date.now(), reviewDays = 7, { between = 0 } = {}) {
    const last = (id) => (log[id] && log[id].length ? log[id][log[id].length - 1] : null);
    const today = dateKey(now);
    const doneSince = (id, ts) => items.filter((it) => it.id !== id && (log[it.id] || []).some((e) => e.ts > ts)).length;
    const review = items.find((it) => {
      const l = last(it.id);
      return l && l.score < 0.6 && addDays(dateKey(l.ts), reviewDays) <= today && doneSince(it.id, l.ts) >= between;
    });
    if (review) return { item: review, review: true };
    const fresh = items.find((it) => !last(it.id));
    if (fresh) return { item: fresh, review: false };
    const oldest = items.slice().sort((a, b) => last(a.id).ts - last(b.id).ts)[0];
    return { item: oldest, review: true };
  }
  // Failed system design lessons come back two weeks later (Jacob's ask).
  const LESSON_REVIEW_DAYS = 14;
  // Mixed review days are logged under this id in lessonLog, with the lessons they covered.
  const MIXED_ID = "mixed";
  const MIXED_REVIEW = { id: MIXED_ID, title: "Mixed review", points: "a recap and quiz that mix several lessons you studied before" };

  // The 2-3 past lessons a mixed review covers: lowest last score first, then
  // the ones studied longest ago, leaving out anything done in the last 3 days.
  function mixedReviewLessons(log = {}, now = Date.now(), count = 3) {
    const recent = addDays(dateKey(now), -3);
    const studied = DESIGN_LESSONS.filter((l) => (log[l.id] || []).length).map((l) => ({ id: l.id, last: log[l.id][log[l.id].length - 1] }));
    const pool = studied.filter((x) => dateKey(x.last.ts) <= recent);
    const pick = (pool.length >= 2 ? pool : studied).sort((a, b) => (a.last.score - b.last.score) || (a.last.ts - b.last.ts));
    return pick.slice(0, count).map((x) => x.id);
  }

  // Whether today's design task should be a mixed review: every Nth graded
  // design day since the last one, once at least 3 lessons are done.
  function mixedReviewDue(log = {}, every = DEFAULT_SETTINGS.mixedReviewEvery) {
    const n = Number(every);
    if (!(n >= 2)) return false;
    const studied = DESIGN_LESSONS.filter((l) => (log[l.id] || []).length).length;
    if (studied < 3) return false;
    const mixed = log[MIXED_ID] || [];
    const since = mixed.length ? mixed[mixed.length - 1].ts : 0;
    const days = new Set();
    for (const [id, entries] of Object.entries(log)) {
      if (id === MIXED_ID) continue;
      for (const e of entries) if (e.ts > since) days.add(dateKey(e.ts));
    }
    return days.size >= n - 1;
  }

  function nextLesson(log = {}, now = Date.now(), { mixedEvery } = {}) {
    if (mixedEvery !== undefined && mixedReviewDue(log, mixedEvery)) {
      const ids = mixedReviewLessons(log, now);
      if (ids.length >= 2) return { item: MIXED_REVIEW, review: true, mixed: ids };
    }
    return nextItem(DESIGN_LESSONS, log, now, LESSON_REVIEW_DAYS);
  }
  // Behavioral is one day a week, so a failed question waits for 2 new ones
  // in between (it came back every week until passed, Jacob 2026-12-19).
  const BEHAVIORAL_REVIEW_BETWEEN = 2;
  const nextBehavioral = (log, now) => nextItem(BEHAVIORAL, log, now, 5, { between: BEHAVIORAL_REVIEW_BETWEEN });

  // ---------- statistics ----------

  function addDays(key, n) {
    const [y, m, d] = key.split("-").map(Number);
    const t = new Date(y, m - 1, d + n);
    return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  }

  // Current and longest run of consecutive goal days. Today not being done yet
  // doesn't break the current streak.
  function streaks(practiceDays = {}, now = Date.now()) {
    const days = Object.keys(practiceDays).filter((d) => practiceDays[d]).sort();
    let longest = 0;
    let run = 0;
    let prev = null;
    for (const d of days) {
      run = prev && addDays(prev, 1) === d ? run + 1 : 1;
      longest = Math.max(longest, run);
      prev = d;
    }
    const today = dateKey(now);
    let cursor = practiceDays[today] ? today : addDays(today, -1);
    let current = 0;
    while (practiceDays[cursor]) { current++; cursor = addDays(cursor, -1); }
    return { current, longest };
  }

  // Everything the stats page shows, from the stored logs.
  //   solveLog:      { slug: { ts, title, difficulty, topics, hints, revealed } }
  //   lessonLog:     { lessonId: [{ ts, score }] }
  //   behavioralLog: { questionId: [{ ts, score }] }
  function computeStats({ solveLog = {}, lessonLog = {}, behavioralLog = {}, practiceDays = {}, now = Date.now(), weeks = 26 }) {
    const activity = [];
    for (const [slug, e] of Object.entries(solveLog)) {
      activity.push({ type: "leetcode", ts: e.ts, id: slug, title: e.title || slug, difficulty: e.difficulty || "", topics: e.topics || [], hints: e.hints || 0, revealed: !!e.revealed });
    }
    const titleOf = (list, id, field) => (list.find((x) => x.id === id) || {})[field] || id;
    for (const [id, entries] of Object.entries(lessonLog)) {
      for (const e of entries) activity.push({ type: "design", ts: e.ts, id, title: id === MIXED_ID ? MIXED_REVIEW.title : titleOf(DESIGN_LESSONS, id, "title"), score: e.score });
    }
    for (const [id, entries] of Object.entries(behavioralLog)) {
      for (const e of entries) activity.push({ type: "behavioral", ts: e.ts, id, title: titleOf(BEHAVIORAL, id, "question"), score: e.score });
    }
    activity.sort((a, b) => b.ts - a.ts);

    // Calendar: the last `weeks` full weeks ending this week, Sunday first.
    const today = dateKey(now);
    const start = addDays(today, -(weekday(now) + 7 * (weeks - 1)));
    const byDay = {};
    for (const a of activity) {
      const k = dateKey(a.ts);
      if (k >= start) (byDay[k] ||= { leetcode: 0, design: 0, behavioral: 0 })[a.type]++;
    }
    const calendar = [];
    for (let k = start; k <= today; k = addDays(k, 1)) {
      const c = byDay[k] || { leetcode: 0, design: 0, behavioral: 0 };
      calendar.push({ date: k, ...c, total: c.leetcode + c.design + c.behavioral, goalMet: !!practiceDays[k] });
    }

    // Activities per week for the last 12 weeks.
    const weekly = [];
    for (let w = 11; w >= 0; w--) {
      const ws = addDays(today, -(weekday(now) + 7 * w));
      const we = addDays(ws, 6);
      const items = activity.filter((a) => { const k = dateKey(a.ts); return k >= ws && k <= we; });
      weekly.push({ weekStart: ws, leetcode: items.filter((a) => a.type === "leetcode").length, design: items.filter((a) => a.type === "design").length, behavioral: items.filter((a) => a.type === "behavioral").length });
    }

    const solves = activity.filter((a) => a.type === "leetcode");
    const byDifficulty = { Easy: 0, Medium: 0, Hard: 0 };
    for (const a of solves) if (byDifficulty[a.difficulty] !== undefined) byDifficulty[a.difficulty]++;
    const byTopic = {};
    for (const a of solves) for (const t of a.topics) byTopic[t] = (byTopic[t] || 0) + 1;
    const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
    const noHint = solves.filter((a) => !a.hints && !a.revealed).length;
    const lessonScores = activity.filter((a) => a.type === "design").map((a) => a.score);
    const behavioralScores = activity.filter((a) => a.type === "behavioral").map((a) => a.score);
    const goalDays = Object.keys(practiceDays).filter((d) => practiceDays[d]);
    const last30 = goalDays.filter((d) => d > addDays(today, -30)).length;
    return {
      calendar, weekly, activity: activity.slice(0, 100), ...streaks(practiceDays, now),
      totals: {
        solved: solves.length, byDifficulty, byTopic,
        noHintRate: solves.length ? noHint / solves.length : null,
        lessons: new Set(activity.filter((a) => a.type === "design" && a.id !== MIXED_ID).map((a) => a.id)).size,
        lessonsTotal: DESIGN_LESSONS.length,
        avgLessonScore: avg(lessonScores),
        behavioral: behavioralScores.length,
        avgBehavioralScore: avg(behavioralScores),
        goalDays: goalDays.length,
        last30
      }
    };
  }

  // Returns `count` picks. During an assessment, one per uncovered topic (weakest
  // history first); afterwards, the weakest topics by blended strength.
  // `caps` (from rampCaps) limits each pick's difficulty and sets its target.
  // With `gentle` (from rampGentle), a Medium slot takes the most accepted next
  // Medium among the GENTLE_TOPICS weakest topics; `acRates` is { slug: 0-100 }
  // and a slug without a rate ranks below those with one (ties keep weakness order).
  function pickDaily({ strengths, exclude = new Set(), assessment = null, covered = new Set(), count = 2, avoidTopics = [], caps = null, gentle = false, acRates = {} }) {
    const byId = Object.fromEntries(TOPICS.map((t) => [t.id, t]));
    const picks = [];
    const used = new Set(exclude);
    const usedTopics = new Set();
    let ordered;
    const inAssessment = assessment && !assessment.completedAt;
    if (inAssessment) {
      ordered = strengths.filter((s) => !covered.has(s.id))
        .sort((a, b) => (a.history ?? -1) - (b.history ?? -1));
    } else {
      ordered = strengths.slice().sort((a, b) =>
        (a.strength + (avoidTopics.includes(a.id) ? 0.15 : 0)) -
        (b.strength + (avoidTopics.includes(b.id) ? 0.15 : 0)));
    }
    for (let slot = 0; slot < count; slot++) {
      const cap = caps ? caps[slot] : null;
      if (!cap) { fillSlot(null); continue; }
      // A capped slot wants exactly the cap's difficulty: move on to the next
      // weakest topic rather than quietly giving an easier problem because the
      // weakest topic's Mediums are already solved. Only if no topic has one
      // left, take an easier one, then one step harder rather than skip the pick.
      if (gentle && cap === "Medium" && fillGentle()) continue;
      if (!fillSlot(cap, true) && !fillSlot(cap)) {
        fillSlot(DIFFICULTY_ORDER[Math.min(2, DIFFICULTY_ORDER.indexOf(cap) + 1)]);
      }
    }
    function fillGentle() {
      const options = [];
      for (const s of ordered) {
        if (options.length >= GENTLE_TOPICS) break;
        if (usedTopics.has(s.id)) continue;
        const p = byId[s.id].problems.find(([slug, d]) => d === "Medium" && !used.has(slug));
        if (p) options.push({ s, slug: p[0], rate: typeof acRates[p[0]] === "number" ? acRates[p[0]] : -1 });
      }
      if (!options.length) return false;
      const best = options.reduce((a, b) => (b.rate > a.rate ? b : a));
      used.add(best.slug);
      usedTopics.add(best.s.id);
      picks.push({
        slug: best.slug, difficulty: "Medium", topicId: best.s.id, topicName: best.s.name,
        reason: inAssessment ? "Assessment" : `Weak area (${Math.round(best.s.strength * 100)}%), easier Medium`
      });
      return true;
    }
    function fillSlot(cap, exact = false) {
      for (const s of ordered) {
        if (usedTopics.has(s.id)) continue;
        let wanted = inAssessment ? (s.history !== null && s.history < 0.3 ? "Easy" : "Medium") : targetDifficulty(s.strength);
        if (cap) wanted = cap;
        const p = pickProblem(byId[s.id], wanted, used, cap);
        if (!p || (exact && p.difficulty !== cap)) continue;
        used.add(p.slug);
        usedTopics.add(s.id);
        picks.push({
          ...p, topicId: s.id, topicName: s.name,
          reason: inAssessment ? "Assessment" : `Weak area (${Math.round(s.strength * 100)}%)`
        });
        return true;
      }
      return false;
    }
    // Assessment nearly done or topics exhausted: top up from the weakest topics.
    if (picks.length < count && inAssessment) {
      const rest = caps ? caps.slice(picks.length) : null;
      return picks.concat(pickDaily({ strengths, exclude: used, count: count - picks.length, avoidTopics, caps: rest, gentle, acRates }));
    }
    return picks;
  }

  const api = {
    DAY_MS, DEFAULT_SETTINGS, dateKey, startOfDay, nextDayStart, weekday, setDayStartHour, getDayStartHour, normalizeSite, parseSiteList, parseGameList, isBlockedUrl,
    solvedTodaySlugs, topicsForProblem, attemptQuality, topicStrengths, assessmentCoverage,
    targetDifficulty, pickProblem, pickDaily, rampCaps, rampGentle, rampStage, nextMediums, RAMP_DAYS, GENTLE_DAYS,
    TASK_TYPES, isCodingType, isSqlProblem, nextSqlPick, SQL_TOPIC, taskTypeFor, nextItem, nextLesson, LESSON_REVIEW_DAYS, MIXED_ID, MIXED_REVIEW, mixedReviewLessons, mixedReviewDue, nextBehavioral, BEHAVIORAL_REVIEW_BETWEEN, addDays, streaks, computeStats
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Core = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
