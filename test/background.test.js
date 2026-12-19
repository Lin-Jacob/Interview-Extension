// Loads the real background scripts in a sandbox with a fake `browser` and
// fake LeetCode / Claude endpoints, then drives them through messages.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const LearnStep = require("../lib/learnstep.js");

const ALL_LEETCODE = Array(7).fill("leetcode");

function makeEnv({ acToday = [], native = null, settings = { dailyGoal: 2, schedule: ALL_LEETCODE }, dashboard = null, acRates = {} } = {}) {
  const store = settings ? { settings } : {};
  const sessionStore = {};
  const openTabs = {};
  const createdTabs = [];
  const nativeCalls = [];
  const listeners = {};
  const on = (name) => ({ addListener: (fn) => { listeners[name] = fn; } });
  const tabUpdates = [];
  const claudeCalls = [];
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const browser = {
    storage: {
      local: {
        get: async (defaults) => {
          const out = {};
          for (const [k, v] of Object.entries(defaults)) out[k] = k in store ? clone(store[k]) : clone(v);
          return out;
        },
        set: async (patch) => { Object.assign(store, clone(patch)); }
      },
      onChanged: on("storage"),
      session: {
        get: async (key) => ({ [key]: sessionStore[key] }),
        set: async (patch) => { Object.assign(sessionStore, clone(patch)); }
      }
    },
    windows: { update: async () => {} },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    tabs: {
      query: async () => [{ id: 7, url: "https://www.youtube.com/" }, { id: 8, url: "https://leetcode.com/" }],
      update: async (id, props) => { tabUpdates.push({ id, ...props }); },
      create: async ({ url }) => { const id = 100 + createdTabs.length; createdTabs.push(url); openTabs[id] = { id, url, windowId: 1 }; return openTabs[id]; },
      get: async (id) => { if (!openTabs[id]) throw new Error("no tab"); return openTabs[id]; }
    },
    webNavigation: { onBeforeNavigate: on("nav") },
    alarms: { create: () => {}, onAlarm: on("alarm") },
    runtime: {
      onMessage: on("message"), onInstalled: on("installed"),
      getURL: (p) => `moz-extension://test/${p}`, openOptionsPage: async () => {},
      sendNativeMessage: async (host, m) => {
        nativeCalls.push({ host, ...clone(m) });
        if (!native) throw new Error("No such native application leetcode_daily_lock_claude");
        return native(m);
      }
    },
    cookies: { get: async () => ({ value: "csrf" }) }
  };
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.startsWith("https://leetcode.com/graphql")) {
      assert.strictEqual(init.headers["x-csrftoken"], "csrf");
      const q = body.query;
      let data;
      if (q.includes("userStatus")) data = { userStatus: { username: "jacob", isSignedIn: true } };
      else if (q.includes("recentAcSubmissionList")) data = { recentAcSubmissionList: acToday.map((slug) => ({ id: "1", title: slug, titleSlug: slug, timestamp: String(Math.floor(Date.now() / 1000)) })) };
      else if (q.includes("matchedUser")) data = { matchedUser: {
        tagProblemCounts: { advanced: [{ tagSlug: "dynamic-programming", problemsSolved: 3 }], intermediate: [{ tagSlug: "tree", problemsSolved: 25 }], fundamental: [{ tagSlug: "array", problemsSolved: 80 }] },
        submitStatsGlobal: { acSubmissionNum: [{ difficulty: "All", count: 110 }] } } };
      else if (q.includes("acRate")) data = { question: { acRate: acRates[body.variables.titleSlug] ?? 50 } };
      else if (q.includes("question(")) data = { question: {
        questionFrontendId: "1", title: body.variables.titleSlug, titleSlug: body.variables.titleSlug, difficulty: "Medium",
        content: "<p>Given <code>nums</code>&nbsp;return...</p>", status: null, topicTags: [{ name: "Array", slug: "array" }] } };
      return { ok: true, status: 200, json: async () => ({ data }) };
    }
    if (url === "https://api.anthropic.com/v1/messages") {
      claudeCalls.push(body);
      const tag = body.messages[body.messages.length - 1].content.split("\n")[0];
      return { ok: true, status: 200, json: async () => ({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: `reply to ${tag}` }] }) };
    }
    if (dashboard && url.startsWith("https://friends.test/")) return dashboard(url, init, body);
    throw new Error("unexpected fetch " + url);
  };
  const ctx = vm.createContext({ browser, fetch, console, URL, setTimeout: () => {}, Date, Math, JSON, Promise });
  ctx.globalThis = ctx;
  for (const f of ["lib/topics.js", "lib/curriculum.js", "lib/quizzes.js", "lib/diagram.js", "lib/quiz.js", "lib/prompts.js", "lib/core.js", "lib/leetcode.js", "lib/claude.js", "lib/share.js", "background.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", f), "utf8"), ctx, { filename: f });
  }
  const msg = async (m) => {
    const r = await listeners.message(m, {});
    if (!r.ok) throw new Error(r.error);
    return r.result === undefined ? undefined : JSON.parse(JSON.stringify(r.result)); // cross-realm -> plain
  };
  // What the learn page does: background step, bridge call from the page, reply back.
  const learn = (m) => LearnStep.runLearnStep(msg, browser.runtime.sendNativeMessage, m);
  return { store, listeners, tabUpdates, claudeCalls, createdTabs, openTabs, nativeCalls, msg, learn, ctx };
}

const tick = () => new Promise((r) => setImmediate(r));

test("fresh install: assessment starts, picks come from least-practiced topics, sites block", async () => {
  const env = makeEnv();
  await env.listeners.installed({ reason: "install" });
  await tick();
  const st = await env.msg({ type: "getState" });
  assert.strictEqual(st.username, "jacob");
  assert.strictEqual(st.progress.solved.length, 0);
  assert.strictEqual(st.progress.done, false);
  assert.strictEqual(st.picks.length, 2);
  assert.ok(st.picks.every((p) => p.reason === "Assessment"));
  assert.ok(!st.picks.some((p) => ["arrays-hashing", "trees"].includes(p.topicId)), "well-practiced topics are not assessed first");
  assert.ok(st.assessment && st.assessment.total === 17);
  assert.ok(!("apiKey" in st.settings));

  // Sweep redirected the open YouTube tab but not LeetCode.
  assert.ok(env.tabUpdates.some((u) => u.id === 7 && u.url.startsWith("moz-extension://test/pages/blocked.html")));
  assert.ok(!env.tabUpdates.some((u) => u.id === 8));

  env.tabUpdates.length = 0;
  await env.listeners.nav({ frameId: 0, tabId: 3, url: "https://reddit.com/r/all" });
  await env.listeners.nav({ frameId: 0, tabId: 4, url: "https://github.com/" });
  assert.deepStrictEqual(env.tabUpdates.map((u) => u.id), [3]);
});

