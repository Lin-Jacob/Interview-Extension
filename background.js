/* global Core, LeetCode, Claude, Prompts, Share, Quiz, Diagram, TOPICS, DESIGN_LESSONS, BEHAVIORAL, LESSON_QUIZZES */
// Background event page: syncs solves from LeetCode, blocks sites until the
// daily goal is met, picks problems from weak topics, and talks to Claude.

const SYNC_ALARM = "sync";
const STORAGE_DEFAULTS = {
  settings: Core.DEFAULT_SETTINGS,
  acList: [],
  localAccepts: {},
  revealed: {},
  attempts: {},
  knownSolved: {},
  profile: null,
  assessment: null,
  daily: null,
  convos: {},
  lastSync: 0,
  syncError: "",
  resolvedUsername: "",
  practiceDays: {},   // { "YYYY-MM-DD": task type } for each day the goal was met
  rampStartedAt: 0,
  acRates: {},        // { slug: acceptance % } cached from LeetCode, for easier ramp Mediums
  solveLog: {},       // { slug: { ts, title, difficulty, topics } } first accepted solve
  lessonLog: {},      // { lessonId: [{ ts, score }] } graded system design quizzes
  behavioralLog: {},  // { questionId: [{ ts, score }] } graded behavioral answers
  learnSessions: {},  // "design:<id>" / "behavioral:<id>" -> lesson text, answers, grade, Claude conversation
  lessonAttempts: {}, // { lessonId: [{ ts, questions, answers, results, score }] } last graded quizzes, for review questions
  gameGuard: null,    // last report to the game blocker: { at, enabled, done, guard, error }
  share: { at: 0, error: "", done: null, key: "" }, // shared dashboard: last push
  migrations: {}
};

const PROGRESS_KEYS = ["settings", "daily", "acList", "localAccepts", "revealed", "lessonLog", "behavioralLog"];

async function load(keys = Object.keys(STORAGE_DEFAULTS)) {
  const defaults = {};
  for (const k of keys) defaults[k] = STORAGE_DEFAULTS[k];
  const data = await browser.storage.local.get(defaults);
  if (data.settings) {
    data.settings = { ...Core.DEFAULT_SETTINGS, ...data.settings };
    Core.setDayStartHour(data.settings.dayStartHour);
  }
  return data;
}

function save(patch) {
  return browser.storage.local.set(patch);
}

// ---------- progress ----------

// Today's task type comes from the task already chosen for today (so a schedule
// change applies from tomorrow), else the weekday schedule. LeetCode days need
// `dailyGoal` accepted problems; design and behavioral days need one graded quiz
// or answer.
function progressFrom(s) {
  const type = todayType(s);
  const solved = Core.solvedTodaySlugs({
    acList: s.acList,
    localAccepts: s.localAccepts,
    revealed: s.revealed,
    countRevealed: s.settings.countRevealedSolutions
  });
  const start = Core.startOfDay();
  const doneToday = (log) => Object.values(log || {}).flat().filter((e) => e.ts >= start).length;
  const designToday = doneToday(s.lessonLog);
  const behavioralToday = doneToday(s.behavioralLog);
  const goal = type === "leetcode" ? Math.max(1, Number(s.settings.dailyGoal) || 1) : type === "sql" ? 2 : 1;
  // SQL days need a database problem plus one regular LeetCode problem;
  // LeetCode days count any accepted problem.
  const count = type === "leetcode" ? solved.length
    : type === "sql" ? Math.min(1, solved.filter(Core.isSqlProblem).length) + Math.min(1, solved.filter((x) => !Core.isSqlProblem(x)).length)
    : type === "design" ? designToday : behavioralToday;
  return { type, solved, designToday, behavioralToday, count, goal, done: count >= goal };
}

async function updateBadge() {
  const s = await load(PROGRESS_KEYS);
  const p = progressFrom(s);
  await browser.action.setBadgeText({ text: p.done ? "✓" : `${Math.min(p.count, p.goal)}/${p.goal}` });
  await browser.action.setBadgeBackgroundColor({ color: p.done ? "#2e7d32" : "#c62828" });
  return p;
}

// ---------- LeetCode sync ----------

async function resolveUsername(settings) {
  if (settings.username) return settings.username.trim();
  return LeetCode.currentUser();
}

async function sync({ forceProfile = false } = {}) {
  const s = await load();
  let username = "";
  try {
    username = await resolveUsername(s.settings);
    if (!username) {
      await save({ syncError: "Sign in to leetcode.com, or set your LeetCode username in settings.", lastSync: Date.now() });
      await afterStateChange();
      return;
    }
    const acList = await LeetCode.recentAccepted(username, 20);
    const patch = { acList, lastSync: Date.now(), syncError: "", resolvedUsername: username };
    const stale = !s.profile || Date.now() - s.profile.fetchedAt > 12 * 60 * 60 * 1000;
    if (forceProfile || stale || (s.profile && s.profile.username !== username)) {
      const prof = await LeetCode.skillProfile(username);
      patch.profile = { ...prof, username, fetchedAt: Date.now() };
    }
    // Re-read after the network calls so hints or accepts recorded meanwhile aren't overwritten.
    const fresh = await load(["knownSolved", "attempts"]);
    const knownSolved = { ...fresh.knownSolved };
    const attempts = { ...fresh.attempts };
    for (const sub of acList) {
      knownSolved[sub.titleSlug] = true;
      const a = attempts[sub.titleSlug];
      if (a && !a.solvedAt && Number(sub.timestamp) * 1000 >= (a.startedAt || 0) - 60000) {
        attempts[sub.titleSlug] = { ...a, solvedAt: Number(sub.timestamp) * 1000 };
      }
    }
    Object.assign(patch, { knownSolved, attempts });
    await save(patch);
    // Record first-solve times for the stats page.
    const { solveLog } = await load(["solveLog"]);
    for (const sub of acList) {
      if (solveLog[sub.titleSlug]) continue;
      let q = null;
      try { q = await LeetCode.question(sub.titleSlug); } catch { /* keep what we have */ }
      await logSolve(sub.titleSlug, Number(sub.timestamp) * 1000, {
        title: sub.title, difficulty: q ? q.difficulty : "",
        topics: Core.topicsForProblem(sub.titleSlug, q ? q.topicTags.map((t) => t.slug) : [])
      });
    }
    // (No second save of `patch` here: its `attempts` copy is stale by now and
    // would undo a hint recorded during these lookups.)
  } catch (e) {
    await save({ syncError: `Couldn't reach LeetCode: ${e.message}`, lastSync: Date.now() });
  }
  await afterStateChange();
}

// ---------- assessment & daily picks ----------

function strengthsFrom(s) {
  return Core.topicStrengths(s.profile ? s.profile.tagCounts : {}, s.attempts);
}

async function maybeCompleteAssessment(s) {
  if (!s.assessment || s.assessment.completedAt) return s.assessment;
  const covered = Core.assessmentCoverage(s.attempts, s.assessment);
  if (covered.size >= TOPICS.length) {
    const assessment = { ...s.assessment, completedAt: Date.now() };
    await save({ assessment });
    return assessment;
  }
  return s.assessment;
}

// LeetCode days the goal was met since the warm-up ramp started, not counting today.
function rampDaysDone(s) {
  const start = Core.dateKey(s.rampStartedAt || Date.now());
  const today = Core.dateKey();
  return Object.entries(s.practiceDays || {})
    .filter(([d, t]) => d >= start && d < today && (t === true || t === "leetcode")).length;
}