test("hints unlock the solution after five; revealed problems don't count", async () => {
  const env = makeEnv();
  await env.msg({ type: "saveSettings", settings: { apiKey: "sk-test", helpMode: "api" } });
  await assert.rejects(env.msg({ type: "help", slug: "two-sum", kind: "solution" }), /5 more hint/);
  let view;
  for (let i = 1; i <= 5; i++) view = await env.msg({ type: "help", slug: "two-sum", kind: "hint", code: "def f(): pass", language: "python3" });
  assert.strictEqual(view.hints, 5);
  assert.strictEqual(view.canReveal, true);
  view = await env.msg({ type: "help", slug: "two-sum", kind: "question", text: "is O(n) possible?" });
  assert.strictEqual(view.hints, 5);
  view = await env.msg({ type: "help", slug: "two-sum", kind: "solution" });
  assert.strictEqual(view.revealed, true);
  assert.strictEqual(view.transcript.filter((m) => m.role === "assistant").length, 7);

  // The conversation replays verbatim: last call has 13 messages (6 pairs + new turn),
  // assistant turns keep their thinking blocks, and the system prompt never changed.
  const last = env.claudeCalls[env.claudeCalls.length - 1];
  assert.strictEqual(last.messages.length, 13);
  assert.strictEqual(last.messages[1].content[0].type, "thinking");
  assert.match(last.messages[12].content, /^\[SOLUTION\]/);
  assert.ok(env.claudeCalls.every((c) => c.system === env.claudeCalls[0].system));
  assert.match(env.claudeCalls[0].system, /Given nums/);
  assert.strictEqual(last.output_config.effort, "high");

  // Accepting after revealing does not count toward the goal by default.
  await env.msg({ type: "accepted", slug: "two-sum", title: "Two Sum" });
  let st = await env.msg({ type: "getState" });
  assert.strictEqual(st.progress.solved.length, 0);
  await env.msg({ type: "saveSettings", settings: { countRevealedSolutions: true } });
  st = await env.msg({ type: "getState" });
  assert.strictEqual(st.progress.solved.length, 1);
});

test("two accepted solves unlock sites; LeetCode sync counts too", async () => {
  const env = makeEnv({ acToday: ["valid-parentheses"] });
  await env.msg({ type: "refresh" });
  let st = await env.msg({ type: "getState" });
  assert.deepStrictEqual(st.progress.solved, ["valid-parentheses"]);
  await env.msg({ type: "accepted", slug: "climbing-stairs", title: "Climbing Stairs" });
  st = await env.msg({ type: "getState" });
  assert.strictEqual(st.progress.done, true);
  env.tabUpdates.length = 0;
  await env.listeners.nav({ frameId: 0, tabId: 3, url: "https://reddit.com/" });
  assert.strictEqual(env.tabUpdates.length, 0);
  const attempt = st.attempts.find((a) => a.slug === "climbing-stairs");
  assert.ok(attempt.solvedAt);
  assert.deepStrictEqual(attempt.topics, ["dp-1d"]);
});

test("swap replaces a pick with a different problem", async () => {
  const env = makeEnv();
  await env.msg({ type: "startAssessment" });
  const before = (await env.msg({ type: "getState" })).picks;
  const after = (await env.msg({ type: "swapPick", slug: before[0].slug })).picks;
  assert.strictEqual(after.length, 2);
  assert.ok(!after.some((p) => p.slug === before[0].slug));
  assert.ok(after.some((p) => p.slug === before[1].slug));
});

test("claude.ai mode: first hint opens a chat with full instructions, later ones reuse it", async () => {
  const env = makeEnv();
  assert.strictEqual((await env.msg({ type: "getState" })).settings.helpMode, "claudecode");
  await env.msg({ type: "saveSettings", settings: { helpMode: "claudeai" } });

  let r = await env.msg({ type: "handoff", slug: "two-sum", kind: "hint", code: "x", language: "python3" });
  assert.strictEqual(r.newChat, true);
  assert.deepStrictEqual(env.createdTabs, ["https://claude.ai/new"]);
  assert.match(r.prompt, /coding-interview tutor/);
  assert.match(r.prompt, /Given nums/);
  assert.match(r.prompt, /\[HINT 1\/5\]/);
  assert.match(r.prompt, /```python3\nx\n```/);
  assert.strictEqual(r.session.hints, 1);

  r = await env.msg({ type: "handoff", slug: "two-sum", kind: "hint" });
  assert.strictEqual(r.newChat, false);
  assert.strictEqual(env.createdTabs.length, 1, "reuses the open claude.ai tab");
  assert.ok(env.tabUpdates.some((u) => u.id === 100 && u.active));
  assert.strictEqual(r.prompt, "[HINT 2/5]");

  await assert.rejects(env.msg({ type: "handoff", slug: "two-sum", kind: "solution" }), /3 more hint/);
  r = await env.msg({ type: "handoff", slug: "two-sum", kind: "question", text: "why TLE?" });
  assert.strictEqual(r.session.hints, 2);

  // If the chat tab was closed, the next hint starts a new chat and says how many hints were used.
  delete env.openTabs[100];
  for (let i = 0; i < 3; i++) r = await env.msg({ type: "handoff", slug: "two-sum", kind: "hint" });
  assert.strictEqual(env.createdTabs.length, 2);
  assert.strictEqual(r.session.canReveal, true);
  r = await env.msg({ type: "handoff", slug: "two-sum", kind: "solution" });
  assert.match(r.prompt, /^\[SOLUTION\]/);
  assert.strictEqual(r.session.revealed, true);
  assert.strictEqual(env.claudeCalls.length, 0, "no API calls in claude.ai mode");
});