// Today's difficulty caps for the picks still to choose, after removing the
// ones already used by picks we keep (e.g. on a swap).
function rampCapsFor(s, goal, keep) {
  if (!s.settings.rampUp) return null;
  const caps = Core.rampCaps(rampDaysDone(s), goal);
  if (!caps) return null;
  for (const k of keep) {
    const i = caps.indexOf(k.difficulty);
    caps.splice(i >= 0 ? i : 0, 1);
  }
  return caps;
}

// Acceptance rates of each topic's next Medium, looked up once per problem and
// cached, so early ramp days can pick the easier Mediums. Offline: what's cached.
async function acceptanceRates(s, exclude) {
  const rates = { ...(s.acRates || {}) };
  let changed = false;
  for (const slug of Core.nextMediums(exclude)) {
    if (typeof rates[slug] === "number") continue;
    try {
      const r = await LeetCode.acceptanceRate(slug);
      if (r !== null) { rates[slug] = r; changed = true; }
    } catch { break; /* offline: use what we have */ }
  }
  if (changed) { s.acRates = rates; await save({ acRates: rates }); }
  return rates;
}

// `count` overrides the daily goal (SQL days add exactly one LeetCode problem).
async function generatePicks(s, { keep = [], avoid = [], count = null } = {}) {
  const exclude = new Set([
    ...Object.keys(s.knownSolved), ...Object.keys(s.attempts), ...Object.keys(s.revealed), ...avoid,
    ...keep.map((p) => p.slug)
  ]);
  const strengths = strengthsFrom(s);
  const covered = Core.assessmentCoverage(s.attempts, s.assessment);
  const avoidTopics = s.daily && s.daily.picks && s.daily.date !== Core.dateKey() ? s.daily.picks.map((p) => p.topicId) : [];
  const goal = count || Math.max(1, Number(s.settings.dailyGoal) || 2);
  const knownSolved = { ...s.knownSolved };
  let picks = [];
  if (s.settings.rampUp && !s.rampStartedAt) {
    s.rampStartedAt = Date.now();
    await save({ rampStartedAt: s.rampStartedAt });
  }
  const caps = rampCapsFor(s, goal, keep);
  const gentle = !!caps && caps.includes("Medium") && Core.rampGentle(rampDaysDone(s));
  const acRates = gentle ? await acceptanceRates(s, exclude) : {};
  // Skip problems LeetCode already marks as solved (works when signed in).
  for (let round = 0; round < 4 && picks.length < goal - keep.length; round++) {
    const batch = Core.pickDaily({
      strengths, exclude, assessment: s.assessment, covered, avoidTopics,
      count: goal - keep.length - picks.length,
      caps: caps ? caps.slice(picks.length) : null,
      gentle, acRates
    });
    if (!batch.length) break;
    for (const p of batch) {
      exclude.add(p.slug);
      let status = null;
      try { status = (await LeetCode.question(p.slug) || {}).status; } catch { /* offline: keep it */ }
      if (status === "ac") knownSolved[p.slug] = true;
      else picks.push(p);
    }
  }
  await save({ knownSolved });
  return keep.concat(picks);
}

// Next unsolved SQL problem in study-plan order (one a day).
async function generateSqlPicks(s, { avoid = [] } = {}) {
  const exclude = new Set([...Object.keys(s.knownSolved), ...Object.keys(s.attempts), ...Object.keys(s.revealed), ...avoid]);
  const knownSolved = { ...s.knownSolved };
  let pick = null;
  for (let round = 0; round < 6 && !pick; round++) {
    const p = Core.nextSqlPick(exclude);
    if (!p) break;
    exclude.add(p.slug);
    let status = null;
    try { status = (await LeetCode.question(p.slug) || {}).status; } catch { /* offline: keep it */ }
    if (status === "ac") knownSolved[p.slug] = true;
    else pick = p;
  }
  await save({ knownSolved });
  return pick ? [pick] : [];
}

// A SQL day: the next SQL problem plus one LeetCode problem picked like on a
// LeetCode day (weak topics, warm-up difficulty cap).
async function sqlDayPicks(s) {
  const sql = await generateSqlPicks(s);
  const lc = await generatePicks(s, { count: 1, avoid: sql.map((p) => p.slug) });
  return sql.concat(lc);
}

function todayType(s) {
  return s.daily && s.daily.date === Core.dateKey() && s.daily.type ? s.daily.type : Core.taskTypeFor(Date.now(), s.settings.schedule);
}

// Once today's task is chosen it stays for the whole day: extension updates,
// migrations and settings changes (schedule, warm-up, pick rules) only shape
// tomorrow's. The only changes are ones that add to the day, never replace it:
// a pre-1.15 SQL day gets its LeetCode problem, and a raised daily goal adds
// problems next to the ones already picked. Swaps are the user's own choice.
async function ensureDaily() {
  const s = await load();
  if (s.daily && s.daily.date === Core.dateKey() && s.daily.type) {
    const picks = s.daily.picks || [];
    if (s.daily.type === "sql" && !picks.some((p) => !Core.isSqlProblem(p.slug))) {
      const sqlKeep = picks.filter((p) => Core.isSqlProblem(p.slug));
      const daily = { ...s.daily, picks: sqlKeep.concat(await generatePicks(s, { count: 1, avoid: sqlKeep.map((p) => p.slug) })) };
      await save({ daily });
      return daily;
    }
    const goal = Math.max(1, Number(s.settings.dailyGoal) || 1);
    // Tried once per goal, so a short pool doesn't re-query LeetCode on every load.
    if (s.daily.type === "leetcode" && picks.length < goal && (s.daily.filledTo || 0) < goal) {
      const daily = { ...s.daily, filledTo: goal, picks: await generatePicks(s, { keep: picks, avoid: picks.map((p) => p.slug) }) };
      await save({ daily });
      return daily;
    }
    return s.daily;
  }
  const type = Core.taskTypeFor(Date.now(), s.settings.schedule);
  let daily;
  if (type === "leetcode") {
    daily = { date: Core.dateKey(), type, picks: await generatePicks(s) };
  } else if (type === "sql") {
    daily = { date: Core.dateKey(), type, picks: await sqlDayPicks(s) };
  } else {
    const { item, review, mixed } = type === "design" ? Core.nextLesson(s.lessonLog, Date.now(), { mixedEvery: s.settings.mixedReviewEvery }) : Core.nextBehavioral(s.behavioralLog);
    // Keep yesterday's LeetCode topics so tomorrow's picks can avoid repeating them.
    daily = { date: Core.dateKey(), type, itemId: item.id, review, picks: s.daily && s.daily.picks ? s.daily.picks : [] };
    if (mixed) daily.mixed = mixed;
  }
  await save({ daily });
  return daily;
}

async function startAssessment() {
  await save({ assessment: { startedAt: Date.now(), completedAt: null }, daily: null });
  await sync({ forceProfile: true });
  await ensureDaily();
}

async function swapPick(slug) {
  const s = await load();
  if (!s.daily) return;
  if (!s.daily || !Core.isCodingType(s.daily.type)) return;
  if (s.daily.type === "sql") {
    const avoid = [slug, ...s.daily.picks.map((p) => p.slug)];
    const others = s.daily.picks.filter((p) => p.slug !== slug);
    const fresh = Core.isSqlProblem(slug)
      ? await generateSqlPicks(s, { avoid })
      : await generatePicks(s, { count: 1, avoid });
    if (!fresh.length) return;
    // SQL problem first, then the LeetCode one.
    const picks = others.concat(fresh).sort((a, b) => Core.isSqlProblem(b.slug) - Core.isSqlProblem(a.slug));
    await save({ daily: { ...s.daily, picks } });
    return;
  }
  const keep = s.daily.picks.filter((p) => p.slug !== slug);
  const picks = await generatePicks(s, { keep, avoid: [slug] });
  await save({ daily: { ...s.daily, picks } });
}