test("Claude Code mode: answers come back in the panel and the conversation resumes", async () => {
  let turn = 0;
  let failResume = false;
  const env = makeEnv({
    native: (m) => {
      if (m.type === "ping") return { ok: true, version: "2.1.300 (Claude Code)" };
      if (m.type !== "ask") return { ok: true };
      if (m.sessionId && failResume) return { ok: false, error: "No conversation found with session ID: s1" };
      turn++;
      return { ok: true, text: `answer ${turn}`, sessionId: m.sessionId || `s${turn}` };
    }
  });
  assert.strictEqual((await env.msg({ type: "pingBridge" })).version, "2.1.300 (Claude Code)");
  assert.strictEqual(env.nativeCalls[0].provider, "claude");
  // Let the startup sync finish so it can't race the hint below.
  for (let i = 0; i < 5; i++) await tick();

  let view = await env.msg({ type: "help", slug: "two-sum", kind: "hint", code: "x", language: "python3" });
  assert.strictEqual(view.hints, 1);
  assert.strictEqual(view.transcript[1].text, "answer 1");
  const first = env.nativeCalls.find((c) => c.type === "ask");
  assert.strictEqual(first.host, "leetcode_daily_lock_claude");
  assert.strictEqual(first.sessionId, undefined);
  assert.match(first.system, /coding-interview tutor/);
  assert.match(first.prompt, /^\[HINT 1\/5\]/);

  view = await env.msg({ type: "help", slug: "two-sum", kind: "question", text: "why?" });
  const second = env.nativeCalls.filter((c) => c.type === "ask")[1];
  assert.strictEqual(second.sessionId, "s1");
  assert.strictEqual(second.prompt, "[QUESTION]\n\nwhy?");
  assert.strictEqual(view.hints, 1);

  // A lost session starts a new one that is told how many hints were used.
  failResume = true;
  view = await env.msg({ type: "help", slug: "two-sum", kind: "hint" });
  const asks = env.nativeCalls.filter((c) => c.type === "ask");
  const retry = asks[asks.length - 1];
  assert.strictEqual(retry.sessionId, undefined);
  assert.match(retry.prompt, /^\(I already had 1 hint\(s\)/);
  assert.strictEqual(view.hints, 2);
  assert.strictEqual(env.claudeCalls.length, 0, "no API calls");
});

test("Claude Code mode without the bridge explains the setup", async () => {
  const env = makeEnv();
  await assert.rejects(env.msg({ type: "help", slug: "two-sum", kind: "hint" }), /bridge isn't installed/);
  const st = await env.msg({ type: "getSession", slug: "two-sum" });
  assert.strictEqual(st.hints, 0, "a failed hint isn't counted");
});

test("warm-up: 1 Easy + an easier Medium at first, any Medium after two weeks", async () => {
  const env = makeEnv();
  let st = await env.msg({ type: "getState" });
  assert.ok(st.settings.rampUp);
  assert.match(st.ramp.label, /day 1 of 63: 1 Easy \+ 1 easier Medium/);
  assert.deepStrictEqual(st.picks.map((p) => p.difficulty).sort(), ["Easy", "Medium"]);
  // Rates were looked up and cached.
  assert.strictEqual(typeof env.store.acRates["group-anagrams"], "number");

  // Pretend the goal was met on 14 earlier days: day 15, plain Medium slot.
  const days = {};
  for (let i = 1; i <= 14; i++) days[`2000-01-${String(i).padStart(2, "0")}`] = true;
  env.store.practiceDays = days;
  env.store.rampStartedAt = new Date(2000, 0, 1).getTime();
  env.store.daily = null;
  st = await env.msg({ type: "getState" });
  assert.match(st.ramp.label, /day 15/);
  assert.deepStrictEqual(st.picks.map((p) => p.difficulty).sort(), ["Easy", "Medium"]);

  // Swapping the Medium keeps the day's mix.
  const medium = st.picks.find((p) => p.difficulty === "Medium");
  st = await env.msg({ type: "swapPick", slug: medium.slug });
  assert.deepStrictEqual(st.picks.map((p) => p.difficulty).sort(), ["Easy", "Medium"]);
  assert.ok(!st.picks.some((p) => p.slug === medium.slug));

  // Turning the ramp off removes the caps; turning it on restarts at day 1.
  st = await env.msg({ type: "saveSettings", settings: { rampUp: false } });
  assert.strictEqual(st.ramp, null);
  st = await env.msg({ type: "saveSettings", settings: { rampUp: true } });
  assert.match(st.ramp.label, /day 1 of/);

  // Meeting today's goal records a practice day.
  await env.msg({ type: "accepted", slug: "two-sum" });
  await env.msg({ type: "accepted", slug: "valid-anagram" });
  assert.ok(Object.keys(env.store.practiceDays).length === 15);
});

function learnNative(replies) {
  return (m) => {
    if (m.type === "ping") return { ok: true, version: "x" };
    return { ok: true, text: replies(m), sessionId: m.sessionId || "lesson-session" };
  };
}

test("system design day: a lesson picked under older review rules stays today, new rules apply tomorrow", async () => {
  const env = makeEnv({ settings: { dailyGoal: 2, schedule: Array(7).fill("design") } });
  const weekAgo = Date.now() - 7 * 864e5;
  // Today's task was already picked under the old one-week review rule.
  env.store.lessonLog = { "how-the-web-works": [{ ts: weekAgo, score: 0.3 }] };
  env.store.daily = { date: env.ctx.Core.dateKey(), type: "design", itemId: "how-the-web-works", review: true, picks: [] };
  assert.strictEqual((await env.msg({ type: "getState" })).today.id, "how-the-web-works");
  // Next day: a lesson failed a week ago isn't due yet, so a new one comes up.
  env.store.daily = { ...env.store.daily, date: "2000-01-01" };
  const st = await env.msg({ type: "getState" });
  assert.notStrictEqual(st.today.id, "how-the-web-works");
  assert.strictEqual(env.store.daily.review, false);
});

test("system design day: lesson, graded quiz, goal met, stats", async () => {
  const env = makeEnv({
    settings: { dailyGoal: 2, schedule: Array(7).fill("design") },
    native: learnNative((m) => m.prompt.includes("Write today's lesson")
      ? "Sure!\n```json\n" + JSON.stringify({ body: "# DNS\nIt resolves names.", questions: ["Q1?", "Q2?", "Q3?"] }) + "\n```"
      : JSON.stringify({ results: [{ n: 5, score: 4, feedback: "f", modelAnswer: "m" }, { n: 6, score: 9, feedback: "g", modelAnswer: "m" }], summary: "Nice." }))
  });
  let st = await env.msg({ type: "getState" });
  assert.strictEqual(st.today.type, "design");
  assert.strictEqual(st.today.id, "how-the-web-works");
  assert.strictEqual(st.progress.goal, 1);
  assert.strictEqual(st.progress.done, false);
  await env.listeners.nav({ frameId: 0, tabId: 3, url: "https://reddit.com/" });
  assert.ok(env.tabUpdates.some((u) => u.id === 3), "sites still block on a lesson day");

  let view = await env.msg({ type: "getLearn", kind: "design" });
  assert.strictEqual(view.item.id, "how-the-web-works");
  assert.strictEqual(view.isToday, true);
  assert.strictEqual(view.body, null);

  view = await env.learn({ type: "generateLesson", id: "how-the-web-works" });
  assert.match(view.body, /DNS/);
  // The quiz is the fixed one from lib/quizzes.js, not whatever the AI suggested.
  const fixed = JSON.parse(JSON.stringify(env.ctx.LESSON_QUIZZES["how-the-web-works"]));
  assert.deepStrictEqual(view.questions.map((q) => q.q), fixed.map((q) => q.q));
  assert.deepStrictEqual(view.questions.map((q) => q.type), ["mc", "mc", "mc", "order", "free", "free"]);
  const lessonAsk = env.nativeCalls.find((c) => c.type === "ask");
  assert.match(lessonAsk.prompt, /fixed quiz/);
  assert.match(lessonAsk.prompt, /5\. \[Written answer\] A user says your site is slow/);
  assert.match(lessonAsk.prompt, /```diagram/, "the lesson asks for drawn diagrams, not ASCII");

  // Multiple choice and ordering are checked here; only the written answers go to the AI.
  const order = fixed[3].items;
  const answers = [1, [0, 1], 2, order, "b", "c"];
  view = await env.learn({ type: "gradeLesson", id: "how-the-web-works", answers });
  const grading = env.nativeCalls.filter((c) => c.type === "ask")[1];
  assert.strictEqual(grading.sessionId, "lesson-session", "grading continues the lesson conversation");
  assert.match(grading.prompt, /5\. \[Written answer\][^\n]*\nMy answer: b/);
  assert.doesNotMatch(grading.prompt, /DNS lookup for example.com/, "auto-checked questions aren't sent");
  assert.deepStrictEqual(view.grade.results.map((r) => r.score), [10, 10, 0, 10, 4, 9]);
  assert.match(view.grade.results[2].modelAnswer, /A\) To save round trips/);
  assert.strictEqual(view.grade.results[4].feedback, "f");
  assert.strictEqual(Math.round(view.grade.score * 100), 72);
  assert.strictEqual(env.store.lessonAttempts["how-the-web-works"].length, 1, "the attempt is saved for review questions");

  st = await env.msg({ type: "getState" });
  assert.strictEqual(st.progress.done, true);
  assert.strictEqual(Object.values(env.store.practiceDays)[0], "design");

  // Extra practice moves on to the next lesson.
  view = await env.msg({ type: "getLearn", kind: "design", next: true });
  assert.strictEqual(view.item.id, "apis");
  assert.strictEqual(view.isToday, false);

  const stats = await env.msg({ type: "getStats" });
  assert.strictEqual(stats.totals.lessons, 1);
  assert.strictEqual(stats.current, 1);
  assert.strictEqual(stats.calendar[stats.calendar.length - 1].design, 1);
});

test("system design lesson: Ask Claude chat keeps quiz answers back until grading", async () => {
  const env = makeEnv({
    settings: { dailyGoal: 1, schedule: Array(7).fill("design") },
    native: learnNative((m) => {
      if (m.prompt.includes("Write today's lesson")) return JSON.stringify({ body: "# DNS\nIt resolves names.", questions: ["Q1?", "Q2?", "Q3?"] });
      if (m.prompt.includes("Here are my answers")) return JSON.stringify({ results: [{ n: 5, score: 8, feedback: "ok", modelAnswer: "Model one" }, { n: 6, score: 4, feedback: "f", modelAnswer: "m" }], summary: "Nice." });
      return "Chat reply";
    })
  });
  await assert.rejects(env.learn({ type: "lessonChat", id: "how-the-web-works", text: "hi" }), /Open the lesson first/);
  await env.learn({ type: "generateLesson", id: "how-the-web-works" });
  await assert.rejects(env.learn({ type: "lessonChat", id: "how-the-web-works", text: "  " }), /Type a question/);

  // The background page hands the Claude Code call to the page.
  const asks = () => env.nativeCalls.filter((c) => c.type === "ask");
  const lastAsk = () => asks()[asks().length - 1];
  const before = asks().length;
  const first = await env.msg({ type: "lessonChat", id: "how-the-web-works", text: "What is a resolver?" });
  assert.ok(first.ask);
  assert.strictEqual(asks().length, before);

  let r = await env.learn({ type: "lessonChat", id: "how-the-web-works", text: "What is a resolver?" });
  let call = lastAsk();
  assert.match(call.system, /won't|don't give the answer/);
  assert.match(call.prompt, /^\[QUIZ NOT GRADED YET\]/);
  assert.match(call.prompt, /It resolves names/, "a new chat gets the lesson");
  assert.match(call.prompt, /1\. \[Multiple choice\] What does DNS do/, "the chat knows the fixed quiz");
  assert.notStrictEqual(call.sessionId, "lesson-session", "chat is its own conversation, not the grading one");
  assert.strictEqual(r.chat.length, 2);
  assert.strictEqual(r.chat[0].text, "What is a resolver?");

  r = await env.learn({ type: "lessonChat", id: "how-the-web-works", text: "And TTLs?" });
  call = lastAsk();
  assert.strictEqual(call.sessionId, "lesson-session");
  assert.doesNotMatch(call.prompt, /It resolves names/, "a resumed chat doesn't resend the lesson");
  assert.strictEqual(r.chat.length, 4);

  // Grading still continues the lesson's own conversation, then the chat learns the grade once.
  await env.learn({ type: "gradeLesson", id: "how-the-web-works", answers: [0, [0], 0, null, "a", "b"] });
  r = await env.learn({ type: "lessonChat", id: "how-the-web-works", text: "Why did I lose points on 6?" });
  call = lastAsk();
  assert.match(call.prompt, /^\[QUIZ GRADED\]/);
  assert.match(call.prompt, /Their answer: b\nScore: 4\/10/);
  assert.match(call.prompt, /Their answer: A\) Encrypts the connection\nScore: 0\/10[^\n]*Correct answer: B\) Turns the domain name/);
  r = await env.learn({ type: "lessonChat", id: "how-the-web-works", text: "Thanks" });
  call = lastAsk();
  assert.doesNotMatch(call.prompt, /Their answer/);
  assert.strictEqual(r.chat.length, 8);

  const view = await env.msg({ type: "getLearn", kind: "design", id: "how-the-web-works" });
  assert.strictEqual(view.chat.length, 8);
  // 0 + 5 (one of two "select all") + 10 + 0 + 8 + 4 out of 60
  assert.strictEqual(view.grade.score, 27 / 60);
});

test("system design lesson: chat works through the API key route too", async () => {
  const env = makeEnv({ settings: { helpMode: "api", apiKey: "sk-test", schedule: Array(7).fill("design") } });
  env.store.learnSessions = { "design:caching": { createdAt: Date.now(), updatedAt: Date.now(), body: "Cache body", questions: ["Q?"] } };
  let r = await env.msg({ type: "lessonChat", id: "caching", text: "What is LRU?" });
  assert.strictEqual(r.chat[1].text, "reply to [QUIZ NOT GRADED YET]");
  r = await env.msg({ type: "lessonChat", id: "caching", text: "More?" });
  const last = env.claudeCalls[env.claudeCalls.length - 1];
  assert.strictEqual(last.messages.length, 3, "API route keeps the chat history");
  assert.match(last.messages[0].content, /Cache body/);
  assert.strictEqual(r.chat.length, 4);
});

test("behavioral day: feedback is graded and counts for the day", async () => {
  const env = makeEnv({
    settings: { dailyGoal: 2, schedule: Array(7).fill("behavioral") },
    native: learnNative(() => JSON.stringify({ score: 6, strengths: ["clear"], improvements: ["add a result"], improvedAnswer: "Better.", summary: "Good start." }))
  });
  const st = await env.msg({ type: "getState" });
  assert.strictEqual(st.today.type, "behavioral");
  await assert.rejects(env.learn({ type: "gradeBehavioral", id: st.today.id, answer: "  " }), /Write your answer/);
  const view = await env.learn({ type: "gradeBehavioral", id: st.today.id, answer: "I once..." });
  assert.strictEqual(view.grade.score, 0.6);
  assert.deepStrictEqual(view.answers, ["I once..."]);
  assert.match(env.nativeCalls.find((c) => c.type === "ask").prompt, /STAR/);
  assert.strictEqual((await env.msg({ type: "getState" })).progress.done, true);
});

test("behavioral grading: the slow Claude Code call runs from the page, then the answer is saved and the next question comes up", async () => {
  const env = makeEnv({
    settings: { dailyGoal: 1, schedule: Array(7).fill("behavioral") },
    native: learnNative(() => "Here you go {as asked}:\n" + JSON.stringify({ score: 7, strengths: ["clear"], improvements: [], improvedAnswer: "Better {version}.", summary: "Good." }))
  });
  const st = await env.msg({ type: "getState" });
  assert.strictEqual(st.today.id, "tell-me-about-yourself");
  // The background page doesn't wait on Claude Code itself (Firefox can unload it mid-call).
  const first = await env.msg({ type: "gradeBehavioral", id: st.today.id, answer: "I'm a CS student..." });
  assert.match(first.ask.prompt, /Tell me about yourself/);
  assert.strictEqual(env.nativeCalls.length, 0);
  assert.deepStrictEqual(env.store.behavioralLog || {}, {});

  const view = await env.learn({ type: "gradeBehavioral", id: st.today.id, answer: "I'm a CS student..." });
  assert.strictEqual(view.grade.score, 0.7);
  assert.strictEqual(env.store.behavioralLog["tell-me-about-yourself"].length, 1);
  const stats = await env.msg({ type: "getStats" });
  assert.strictEqual(stats.activity[0].type, "behavioral");
  assert.strictEqual(stats.totals.behavioral, 1);

  // The next behavioral day moves on to the next question.
  env.store.daily = { ...env.store.daily, date: "2000-01-01" };
  const next = await env.msg({ type: "getLearn", kind: "behavioral" });
  assert.notStrictEqual(next.item.id, "tell-me-about-yourself");
  assert.strictEqual(next.isToday, true);
});

test("ChatGPT (Codex) gets exactly the same prompts as Claude Code, with its own label", async () => {
  const run = async (aiTool) => {
    const env = makeEnv({
      settings: { dailyGoal: 1, schedule: Array(7).fill("design"), aiTool },
      native: learnNative((m) => m.prompt.includes("Write today's lesson") ? "```markdown\n# DNS\nIt resolves names.\n```"
        : m.prompt.includes("Here are my answers") ? JSON.stringify({ results: [{ score: 5 }, { score: 5 }], summary: "ok" }) : "Chat reply")
    });
    const st = await env.msg({ type: "getState" });
    assert.strictEqual(st.settings.aiTool, aiTool);
    let view = await env.learn({ type: "generateLesson", id: "caching" });
    assert.strictEqual(view.body, "# DNS\nIt resolves names.", "a fenced Markdown lesson is unwrapped");
    assert.strictEqual(view.aiName, aiTool === "codex" ? "ChatGPT" : "Claude");
    await env.learn({ type: "lessonChat", id: "caching", text: "What is LRU?" });
    // Only the two written answers; the other five are left blank and score 0.
    view = await env.learn({ type: "gradeLesson", id: "caching", answers: [null, null, null, null, null, "a", "b"] });
    assert.strictEqual(view.grade.score, 10 / 70);
    const asks = env.nativeCalls.filter((c) => c.type === "ask");
    assert.ok(asks.every((c) => c.provider === aiTool), "every call names the tool");
    const session = await env.msg({ type: "getSession", slug: "two-sum" });
    assert.strictEqual(session.aiName, aiTool === "codex" ? "ChatGPT" : "Claude");
    return asks.map(({ system, prompt }) => ({ system, prompt }));
  };
  const claude = await run("claude");
  const codex = await run("codex");
  assert.strictEqual(claude.length, 3);
  assert.deepStrictEqual(codex, claude);
});

test("the AI tool setting only takes claude or codex", async () => {
  const env = makeEnv();
  await env.msg({ type: "saveSettings", settings: { aiTool: "gemini" } });
  assert.strictEqual((await env.msg({ type: "getState" })).settings.aiTool, "claude");
  await env.msg({ type: "saveSettings", settings: { aiTool: "codex" } });
  assert.strictEqual((await env.msg({ type: "getState" })).settings.aiTool, "codex");
});

test("lessons explain what to change in claude.ai mode", async () => {
  const env = makeEnv({ settings: { helpMode: "claudeai", schedule: Array(7).fill("design") } });
  await assert.rejects(env.msg({ type: "generateLesson", id: "caching" }), /on this computer/);
});

test("LeetCode solves are logged for stats with hints", async () => {
  const env = makeEnv({ native: learnNative(() => "hint") });
  await env.msg({ type: "help", slug: "two-sum", kind: "hint" });
  await env.msg({ type: "accepted", slug: "two-sum", title: "Two Sum" });
  const stats = await env.msg({ type: "getStats" });
  assert.strictEqual(stats.totals.solved, 1);
  assert.strictEqual(stats.activity[0].title, "two-sum"); // the fake LeetCode API titles problems by slug
  assert.strictEqual(stats.activity[0].difficulty, "Medium");
  assert.strictEqual(stats.activity[0].hints, 1);
  assert.strictEqual(stats.totals.noHintRate, 0);
});