// ---------- blocking ----------

async function shouldBlock(url) {
  const s = await load(PROGRESS_KEYS);
  if (progressFrom(s).done) return false;
  return Core.isBlockedUrl(url, Core.parseSiteList(s.settings.blockedSites));
}

function blockedPageUrl(target) {
  return browser.runtime.getURL(`pages/blocked.html?u=${encodeURIComponent(target)}`);
}

browser.webNavigation.onBeforeNavigate.addListener(async (details) => {
  if (details.frameId !== 0) return;
  if (await shouldBlock(details.url)) {
    browser.tabs.update(details.tabId, { url: blockedPageUrl(details.url) });
  }
});

// Catches tabs that were already open when the day rolled over or the extension loaded.
async function sweepTabs() {
  const tabs = await browser.tabs.query({});
  for (const t of tabs) {
    if (t.url && await shouldBlock(t.url)) browser.tabs.update(t.id, { url: blockedPageUrl(t.url) });
  }
}

async function afterStateChange() {
  const s = await load();
  await maybeCompleteAssessment(s);
  const p = await updateBadge();
  const today = Core.dateKey();
  if (p.done && !s.practiceDays[today]) await save({ practiceDays: { ...s.practiceDays, [today]: p.type } });
  if (!p.done) await sweepTabs();
  await reportGames(s.settings, p, s.gameGuard);
  // Not awaited: a slow or stopped dashboard shouldn't hold up saving or blocking.
  shareStats(s, p).catch(() => {});
}

// ---------- shared dashboard (practice with friends) ----------

// Sends this browser's stats summary to the friends dashboard, at most every
// couple of minutes unless today's task was just finished or `force` is set.
async function shareStats(s, p, { force = false } = {}) {
  const url = Share.normalizeUrl(s.settings.shareUrl);
  const name = Share.normalizeName(s.settings.shareName);
  if (!url || !name || !s.settings.sharePassword) return null;
  const share = { ...STORAGE_DEFAULTS.share, ...s.share };
  const key = `${url}|${name.toLowerCase()}`;
  const fresh = Date.now() - (share.at || 0) < Share.SYNC_EVERY_MS;
  if (!force && fresh && share.key === key && share.done === p.done) return null;
  const stats = await getStats();
  try {
    await Share.push(fetch, url, Share.summary(stats, p, name), s.settings.sharePassword);
    await save({ share: { at: Date.now(), error: "", done: p.done, key } });
  } catch (e) {
    await save({ share: { at: Date.now(), error: e.message, done: p.done, key } });
    if (force) throw e;
  }
  return (await load(["share"])).share;
}

// A long-lived bridge connection that reports each game the blocker closes, so
// today's task opens right here (outside programs can't open extension pages,
// and Windows may open links in another Firefox profile). Reconnected on
// every sync if it drops.
let gamePort = null;
function watchGameEvents() {
  if (gamePort || !browser.runtime.connectNative) return;
  try {
    gamePort = browser.runtime.connectNative(NATIVE_HOST);
  } catch {
    gamePort = null;
    return;
  }
  gamePort.onMessage.addListener((m) => {
    if (m && m.type === "gameClosed") showGameClosed(m.label).catch(() => {});
  });
  gamePort.onDisconnect.addListener(() => { gamePort = null; });
  gamePort.postMessage({ type: "watch" });
}

async function showGameClosed(label) {
  const tab = await browser.tabs.create({ url: browser.runtime.getURL(`pages/blocked.html?g=${encodeURIComponent(label || "Games")}`), active: true });
  if (tab && tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true }).catch(() => {});
}

// Tells the bridge's game blocker whether games are allowed today. Sent on
// every sync too, which also restarts the blocker if it was closed. Once
// blocking is off, one last report tells the blocker to stand down.
async function reportGames(settings, p, last) {
  const enabled = !!settings.blockGames;
  if (enabled) watchGameEvents();
  if (!enabled && !(last && last.enabled)) return;
  const report = { at: Date.now(), enabled, done: p.done };
  try {
    const r = await nativeCall({ type: "games", date: Core.dateKey(), dayStartHour: Core.getDayStartHour(), done: p.done, enabled, processes: Core.parseGameList(settings.blockedGames) });
    report.guard = r.guard || "";
  } catch (e) {
    report.error = e.message;
  }
  await save({ gameGuard: report });
}

// ---------- help (Claude) ----------

function htmlToText(html) {
  if (!html) return "";
  try {
    const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "</p>\n"), "text/html");
    return doc.body.textContent.replace(/\n{3,}/g, "\n\n").trim();
  } catch {
    return html.replace(/<[^>]+>/g, "");
  }
}

async function ensureProblemSession(slug, s) {
  const attempts = { ...s.attempts };
  const convos = { ...s.convos };
  if (!attempts[slug] || !convos[slug]) {
    let q = null;
    try { q = await LeetCode.question(slug); } catch { /* use slug as title */ }
    const tags = q ? q.topicTags.map((t) => t.slug) : [];
    if (!attempts[slug]) {
      attempts[slug] = {
        slug, title: q ? q.title : slug, difficulty: q ? q.difficulty : "",
        topics: Core.topicsForProblem(slug, tags),
        startedAt: Date.now(), hints: 0, questions: 0, revealed: false, solvedAt: null
      };
    }
    if (!convos[slug]) {
      const weakTopics = strengthsFrom(s).sort((a, b) => a.strength - b.strength).slice(0, 3).map((t) => t.name);
      convos[slug] = {
        system: Claude.buildSystemPrompt({
          problem: {
            frontendId: q && q.questionFrontendId, title: q ? q.title : slug, difficulty: q && q.difficulty,
            tags: q ? q.topicTags.map((t) => t.name) : [], statement: q ? htmlToText(q.content) : ""
          },
          weakTopics,
          hintsBeforeSolution: s.settings.hintsBeforeSolution
        }),
        messages: [],
        transcript: [],
        updatedAt: Date.now()
      };
    }
  }
  // Keep only the 40 most recent conversations.
  const slugs = Object.keys(convos).sort((a, b) => convos[b].updatedAt - convos[a].updatedAt);
  for (const old of slugs.slice(40)) delete convos[old];
  return { attempts, convos };
}

function sessionView(slug, s) {
  const a = s.attempts[slug];
  const c = s.convos[slug];
  const need = Number(s.settings.hintsBeforeSolution) || 5;
  return {
    slug,
    hints: a ? a.hints : 0,
    hintsBeforeSolution: need,
    canReveal: !!a && (a.hints >= need),
    revealed: !!(a && a.revealed),
    solved: !!(a && a.solvedAt) || !!s.localAccepts[slug],
    transcript: c ? c.transcript : [],
    hasApiKey: !!s.settings.apiKey,
    helpMode: s.settings.helpMode,
    aiName: aiName(s.settings),
    countRevealed: !!s.settings.countRevealedSolutions
  };
}