test("update to 1.17 restarts the warm-up once so the day is 1 Easy + 1 Medium again", async () => {
  const env = makeEnv();
  // Already deep into the old ramp, where two Mediums a day showed up.
  const days = {};
  for (let i = 1; i <= 30; i++) days[`2000-01-${String(i).padStart(2, "0")}`] = true;
  env.store.practiceDays = days;
  env.store.rampStartedAt = new Date(2000, 0, 1).getTime();
  env.store.migrations = { oneADay: true, sqlDay: true };
  await env.listeners.installed({ reason: "update" });
  const st = await env.msg({ type: "getState" });
  assert.match(st.ramp.label, /day 1 of 63/);
  assert.deepStrictEqual(st.picks.map((p) => p.difficulty).sort(), ["Easy", "Medium"]);
  // Only once: later updates keep counting.
  const startedAt = env.store.rampStartedAt;
  env.store.rampStartedAt = new Date(2000, 0, 1).getTime();
  await env.listeners.installed({ reason: "update" });
  assert.notStrictEqual(env.store.rampStartedAt, startedAt);
  assert.strictEqual(env.store.rampStartedAt, new Date(2000, 0, 1).getTime());
});

test("update to 1.4 moves to one a day once and keeps a custom goal after", async () => {
  const env = makeEnv({ settings: { dailyGoal: 2 } });
  await env.listeners.installed({ reason: "update" });
  assert.strictEqual(env.store.settings.dailyGoal, 1);
  assert.ok(env.store.rampStartedAt > 0);
  env.store.settings.dailyGoal = 3;
  await env.listeners.installed({ reason: "update" });
  assert.strictEqual(env.store.settings.dailyGoal, 3);
});