async function help({ slug, kind, text, code, language }) {
  let s = await load();
  const need = Number(s.settings.hintsBeforeSolution) || 5;
  const { attempts, convos } = await ensureProblemSession(slug, s);
  await save({ attempts, convos });
  const attempt = attempts[slug];
  const convo = convos[slug];
  if (kind === "solution" && attempt.hints < need) {
    throw new Error(`Use ${need - attempt.hints} more hint(s) before the solution unlocks.`);
  }
  const turn = Claude.userTurn({
    kind, hintNumber: attempt.hints + 1, hintsBeforeSolution: need, text, code, language
  });
  const messages = convo.messages.concat([turn]);
  let answer;
  let assistantMessage = null;
  let claudeSessionId = convo.claudeSessionId || null;
  if (s.settings.helpMode === "claudecode") {
    ({ text: answer, sessionId: claudeSessionId } = await askClaudeCode({
      system: convo.system, turn, sessionId: claudeSessionId, hintsAlreadyUsed: attempt.hints, provider: aiTool(s.settings)
    }));
  } else {
    const effort = kind === "solution" ? "high" : "medium";
    ({ text: answer, assistantMessage } = await Claude.send({
      apiKey: s.settings.apiKey, model: s.settings.model, system: convo.system, messages, effort
    }));
  }

  // Reload so a sync that ran during the API call isn't overwritten.
  s = await load();
  const a = { ...s.attempts[slug] };
  if (kind === "hint") a.hints = (a.hints || 0) + 1;
  if (kind === "question") a.questions = (a.questions || 0) + 1;
  const revealed = { ...s.revealed };
  if (kind === "solution") { a.revealed = true; revealed[slug] = Date.now(); }
  const c = { ...s.convos[slug] };
  if (assistantMessage) c.messages = messages.concat([assistantMessage]);
  if (claudeSessionId) c.claudeSessionId = claudeSessionId;
  const label = kind === "hint" ? `Hint ${a.hints}` : kind === "solution" ? "Solution" : "Question";
  c.transcript = (c.transcript || []).concat([
    { role: "user", label, text: kind === "question" ? text : "" },
    { role: "assistant", label, text: answer }
  ]);
  c.updatedAt = Date.now();
  await save({
    attempts: { ...s.attempts, [slug]: a },
    convos: { ...s.convos, [slug]: c },
    revealed
  });
  await afterStateChange();
  return sessionView(slug, await load());
}

// ---------- Claude Code bridge (native messaging) ----------

const NATIVE_HOST = "leetcode_daily_lock_claude";

// Which AI tool the bridge runs: "claude" (Claude Code) or "codex" (OpenAI
// Codex CLI, signed in with a ChatGPT plan).
function aiTool(settings) { return settings && settings.aiTool === "codex" ? "codex" : "claude"; }
// The name shown on buttons and panels.
function aiName(settings) { return settings && settings.helpMode === "claudecode" && aiTool(settings) === "codex" ? "ChatGPT" : "Claude"; }

// Asks and pings carry `provider` ("claude" or "codex") from the caller.
async function nativeCall(message) {
  let r;
  try {
    r = await browser.runtime.sendNativeMessage(NATIVE_HOST, message);
  } catch (e) {
    const m = String(e && e.message || e);
    if (/no such native application|not found|access to the specified native/i.test(m)) {
      throw new Error("The AI bridge isn't installed yet. Open the extension settings for the one-time setup.");
    }
    throw new Error(`Couldn't reach the AI bridge: ${m}`);
  }
  if (!r || !r.ok) throw new Error((r && r.error) || "The AI bridge returned nothing.");
  return r;
}

// Resumes the problem's Claude Code conversation; if it's gone, starts a new one
// that knows how many hints were already used.
async function askClaudeCode({ system, turn, sessionId, hintsAlreadyUsed, provider }) {
  if (sessionId) {
    try {
      return await nativeCall({ type: "ask", provider, system, prompt: turn.content, sessionId });
    } catch (e) {
      if (!/conversation|session/i.test(e.message)) throw e;
    }
  }
  const note = hintsAlreadyUsed ? Prompts.hintsAlreadyUsedNote(hintsAlreadyUsed) + "\n\n" : "";
  return nativeCall({ type: "ask", provider, system, prompt: note + turn.content });
}

// claude.ai mode: build the prompt, count the hint, and open or focus the
// claude.ai tab for this problem. The content script copies the prompt.
// slug -> tabId of the chat opened for it, kept in session storage because the
// event page can unload between hints.
async function existingClaudeTab(slug) {
  const { claudeTabs = {} } = await browser.storage.session.get("claudeTabs");
  const id = claudeTabs[slug];
  if (id === undefined) return null;
  try {
    const tab = await browser.tabs.get(id);
    return tab.url && tab.url.startsWith("https://claude.ai/") ? tab : null;
  } catch {
    return null;
  }
}

async function handoff({ slug, kind, text, code, language }) {
  let s = await load();
  const need = Number(s.settings.hintsBeforeSolution) || 5;
  const { attempts, convos } = await ensureProblemSession(slug, s);
  const attempt = attempts[slug];
  if (kind === "solution" && attempt.hints < need) {
    throw new Error(`Use ${need - attempt.hints} more hint(s) before the solution unlocks.`);
  }
  const tab = await existingClaudeTab(slug);
  const turn = Claude.userTurn({
    kind, hintNumber: attempt.hints + 1, hintsBeforeSolution: need, text, code, language
  });
  const prompt = Claude.handoffPrompt({
    system: convos[slug].system, turn, newChat: !tab, hintsAlreadyUsed: attempt.hints
  });

  const a = { ...attempt };
  if (kind === "hint") a.hints = (a.hints || 0) + 1;
  if (kind === "question") a.questions = (a.questions || 0) + 1;
  const revealed = { ...s.revealed };
  if (kind === "solution") { a.revealed = true; revealed[slug] = Date.now(); }
  const c = { ...convos[slug] };
  const label = kind === "hint" ? `Hint ${a.hints}` : kind === "solution" ? "Solution" : "Question";
  c.transcript = (c.transcript || []).concat([
    { role: "user", label, text: kind === "question" ? text : "" },
    { role: "assistant", label, text: `${label} prompt sent to claude.ai.` }
  ]);
  c.updatedAt = Date.now();
  await save({ attempts: { ...attempts, [slug]: a }, convos: { ...convos, [slug]: c }, revealed });

  if (tab) {
    await browser.tabs.update(tab.id, { active: true });
    await browser.windows.update(tab.windowId, { focused: true }).catch(() => {});
  } else {
    const created = await browser.tabs.create({ url: "https://claude.ai/new" });
    const { claudeTabs = {} } = await browser.storage.session.get("claudeTabs");
    await browser.storage.session.set({ claudeTabs: { ...claudeTabs, [slug]: created.id } });
  }
  await afterStateChange();
  return { prompt, newChat: !tab, session: sessionView(slug, await load()) };
}

async function markAccepted(slug, title) {
  const s = await load();
  const localAccepts = { ...s.localAccepts, [slug]: Date.now() };
  const knownSolved = { ...s.knownSolved, [slug]: true };
  const attempts = { ...s.attempts };
  let q = null;
  if (!attempts[slug] || !s.solveLog[slug]) {
    try { q = await LeetCode.question(slug); } catch { /* ignore */ }
  }
  const tags = q ? q.topicTags.map((t) => t.slug) : [];
  if (!attempts[slug]) {
    attempts[slug] = {
      slug, title: (q && q.title) || title || slug, difficulty: q ? q.difficulty : "", topics: Core.topicsForProblem(slug, tags),
      startedAt: Date.now(), hints: 0, questions: 0, revealed: false, solvedAt: null
    };
  }
  if (!s.solveLog[slug]) {
    await logSolve(slug, Date.now(), {
      title: (q && q.title) || attempts[slug].title || title, difficulty: (q && q.difficulty) || attempts[slug].difficulty,
      topics: attempts[slug].topics
    });
  }
  if (!attempts[slug].solvedAt) attempts[slug] = { ...attempts[slug], solvedAt: Date.now() };
  // Drop accepts older than a week to keep storage small.
  for (const [k, ts] of Object.entries(localAccepts)) if (Date.now() - ts > 7 * Core.DAY_MS) delete localAccepts[k];
  await save({ localAccepts, knownSolved, attempts });
  await afterStateChange();
  setTimeout(() => sync(), 5000);
}

// ---------- stats log ----------

async function logSolve(slug, ts, info) {
  const { solveLog } = await load(["solveLog"]);
  if (solveLog[slug] && solveLog[slug].ts <= ts) return;
  await save({ solveLog: { ...solveLog, [slug]: { ts, ...info } } });
}

async function getStats() {
  const s = await load();
  // Merge hint usage from attempts into the solve log.
  const solveLog = {};
  for (const [slug, e] of Object.entries(s.solveLog)) {
    const a = s.attempts[slug] || {};
    solveLog[slug] = { ...e, hints: a.hints || 0, revealed: !!a.revealed, topics: e.topics && e.topics.length ? e.topics : a.topics || [] };
  }
  return Core.computeStats({ solveLog, lessonLog: s.lessonLog, behavioralLog: s.behavioralLog, practiceDays: s.practiceDays });
}

// ---------- Claude for lessons and grading ----------

// One conversation turn through whichever route the settings choose. `convo`
// holds the route's state ({ sessionId } for Claude Code, { messages } for the
// API) and is updated in place.
async function converse(convo, { system, prompt, images, effort = "medium" }) {
  const s = await load(["settings"]);
  const mode = s.settings.helpMode;
  if (mode === "claudecode") {
    let r;
    if (convo.sessionId) {
      try { r = await nativeCall({ type: "ask", provider: aiTool(s.settings), system, prompt, images, sessionId: convo.sessionId }); }
      catch (e) { if (!/conversation|session/i.test(e.message)) throw e; }
    }
    if (!r) r = await nativeCall({ type: "ask", provider: aiTool(s.settings), system, images, prompt: (convo.context ? convo.context + "\n\n" : "") + prompt });
    convo.sessionId = r.sessionId;
    return r.text;
  }
  if (mode === "api") {
    // Pictures go in the API request but not the saved conversation, to keep storage small.
    const content = images && images.length ? Claude.withImages(prompt, images) : prompt;
    const messages = (convo.messages || []).concat([{ role: "user", content }]);
    const r = await Claude.send({ apiKey: s.settings.apiKey, model: s.settings.model, system, messages, effort });
    convo.messages = messages.slice(0, -1).concat([{ role: "user", content: prompt + (content !== prompt ? `\n\n(${images.length} picture(s) attached)` : "") }, r.assistantMessage]);
    return r.text;
  }
  throw new Error("Lessons and grading need an AI to answer here. In settings, choose \"Claude Code or ChatGPT (Codex) on this computer\" (your Pro or Plus plan) or an API key.");
}