test("schedule settings are validated", async () => {
  const env = makeEnv();
  let st = await env.msg({ type: "saveSettings", settings: { schedule: ["leetcode"] } });
  assert.deepStrictEqual(st.settings.schedule, ["leetcode", "leetcode", "design", "leetcode", "design", "sql", "behavioral"]);
  const before = st.today.type;
  st = await env.msg({ type: "saveSettings", settings: { schedule: Array(7).fill("behavioral") } });
  assert.strictEqual(st.today.type, before, "today's task stays; the new schedule starts tomorrow");
  assert.strictEqual(st.progress.type, before);
  env.store.daily = { ...env.store.daily, date: "2000-01-01" };
  st = await env.msg({ type: "getState" });
  assert.strictEqual(st.today.type, "behavioral");
  assert.ok(!st.picks || st.picks.length === 0);
});

test("today's LeetCode picks survive an extension update and settings changes", async () => {
  const env = makeEnv();
  let st = await env.msg({ type: "getState" });
  const slugs = st.picks.map((p) => p.slug);
  assert.strictEqual(slugs.length, 2);
  await env.msg({ type: "accepted", slug: slugs[0] });

  // Updating (all migrations already done, and again with the 1.17 ramp restart pending).
  await env.listeners.installed({ reason: "update" });
  st = await env.msg({ type: "getState" });
  assert.deepStrictEqual(st.picks.map((p) => p.slug), slugs);
  env.store.migrations = { oneADay: true, sqlDay: true };
  env.store.settings.dailyGoal = 2;
  await env.listeners.installed({ reason: "update" });
  st = await env.msg({ type: "getState" });
  assert.deepStrictEqual(st.picks.map((p) => p.slug), slugs);
  assert.deepStrictEqual(st.picks.map((p) => p.solvedToday), [true, false], "the solved one still shows solved");

  // Warm-up off/on and lowering the goal keep the same problems.
  await env.msg({ type: "saveSettings", settings: { rampUp: false } });
  await env.msg({ type: "saveSettings", settings: { rampUp: true } });
  st = await env.msg({ type: "saveSettings", settings: { dailyGoal: 1 } });
  assert.deepStrictEqual(st.picks.map((p) => p.slug), slugs);

  // Raising the goal adds problems next to today's, never replacing them.
  st = await env.msg({ type: "saveSettings", settings: { dailyGoal: 3 } });
  assert.strictEqual(st.picks.length, 3);
  assert.deepStrictEqual(st.picks.slice(0, 2).map((p) => p.slug), slugs);
  assert.ok(!slugs.includes(st.picks[2].slug));

  // A new day gets new picks.
  env.store.daily = { ...env.store.daily, date: "2000-01-01" };
  st = await env.msg({ type: "getState" });
  assert.ok(!st.picks.some((p) => slugs.includes(p.slug)));
});

test("SQL day: one database problem plus one LeetCode problem; both must be solved", async () => {
  const env = makeEnv({ settings: { dailyGoal: 3, schedule: Array(7).fill("sql") } });
  let st = await env.msg({ type: "getState" });
  assert.strictEqual(st.today.type, "sql");
  assert.strictEqual(st.progress.goal, 2);
  assert.strictEqual(st.picks.length, 2, "one SQL + one LeetCode, whatever the daily goal");
  assert.strictEqual(st.picks[0].slug, "recyclable-and-low-fat-products");
  assert.strictEqual(st.picks[0].topicName, "SQL & Databases");
  const lc = st.picks[1];
  assert.notStrictEqual(lc.topicId, "sql");
  assert.strictEqual(lc.difficulty, "Easy", "warm-up day 1 is Easy only");

  st = await env.msg({ type: "swapPick", slug: "recyclable-and-low-fat-products" });
  assert.deepStrictEqual(st.picks.map((p) => p.slug), ["find-customer-referee", lc.slug], "swapping the SQL problem keeps the LeetCode one");
  st = await env.msg({ type: "swapPick", slug: lc.slug });
  assert.strictEqual(st.picks[0].slug, "find-customer-referee");
  assert.ok(st.picks[1].slug !== lc.slug && st.picks[1].topicId !== "sql", "swapping the LeetCode problem picks another one");
  const lc2 = st.picks[1].slug;

  await env.msg({ type: "accepted", slug: "find-customer-referee" });
  await env.msg({ type: "accepted", slug: "big-countries" });
  st = await env.msg({ type: "getState" });
  assert.strictEqual(st.progress.count, 1, "two SQL solves still count once");
  assert.strictEqual(st.progress.done, false, "the LeetCode problem is still owed");
  await env.msg({ type: "accepted", slug: lc2 });
  st = await env.msg({ type: "getState" });
  assert.strictEqual(st.progress.done, true);
  const stats = await env.msg({ type: "getStats" });
  assert.strictEqual(stats.totals.byTopic.sql, 2);
});

test("a SQL day picked before 1.15 gets its LeetCode problem added", async () => {
  const env = makeEnv({ settings: { dailyGoal: 2, schedule: Array(7).fill("sql") } });
  let st = await env.msg({ type: "getState" });
  env.store.daily = { ...env.store.daily, picks: env.store.daily.picks.slice(0, 1) };
  st = await env.msg({ type: "getState" });
  assert.strictEqual(st.picks.length, 2);
  assert.strictEqual(st.picks[0].slug, "recyclable-and-low-fat-products");
  assert.notStrictEqual(st.picks[1].topicId, "sql");
});

test("update to 1.5 turns Friday into SQL only for the old default schedule", async () => {
  const old = ["leetcode", "leetcode", "design", "leetcode", "design", "leetcode", "behavioral"];
  let env = makeEnv({ settings: { schedule: old } });
  await env.listeners.installed({ reason: "update" });
  assert.strictEqual(env.store.settings.schedule[5], "sql");
  const custom = Array(7).fill("design");
  env = makeEnv({ settings: { schedule: custom } });
  await env.listeners.installed({ reason: "update" });
  assert.deepStrictEqual(env.store.settings.schedule, custom);
});