// Pulls a JSON object out of a reply that may have code fences or extra text.
function parseJsonReply(text) {
  const t = String(text || "").replace(/```(?:json)?/g, "");
  const b = t.lastIndexOf("}");
  // Text before the object can contain braces too, so try each opening brace.
  for (let a = t.indexOf("{"); a >= 0 && a < b; a = t.indexOf("{", a + 1)) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch { /* try the next brace */ }
  }
  throw new Error("The AI's reply wasn't in the expected format. Try again.");
}

// One Claude turn for a lesson or grade. In Claude Code mode the call can take
// longer than Firefox keeps an idle event page alive (which lost the result
// before it was saved), so the first call returns { ask } and the learn page
// runs it through the bridge (lib/learnstep.js) and calls again with `reply`.
async function claudeTurn(convo, { system, prompt, images }, reply) {
  if (reply) {
    if (reply.sessionId) convo.sessionId = reply.sessionId;
    return { text: String(reply.text || "") };
  }
  const { settings } = await load(["settings"]);
  if (settings.helpMode === "claudecode") {
    const ask = { system, prompt, sessionId: convo.sessionId || null, context: convo.context || "", provider: aiTool(settings) };
    if (images && images.length) ask.images = images;
    return { ask };
  }
  return { text: await converse(convo, { system, prompt, images }) };
}

// The prompt wording is in lib/prompts.js, shared by every AI tool.
const { LESSON_SYSTEM, COACH_SYSTEM, LESSON_CHAT_SYSTEM } = Prompts;

// The fixed quiz for a lesson (lib/quizzes.js), the same whichever AI writes it.
function lessonQuiz(id) { return Quiz.normalizeAll(LESSON_QUIZZES[id]); }

function lessonById(id) { return id === Core.MIXED_ID ? Core.MIXED_REVIEW : DESIGN_LESSONS.find((l) => l.id === id); }
function questionById(id) { return BEHAVIORAL.find((q) => q.id === id); }

async function updateLearnSession(key, patch) {
  const { learnSessions } = await load(["learnSessions"]);
  const next = { ...learnSessions, [key]: { ...(learnSessions[key] || {}), ...patch, updatedAt: Date.now() } };
  const keys = Object.keys(next).sort((a, b) => next[b].updatedAt - next[a].updatedAt);
  for (const old of keys.slice(30)) delete next[old];
  await save({ learnSessions: next });
  return next[key];
}

// Saved graded quizzes for a lesson, oldest first. Quizzes graded before 1.19
// only live in the lesson's last session, so that counts too.
function pastAttempts(s, id) {
  const saved = (s.lessonAttempts || {})[id] || [];
  if (saved.length) return saved;
  const old = (s.learnSessions || {})[`design:${id}`];
  if (old && old.grade && old.answers && old.questions) {
    return [{ ts: old.updatedAt || old.createdAt || 0, questions: Quiz.normalizeAll(old.questions), answers: old.answers, results: old.grade.results || [], score: old.grade.score || 0 }];
  }
  return [];
}

// The lessons a mixed review covers: today's pick, the one saved with the
// session, or a fresh pick.
function mixedLessonIds(s) {
  const session = (s.learnSessions || {})[`design:${Core.MIXED_ID}`] || {};
  const ids = (s.daily && s.daily.type === "design" && s.daily.itemId === Core.MIXED_ID && s.daily.mixed) || session.mixed || Core.mixedReviewLessons(s.lessonLog);
  return ids.filter((id) => DESIGN_LESSONS.some((l) => l.id === id));
}

// Today's item for a type, or a specific item (`id`), or the next one for extra practice.
async function getLearn({ type, id, next }) {
  await ensureDaily();
  const s = await load();
  const log = type === "design" ? s.lessonLog : s.behavioralLog;
  let itemId = id;
  let review = false;
  if (!itemId && !next && s.daily && s.daily.type === type) { itemId = s.daily.itemId; review = !!s.daily.review; }
  if (!itemId) {
    const pick = type === "design" ? Core.nextLesson(log) : Core.nextBehavioral(log);
    // For extra practice, skip whatever was already done today.
    const start = Core.startOfDay();
    const doneToday = new Set(Object.entries(log).filter(([, e]) => e.some((x) => x.ts >= start)).map(([k]) => k));
    const list = type === "design" ? DESIGN_LESSONS : BEHAVIORAL;
    const alt = doneToday.has(pick.item.id) ? list.find((x) => !doneToday.has(x.id) && !(log[x.id] || []).length) : null;
    itemId = (alt || pick.item).id;
    review = alt ? false : pick.review;
  }
  if (type === "design" && itemId === Core.MIXED_ID) review = true;
  const item = type === "design" ? lessonById(itemId) : questionById(itemId);
  if (!item) throw new Error("Unknown lesson.");
  const session = s.learnSessions[`${type}:${itemId}`] || {};
  const fresh = session.createdAt && Core.dateKey(session.createdAt) === Core.dateKey() ? session : {};
  const history = (log[itemId] || []).map((e) => ({ ts: e.ts, score: e.score }));
  const progress = progressFrom(s);
  const out = {
    type, item, review, history,
    isToday: !!(s.daily && s.daily.type === type && s.daily.itemId === itemId),
    body: fresh.body || null, questions: fresh.questions ? Quiz.normalizeAll(fresh.questions) : null,
    answers: fresh.answers || null, grade: fresh.grade || null,
    sessionId: fresh.createdAt || null, aiQuiz: !!fresh.aiQuiz, walkthrough: fresh.walkthrough || null,
    chat: fresh.chat || [],
    helpMode: s.settings.helpMode, aiName: aiName(s.settings), progress,
    position: type === "design" && itemId !== Core.MIXED_ID ? DESIGN_LESSONS.findIndex((l) => l.id === itemId) + 1 : null,
    total: type === "design" ? DESIGN_LESSONS.length : BEHAVIORAL.length
  };
  if (type === "design" && itemId === Core.MIXED_ID) {
    out.covers = (fresh.mixed || mixedLessonIds(s)).map((x) => lessonById(x)).filter(Boolean).map((l) => l.title);
  } else if (type === "design") {
    out.pastAttempts = pastAttempts(s, itemId).length;
  }
  return out;
}

// Splits a reply into the lesson Markdown and the quiz in the ```json block at its end.
function splitLessonAndQuiz(text) {
  const t = String(text || "");
  const at = t.lastIndexOf("```json");
  if (at < 0) {
    // No fence: maybe the JSON object is just at the end.
    const q = t.lastIndexOf("{\"quiz\"");
    if (q < 0) return { body: lessonBody(t), quiz: [] };
    let quiz = [];
    try { quiz = parseJsonReply(t.slice(q)).quiz || []; } catch { /* no quiz */ }
    return { body: lessonBody(t.slice(0, q)), quiz: Quiz.normalizeAll(quiz) };
  }
  let quiz = [];
  try { quiz = parseJsonReply(t.slice(at)).quiz || []; } catch { /* no quiz */ }
  return { body: lessonBody(t.slice(0, at)), quiz: Quiz.normalizeAll(quiz) };
}

// A usable AI-written quiz has a few auto-checked questions and at most 2
// written ones, so the AI can't turn it back into an essay test.
function usableAiQuiz(quiz) {
  const ai = quiz.filter(Quiz.isAiGraded).length;
  return quiz.length >= 4 && quiz.length - ai >= 3 ? quiz.slice(0, 10) : null;
}

async function generateLesson({ id, review, reply }) {
  const lesson = lessonById(id);
  if (!lesson) throw new Error("Unknown lesson.");
  const s = await load();
  const mixed = id === Core.MIXED_ID ? mixedLessonIds(s) : null;
  if (mixed && mixed.length < 2) throw new Error("Mixed review needs at least two finished lessons.");
  const attempts = mixed ? [] : pastAttempts(s, id);
  // First attempts get the fixed quiz. Reviews (with saved answers) and mixed
  // reviews get a new quiz the AI writes from the old answers.
  const aiQuiz = !!mixed || (!!review && attempts.length > 0);
  const fixed = mixed ? mixed.flatMap((x) => lessonQuiz(x).filter((q) => !Quiz.isAiGraded(q)).slice(0, 3)) : lessonQuiz(id);
  if (!fixed.length) throw new Error("This lesson has no quiz yet.");
  let prompt;
  if (mixed) {
    const st = s;
    prompt = Prompts.walkthroughPrompt({ items: mixed.map((x) => ({ lesson: lessonById(x), attempt: pastAttempts(st, x).slice(-1)[0] || null })) });
  } else if (aiQuiz) {
    prompt = Prompts.reviewLessonPrompt({ lesson, attempts });
  } else {
    prompt = Prompts.lessonPrompt({ lesson, questions: fixed, review });
  }
  const convo = {};
  const { ask, text } = await claudeTurn(convo, { system: LESSON_SYSTEM, prompt }, reply);
  if (ask) return { ask };
  let body;
  let questions = fixed;
  let wroteQuiz = false;
  let walkthrough = null;
  if (mixed) {
    ({ walkthrough, questions, body } = parseWalkthrough(text, mixed));
    wroteQuiz = true;
  } else if (aiQuiz) {
    const split = splitLessonAndQuiz(text);
    body = split.body;
    const quiz = usableAiQuiz(split.quiz);
    if (quiz) { questions = quiz; wroteQuiz = true; }
  } else {
    body = lessonBody(text);
  }
  if (!body) throw new Error("The AI's lesson was empty. Try again.");
  // If the conversation is lost before grading, this context lets a new one grade fairly.
  convo.context = Prompts.lessonContext({ body, questions });
  await updateLearnSession(`design:${id}`, { createdAt: Date.now(), body, questions, aiQuiz: wroteQuiz, mixed: mixed || null, walkthrough, answers: null, grade: null, convo, chat: null, chatConvo: null });
  return getLearn({ type: "design", id });
}

// A mixed review's "design a system together" reply: the architecture, the
// parts to click into with their questions, and the drawing-board task.
// Returns { walkthrough, questions, body }; questions are all parts' questions
// in order, then the final design task.
function parseWalkthrough(text, lessonIds) {
  const raw = parseJsonReply(text);
  const diagram = Diagram.normalize(raw.diagram);
  if (!diagram) throw new Error("The AI's design had no diagram. Try again.");
  const nodeIds = new Set(diagram.nodes.map((n) => n.id));
  const questions = [];
  const parts = [];
  for (const p of Array.isArray(raw.parts) ? raw.parts : []) {
    if (!p || !nodeIds.has(String(p.node)) || parts.some((x) => x.node === String(p.node))) continue;
    const qs = Quiz.normalizeAll(p.quiz).filter((q) => q.type !== "draw").slice(0, 3);
    const idx = qs.map((q) => questions.push(q) - 1);
    parts.push({
      node: String(p.node), title: String(p.title || p.node).slice(0, 60),
      lesson: lessonIds.includes(p.lesson) ? p.lesson : null,
      body: lessonBody(String(p.body || "")), questions: idx
    });
  }
  if (parts.length < 2 || questions.length < 3) throw new Error("The AI's design walkthrough was incomplete. Try again.");
  const finalQ = String((raw.final && raw.final.q) || "").trim();
  const finalIndex = finalQ ? questions.push({ type: "draw", q: finalQ }) - 1 : null;
  const walkthrough = { system: String(raw.system || "a system").slice(0, 60), intro: lessonBody(String(raw.intro || "")), diagram, parts, finalIndex };
  const body = [`# Designing ${walkthrough.system}`, walkthrough.intro, ...parts.map((p) => `## ${p.title}\n\n${p.body}`)].join("\n\n");
  return { walkthrough, questions, body };
}

// The lesson is plain Markdown. Some tools wrap it in a code fence or, out of
// habit, in a JSON object with a "body" field, so unwrap both.
function lessonBody(text) {
  let t = String(text || "").trim();
  const fenced = t.match(/^```(?:markdown|md|json)?\s*\n([\s\S]*?)\n```$/);
  if (fenced) t = fenced[1].trim();
  if (t.startsWith("{")) {
    try { const d = JSON.parse(t); if (d && typeof d.body === "string") t = d.body.trim(); } catch { /* it's Markdown */ }
  }
  return t;
}

// Checks the auto-graded answers here, and builds the prompt for the written
// and diagram ones. Returns { results, aiItems, images }.
function checkQuiz(questions, answers) {
  const results = [];
  const aiItems = [];
  const images = [];
  questions.forEach((q, i) => {
    const a = (answers || [])[i];
    if (!Quiz.isAiGraded(q)) {
      const r = Quiz.scoreLocal(q, a);
      const full = r.score === 1;
      results[i] = {
        score: Math.round(r.score * 10),
        feedback: Quiz.answered(q, a) ? (q.why || "") : "No answer.",
        modelAnswer: full ? "" : Quiz.correctText(q),
        auto: true
      };
    } else if (!Quiz.answered(q, a)) {
      results[i] = { score: 0, feedback: "No answer.", modelAnswer: "" };
    } else {
      const item = { n: i + 1, question: q, answer: Quiz.answerText(q, a), image: 0 };
      if (q.type === "draw" && a && typeof a.image === "string" && a.image.startsWith("data:image/")) {
        images.push(a.image);
        item.image = images.length;
      }
      aiItems.push(item);
    }
  });
  return { results, aiItems, images };
}

async function gradeLesson({ id, answers, reply }) {
  const { learnSessions } = await load(["learnSessions"]);
  const session = learnSessions[`design:${id}`];
  if (!session || !session.questions) throw new Error("Open the lesson first.");
  const questions = Quiz.normalizeAll(session.questions);
  const { results, aiItems, images } = checkQuiz(questions, answers);
  const convo = { ...(session.convo || {}) };
  let summary = "";
  if (aiItems.length) {
    const { ask, text } = await claudeTurn(convo, {
      system: LESSON_SYSTEM,
      prompt: Prompts.gradeLessonPrompt({ items: aiItems }),
      images
    }, reply);
    if (ask) return { ask };
    const g = parseJsonReply(text);
    const got = Array.isArray(g.results) ? g.results : [];
    aiItems.forEach((it, k) => {
      const r = got.find((x) => Number(x && x.n) === it.n) || got[k];
      if (!r) throw new Error("The AI's grade was incomplete. Try again.");
      results[it.n - 1] = { score: Math.max(0, Math.min(10, Math.round(Number(r.score) || 0))), feedback: String(r.feedback || ""), modelAnswer: String(r.modelAnswer || "") };
    });
    summary = String(g.summary || "");
  }
  const score = results.reduce((a, r) => a + r.score, 0) / (questions.length * 10);
  const grade = { results, score, summary: summary || Prompts.summaryNote(score) };
  await updateLearnSession(`design:${id}`, { answers, grade, convo });
  const s = await load(["lessonLog", "lessonAttempts"]);
  const ts = Date.now();
  const entry = { ts, score };
  if (id === Core.MIXED_ID && session.mixed) entry.lessons = session.mixed;
  const attempt = { ts, questions, answers: questions.map((q, i) => Quiz.storableAnswer(q, (answers || [])[i])), results: results.map(({ score: sc, feedback }) => ({ score: sc, feedback })), score };
  await save({
    lessonLog: { ...s.lessonLog, [id]: (s.lessonLog[id] || []).concat([entry]) },
    lessonAttempts: { ...s.lessonAttempts, [id]: (s.lessonAttempts[id] || []).concat([attempt]).slice(-3) }
  });
  await afterStateChange();
  return getLearn({ type: "design", id });
}

// ---------- Ask Claude beside a system design lesson ----------

function lessonChatContext(session) {
  return Prompts.lessonContext({ body: session.body, questions: session.questions || [] });
}

function gradeContext(session) {
  return Prompts.gradeContext(session);
}

// One chat turn. Like grading, the Claude Code call runs from the learn page
// (`ask`, then again with `reply`), so this never waits on the bridge itself.
async function lessonChat({ id, text, reply }) {
  const key = `design:${id}`;
  const question = String(text || "").trim();
  if (!question) throw new Error("Type a question first.");
  const { learnSessions } = await load(["learnSessions"]);
  const session = learnSessions[key];
  if (!session || !session.body) throw new Error("Open the lesson first.");
  const graded = !!session.grade;
  const prev = session.chatConvo || {};
  const convo = { sessionId: prev.sessionId || null, messages: prev.messages, sawGrade: !!prev.sawGrade };
  const fresh = !convo.sessionId && !(convo.messages && convo.messages.length);
  // A new conversation gets the lesson in its first prompt. A resumed Claude Code
  // one keeps it as `context` in case the session is gone and has to start over.
  const background = lessonChatContext(session);
  convo.context = fresh ? "" : background + (graded ? "\n\n" + gradeContext(session) : "");
  const prompt = Prompts.lessonChatTurn({
    graded, question,
    background: fresh ? background : "",
    gradeNote: graded && (fresh || !convo.sawGrade) ? gradeContext(session) : ""
  });
  const { ask, text: answer } = await claudeTurn(convo, { system: LESSON_CHAT_SYSTEM, prompt }, reply);
  if (ask) return { ask };
  if (!answer.trim()) throw new Error("The AI didn't answer. Try again.");
  // Re-read: grading may have finished while Claude was answering.
  const latest = (await load(["learnSessions"])).learnSessions[key] || {};
  const chat = (latest.chat || []).concat([{ role: "user", text: question }, { role: "assistant", text: answer.trim() }]).slice(-40);
  await updateLearnSession(key, { chat, chatConvo: { sessionId: convo.sessionId || null, messages: convo.messages, sawGrade: convo.sawGrade || graded } });
  return { chat };
}

async function gradeBehavioral({ id, answer, reply }) {
  const q = questionById(id);
  if (!q) throw new Error("Unknown question.");
  if (!String(answer || "").trim()) throw new Error("Write your answer first.");
  const convo = {};
  const { ask, text } = await claudeTurn(convo, {
    system: COACH_SYSTEM,
    prompt: Prompts.behavioralPrompt({ question: q.question, tip: q.tip, scenario: q.scenario, answer })
  }, reply);
  if (ask) return { ask };
  const grade = parseJsonReply(text);
  grade.score = Math.max(0, Math.min(10, Number(grade.score) || 0)) / 10;
  await updateLearnSession(`behavioral:${id}`, { createdAt: Date.now(), answers: [answer], grade, convo });
  const { behavioralLog } = await load(["behavioralLog"]);
  await save({ behavioralLog: { ...behavioralLog, [id]: (behavioralLog[id] || []).concat([{ ts: Date.now(), score: grade.score }]) } });
  await afterStateChange();
  return getLearn({ type: "behavioral", id });
}

// ---------- state for the UI ----------

async function getState() {
  await ensureDaily();
  const s = await load();
  const progress = progressFrom(s);
  const strengths = strengthsFrom(s);
  const covered = Core.assessmentCoverage(s.attempts, s.assessment);
  const { apiKey, sharePassword, ...publicSettings } = s.settings;
  return {
    settings: { ...publicSettings, hasApiKey: !!apiKey, hasSharePassword: !!sharePassword },
    progress,
    picks: s.daily && Core.isCodingType(s.daily.type) ? s.daily.picks.map((p) => ({ ...p, solvedToday: progress.solved.includes(p.slug) })) : [],
    today: s.daily && !Core.isCodingType(s.daily.type)
      ? { type: s.daily.type, id: s.daily.itemId, review: !!s.daily.review,
          title: s.daily.type === "design" ? (lessonById(s.daily.itemId) || {}).title : (questionById(s.daily.itemId) || {}).question }
      : { type: s.daily ? s.daily.type : "leetcode" },
    strengths,
    ramp: s.settings.rampUp && Core.rampStage(rampDaysDone(s))
      ? { ...Core.rampStage(rampDaysDone(s)), maxDifficulty: Core.rampCaps(rampDaysDone(s), progress.goal).includes("Medium") ? "Medium" : "Easy" }
      : null,
    profile: s.profile ? { byDifficulty: s.profile.byDifficulty, fetchedAt: s.profile.fetchedAt, username: s.profile.username } : null,
    assessment: s.assessment ? { ...s.assessment, covered: [...covered], total: TOPICS.length } : null,
    excludeSlugs: [...new Set([...Object.keys(s.knownSolved), ...Object.keys(s.attempts), ...Object.keys(s.revealed)])],
    attempts: Object.values(s.attempts).sort((a, b) => b.startedAt - a.startedAt).slice(0, 50),
    lastSync: s.lastSync,
    syncError: s.syncError,
    gameGuard: s.gameGuard,
    share: { at: s.share.at, error: s.share.error, url: Share.normalizeUrl(s.settings.shareUrl) },
    username: s.resolvedUsername
  };
}

async function saveSettings(patch) {
  const s = await load(["settings"]);
  const settings = { ...s.settings, ...patch };
  if (patch.apiKey === undefined) settings.apiKey = s.settings.apiKey;
  if (!patch.sharePassword) settings.sharePassword = s.settings.sharePassword;
  settings.blockedSites = Core.parseSiteList(settings.blockedSites);
  settings.blockedGames = Core.parseGameList(settings.blockedGames);
  settings.blockGames = !!settings.blockGames;
  if (!["claudeai", "claudecode", "api"].includes(settings.helpMode)) settings.helpMode = "claudecode";
  settings.aiTool = aiTool(settings);
  settings.dailyGoal = Math.min(10, Math.max(1, Number(settings.dailyGoal) || 1));
  settings.dayStartHour = Core.setDayStartHour(settings.dayStartHour);
  settings.mixedReviewEvery = [0, 3, 4, 5, 6].includes(Number(settings.mixedReviewEvery)) ? Number(settings.mixedReviewEvery) : Core.DEFAULT_SETTINGS.mixedReviewEvery;
  if (!Array.isArray(settings.schedule) || settings.schedule.length !== 7) settings.schedule = Core.DEFAULT_SETTINGS.schedule;
  settings.schedule = settings.schedule.map((t) => (Core.TASK_TYPES.includes(t) ? t : "leetcode"));
  settings.shareName = Share.normalizeName(settings.shareName);
  settings.shareUrl = Share.normalizeUrl(settings.shareUrl);
  settings.hintsBeforeSolution = Math.min(10, Math.max(1, Number(settings.hintsBeforeSolution) || 5));
  const usernameChanged = patch.username !== undefined && patch.username !== s.settings.username;
  const rampChanged = patch.rampUp !== undefined && !!patch.rampUp !== !!s.settings.rampUp;
  await save({ settings });
  // New dashboard login details: send right away on the next state change.
  if (["shareName", "shareUrl", "sharePassword"].some((k) => patch[k] !== undefined && patch[k] !== s.settings[k])) await save({ share: STORAGE_DEFAULTS.share });
  // Turning the warm-up on restarts it from day 1. Today's task stays as picked;
  // schedule and warm-up changes apply from tomorrow (a raised goal adds problems).
  if (rampChanged && settings.rampUp) await save({ rampStartedAt: Date.now() });
  if (usernameChanged) await sync({ forceProfile: true });
  else await afterStateChange();
}

browser.runtime.onMessage.addListener((msg, sender) => {
  const handlers = {
    getState: () => getState(),
    refresh: () => sync({ forceProfile: !!msg.forceProfile }).then(getState),
    startAssessment: () => startAssessment().then(getState),
    swapPick: () => swapPick(msg.slug).then(getState),
    saveSettings: () => saveSettings(msg.settings).then(getState),
    accepted: () => markAccepted(msg.slug, msg.title),
    getSession: async () => sessionView(msg.slug, await load()),
    help: () => help(msg),
    handoff: () => handoff(msg),
    pingBridge: async () => nativeCall({ type: "ping", provider: msg.provider ? aiTool({ aiTool: msg.provider }) : aiTool((await load(["settings"])).settings) }),
    copy: () => navigator.clipboard.writeText(String(msg.text || "")),
    openOptions: () => browser.runtime.openOptionsPage(),
    progress: async () => progressFrom(await load(PROGRESS_KEYS)),
    getLearn: () => getLearn({ type: msg.kind, id: msg.id, next: msg.next }),
    generateLesson: () => generateLesson(msg),
    gradeLesson: () => gradeLesson(msg),
    lessonChat: () => lessonChat(msg),
    gradeBehavioral: () => gradeBehavioral(msg),
    getStats: () => getStats(),
    shareNow: async () => {
      const s = await load();
      if (!Share.normalizeUrl(s.settings.shareUrl) || !Share.normalizeName(s.settings.shareName) || !s.settings.sharePassword) throw new Error("Enter your first name, password and the dashboard address.");
      await shareStats(s, progressFrom(s), { force: true });
      return getState();
    }
  };
  const h = handlers[msg && msg.type];
  if (!h) return undefined;
  return h().then(
    (result) => ({ ok: true, result }),
    (e) => ({ ok: false, error: e.message || String(e) })
  );
});

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SYNC_ALARM) sync();
});