test("game blocker hears whether today's task is done, and once more when turned off", async () => {
  const env = makeEnv({ native: (m) => (m.type === "games" ? { ok: true, guard: "running" } : { ok: true, text: "" }) });
  await env.msg({ type: "refresh" });
  let games = env.nativeCalls.filter((c) => c.type === "games");
  assert.ok(games.length >= 1);
  const last = games[games.length - 1];
  assert.strictEqual(last.done, false);
  assert.strictEqual(last.enabled, true);
  assert.ok(last.processes.includes("steam.exe"));
  let st = await env.msg({ type: "getState" });
  assert.strictEqual(st.gameGuard.guard, "running");

  await env.msg({ type: "accepted", slug: "two-sum", title: "Two Sum" });
  await env.msg({ type: "accepted", slug: "add-two-numbers", title: "Add Two Numbers" });
  games = env.nativeCalls.filter((c) => c.type === "games");
  assert.strictEqual(games[games.length - 1].done, true);

  await env.msg({ type: "saveSettings", settings: { blockGames: false, blockedGames: "steam.exe\n\nsteam.exe\nminecraft.exe" } });
  st = await env.msg({ type: "getState" });
  assert.deepStrictEqual(st.settings.blockedGames, ["steam.exe", "minecraft.exe"]);
  games = env.nativeCalls.filter((c) => c.type === "games");
  assert.strictEqual(games[games.length - 1].enabled, false);
  const n = games.length;
  await env.msg({ type: "refresh" });
  assert.strictEqual(env.nativeCalls.filter((c) => c.type === "games").length, n, "no reports while blocking is off");
});

test("missing bridge is reported on the settings page, not thrown", async () => {
  const env = makeEnv();
  await env.msg({ type: "refresh" });
  const st = await env.msg({ type: "getState" });
  assert.match(st.gameGuard.error, /bridge isn't installed/);
});

test("a game closed by the blocker opens today's task in this Firefox", async () => {
  const env = makeEnv({ native: () => ({ ok: true, guard: "running" }) });
  const ports = [];
  env.ctx.browser.runtime.connectNative = (host) => {
    const l = { msg: [], dis: [] };
    const port = { host, sent: [], l,
      onMessage: { addListener: (fn) => l.msg.push(fn) },
      onDisconnect: { addListener: (fn) => l.dis.push(fn) },
      postMessage: (m) => port.sent.push(m) };
    ports.push(port);
    return port;
  };
  await env.msg({ type: "refresh" });
  await env.msg({ type: "refresh" });
  assert.strictEqual(ports.length, 1, "one connection, kept open");
  assert.strictEqual(ports[0].host, "leetcode_daily_lock_claude");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ports[0].sent)), [{ type: "watch" }]);

  ports[0].l.msg[0]({ type: "gameClosed", label: "League of Legends", at: 1 });
  await tick();
  assert.ok(env.createdTabs.includes("moz-extension://test/pages/blocked.html?g=League%20of%20Legends"));

  // Dropped connections come back on the next sync.
  ports[0].l.dis[0]();
  await env.msg({ type: "refresh" });
  assert.strictEqual(ports.length, 2);
});

test("practice with friends: stats go to the dashboard with your name and password", async () => {
  const posts = [];
  const env = makeEnv({
    acToday: ["two-sum"],
    dashboard: async (url, init, body) => {
      posts.push({ url, body, headers: init.headers });
      if (body.password !== "pw") return { ok: false, status: 401, json: async () => ({ ok: false, error: "That name and password don't match" }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, name: body.stats.name }) };
    }
  });
  await env.msg({ type: "getState" });
  assert.strictEqual(posts.length, 0, "nothing is shared until a name and address are set");
  await assert.rejects(env.msg({ type: "shareNow" }), /first name/);

  await env.msg({ type: "saveSettings", settings: { shareName: " Jacob ", shareUrl: "friends.test/", sharePassword: "pw" } });
  let st = await env.msg({ type: "shareNow" });
  assert.strictEqual(st.settings.shareName, "Jacob");
  assert.strictEqual(st.settings.shareUrl, "https://friends.test");
  assert.strictEqual(st.share.error, "");
  assert.ok(st.share.at > 0);
  const last = posts[posts.length - 1];
  assert.strictEqual(last.url, "https://friends.test/api/sync");
  assert.strictEqual(last.headers["ngrok-skip-browser-warning"], "1");
  assert.strictEqual(last.body.stats.name, "Jacob");
  assert.strictEqual(last.body.stats.totals.solved, 1);
  assert.strictEqual(last.body.password, "pw");
  assert.ok(!("sharePassword" in st.settings) && st.settings.hasSharePassword, "the password never goes back to pages");

  // Saving other settings keeps the password, and syncs in between don't spam the server.
  await env.msg({ type: "saveSettings", settings: { dailyGoal: 2, sharePassword: "" } });
  const before = posts.length;
  await env.msg({ type: "refresh" });
  await tick();
  assert.strictEqual(posts.length, before);
  await env.msg({ type: "shareNow" });
  assert.strictEqual(posts[posts.length - 1].body.password, "pw");

  // A wrong password shows the server's message.
  await env.msg({ type: "saveSettings", settings: { sharePassword: "typo" } });
  await assert.rejects(env.msg({ type: "shareNow" }), /don't match/);
  st = await env.msg({ type: "getState" });
  assert.match(st.share.error, /don't match/);
});

test("a failed lesson comes back with new questions built from the old answers", async () => {
  const aiQuiz = [
    { type: "mc", q: "Last time you said the cache reads the database itself. In cache-aside, who does?", options: ["The cache", "The application"], answer: 1, why: "That's read-through." },
    { type: "order", q: "Order a miss", items: ["check cache", "read DB", "fill cache"] },
    { type: "mc", q: "TTL jitter helps with?", options: ["Stampedes", "Disk"], answer: 0 },
    { type: "free", q: "Explain write-back again." },
    { type: "essay", q: "dropped: unknown type" }
  ];
  const env = makeEnv({
    settings: { dailyGoal: 1, schedule: Array(7).fill("design") },
    native: learnNative((m) => m.prompt.includes("Write a review lesson")
      ? "## Cache-aside again\nThe app does the work.\n\n```json\n" + JSON.stringify({ quiz: aiQuiz }) + "\n```"
      : m.prompt.includes("Write today's lesson") ? "# Caching" : JSON.stringify({ results: [{ n: 6, score: 2, feedback: "Missed it", modelAnswer: "m" }, { n: 7, score: 2, feedback: "x", modelAnswer: "m" }], summary: "Review this." }))
  });
  // First attempt: the fixed quiz, failed.
  await env.learn({ type: "generateLesson", id: "caching" });
  let view = await env.learn({ type: "gradeLesson", id: "caching", answers: [null, null, 0, null, null, "the cache reads the database itself", "dunno"] });
  assert.ok(view.grade.score < 0.6);
  const saved = env.store.lessonAttempts.caching[0];
  assert.strictEqual(saved.answers[5], "the cache reads the database itself");
  // Two weeks later it comes back as a review.
  env.store.lessonLog.caching[0].ts -= 15 * 864e5;
  env.store.lessonAttempts.caching[0].ts -= 15 * 864e5;
  env.store.learnSessions = {};
  env.store.daily = null;
  view = await env.msg({ type: "getLearn", kind: "design" });
  assert.strictEqual(view.item.id, "caching");
  assert.strictEqual(view.review, true);
  assert.strictEqual(view.pastAttempts, 1);
  view = await env.learn({ type: "generateLesson", id: "caching", review: true });
  const ask = env.nativeCalls.filter((c) => c.type === "ask").pop();
  assert.match(ask.prompt, /Their answer: the cache reads the database itself\nScore: 2\/10\. Feedback: Missed it/);
  assert.strictEqual(view.body, "## Cache-aside again\nThe app does the work.", "the quiz block is split off the reading");
  assert.strictEqual(view.aiQuiz, true);
  assert.deepStrictEqual(view.questions.map((q) => q.type), ["mc", "order", "mc", "free"], "bad questions are dropped");
  view = await env.learn({ type: "gradeLesson", id: "caching", answers: [1, ["check cache", "read DB", "fill cache"], 0, "x"] });
  assert.deepStrictEqual(view.grade.results.map((r) => r.score), [10, 10, 10, 2], "the reply's n: 6 doesn't fit, so its first result is used for question 4");
});

test("a review whose AI quiz is unusable falls back to the fixed quiz", async () => {
  const env = makeEnv({
    settings: { dailyGoal: 1, schedule: Array(7).fill("design") },
    native: learnNative(() => "## Just a lesson\nNo quiz here.")
  });
  env.store.lessonAttempts = { caching: [{ ts: 1, score: 0.2, questions: [{ type: "free", q: "Q" }], answers: ["a"], results: [{ score: 2 }] }] };
  const view = await env.learn({ type: "generateLesson", id: "caching", review: true });
  assert.strictEqual(view.aiQuiz, false);
  assert.strictEqual(view.questions.length, JSON.parse(JSON.stringify(env.ctx.LESSON_QUIZZES.caching)).length);
});

test("mixed review day: design a system together, then grade the parts and the drawing", async () => {
  const day = 864e5;
  const walk = {
    system: "a URL shortener", intro: "Short links, fast redirects.",
    diagram: { nodes: [{ id: "c", label: "Browser" }, { id: "lb", label: "Load balancer" }, { id: "app", label: "Redirect service" }, { id: "r", label: "Redis" }], edges: [["c", "lb"], ["lb", "app"], ["app", "r"]] },
    parts: [
      { node: "lb", title: "Load balancer", lesson: "apis", body: "Round robin.", quiz: [{ type: "mc", q: "Sticky?", options: ["Yes", "No"], answer: 1 }] },
      { node: "r", title: "Redis", lesson: "how-the-web-works", body: "Cache.", quiz: [{ type: "order", q: "Order", items: ["a", "b", "c"] }, { type: "free", q: "Viral link?" }] },
      { node: "ghost", title: "Not in the diagram", body: "x", quiz: [{ type: "mc", q: "x", options: ["a", "b"], answer: 0 }] }
    ],
    final: { q: "Handle 50x reads." }
  };
  const env = makeEnv({
    settings: { dailyGoal: 1, schedule: Array(7).fill("design") },
    native: learnNative((m) => m.prompt.includes("design a system together") ? "Here you go:\n" + JSON.stringify(walk)
      : JSON.stringify({ results: [{ n: 3, score: 6, feedback: "ok", modelAnswer: "m" }, { n: 4, score: 8, feedback: "Good use of a CDN", modelAnswer: "m" }], summary: "Nice design." }))
  });
  const now = Date.now();
  env.store.lessonLog = {
    "how-the-web-works": [{ ts: now - 9 * day, score: 0.9 }], apis: [{ ts: now - 7 * day, score: 0.5 }], estimation: [{ ts: now - 5 * day, score: 0.7 }]
  };
  const st = await env.msg({ type: "getState" });
  assert.strictEqual(st.today.id, "mixed");
  assert.deepStrictEqual(env.store.daily.mixed, ["apis", "estimation", "how-the-web-works"]);
  let view = await env.msg({ type: "getLearn", kind: "design" });
  assert.strictEqual(view.item.title, "Mixed review");
  assert.deepStrictEqual(view.covers, ["APIs: REST, RPC and gRPC", "Back-of-the-envelope estimation", "How a request travels the web"]);
  view = await env.learn({ type: "generateLesson", id: "mixed", review: true });
  assert.strictEqual(view.walkthrough.system, "a URL shortener");
  assert.deepStrictEqual(view.walkthrough.parts.map((p) => [p.node, p.questions]), [["lb", [0]], ["r", [1, 2]]], "parts not in the diagram are dropped");
  assert.strictEqual(view.walkthrough.finalIndex, 3);
  assert.deepStrictEqual(view.questions.map((q) => q.type), ["mc", "order", "free", "draw"]);
  const board = { nodes: [{ id: "n1", label: "CDN", kind: "cdn" }, { id: "n2", label: "Redis", kind: "cache" }], edges: [["n1", "n2", ""]] };
  const pic = "data:image/png;base64,iVBORw0KGgo=";
  view = await env.learn({ type: "gradeLesson", id: "mixed", answers: [1, ["a", "b", "c"], "lock it", { board, text: "CDN in front", image: pic }] });
  const grading = env.nativeCalls.filter((c) => c.type === "ask").pop();
  assert.match(grading.prompt, /4\. \[Diagram\] Handle 50x reads\.\nMy answer: Diagram drawn on the board:\nBoxes: CDN; Redis \(cache\)/);
  assert.match(grading.prompt, /attached as picture 1/);
  assert.deepStrictEqual(grading.images, [pic], "the picture goes to the bridge");
  assert.deepStrictEqual(view.grade.results.map((r) => r.score), [10, 10, 6, 8]);
  assert.strictEqual(env.store.lessonLog.mixed[0].lessons.length, 3);
  assert.strictEqual(env.store.lessonAttempts.mixed[0].answers[3].image, true, "the picture itself isn't kept in history");
  assert.strictEqual((await env.msg({ type: "getState" })).progress.done, true, "a mixed review counts as the day's task");
});