browser.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === "update") {
    // 1.4: one task a day (was two LeetCode problems).
    const { migrations, settings } = await browser.storage.local.get({ migrations: {}, settings: null });
    if (!migrations.oneADay) {
      if (settings) await save({ settings: { ...settings, dailyGoal: 1 } });
      await save({ migrations: { ...migrations, oneADay: true } });
    }
    // 1.5: SQL days. If the schedule is still the old default, Friday becomes SQL.
    const fresh = await browser.storage.local.get({ migrations: {}, settings: null });
    if (!fresh.migrations.sqlDay) {
      const oldDefault = ["leetcode", "leetcode", "design", "leetcode", "design", "leetcode", "behavioral"];
      const sched = fresh.settings && fresh.settings.schedule;
      if (fresh.settings && (!sched || JSON.stringify(sched) === JSON.stringify(oldDefault))) {
        await save({ settings: { ...fresh.settings, schedule: Core.DEFAULT_SETTINGS.schedule.slice() } });
      }
      await save({ migrations: { ...fresh.migrations, sqlDay: true } });
    }
    // 1.17: a slower ramp that starts at 1 Easy + 1 easier Medium. Restart it so
    // someone already past the old Medium-heavy days lands back on that mix.
    const again = await browser.storage.local.get({ migrations: {}, settings: null });
    if (!again.migrations.slowRamp) {
      const rampOn = !again.settings || again.settings.rampUp !== false;
      await save({ migrations: { ...again.migrations, slowRamp: true }, ...(rampOn ? { rampStartedAt: Date.now() } : {}) });
    }
    // Today's picks are kept as they are (see ensureDaily): changes to how
    // picks are made apply from tomorrow, so an update never swaps the problems.
    const { rampStartedAt } = await browser.storage.local.get({ rampStartedAt: 0 });
    if (!rampStartedAt) await save({ rampStartedAt: Date.now() });
  }
  if (reason === "install") {
    await save({ assessment: { startedAt: Date.now(), completedAt: null } });
    browser.runtime.openOptionsPage();
  }
});

// Keep the day's start hour current for code that runs before the next load().
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings && changes.settings.newValue) Core.setDayStartHour(changes.settings.newValue.dayStartHour);
});

browser.alarms.create(SYNC_ALARM, { periodInMinutes: 5 });
sync();
