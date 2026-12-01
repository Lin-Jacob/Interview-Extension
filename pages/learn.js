/* global send, el, Markdown, LearnStep, Quiz, QuizUI, Diagram */
// Daily system design lesson + quiz, or a behavioral / communication question.
// The AI (Claude or ChatGPT) writes the lesson and grades answers through the background page.

const params = new URLSearchParams(location.search);
const type = params.get("type") === "behavioral" ? "behavioral" : "design";
let current = null;
let busy = "";
let error = "";

function scoreText(x) { return `${Math.round(x * 100)}%`; }

function md(text) {
  const d = el("div", { class: "lesson" });
  d.append(Markdown.render(text));
  return d;
}

function header(st) {
  const kind = st.type === "design" ? "System design" : "Behavioral & communication";
  const meta = [];
  if (st.position) meta.push(`Lesson ${st.position} of ${st.total}`);
  if (st.review) meta.push("Review");
  if (st.isToday) meta.push("Today's task");
  const done = st.progress && st.progress.done;
  return el("div", { style: "margin-top:16px" },
    el("div", { class: "muted small" }, kind + (meta.length ? " · " + meta.join(" · ") : "")),
    el("h1", { style: "margin-top:4px" }, st.type === "design" ? (st.walkthrough ? `Mixed review: ${st.walkthrough.system}` : st.item.title) : st.item.question),
    st.isToday && done ? el("div", { class: "done small" }, "Today's goal is done. Blocked sites are unlocked.") : null);
}

function historyLine(st) {
  if (!st.history.length) return null;
  const last = st.history[st.history.length - 1];
  return el("div", { class: "muted small" }, `Last time: ${scoreText(last.score)} on ${new Date(last.ts).toLocaleDateString()}`);
}

// "Claude" or "ChatGPT", whichever AI tool the settings pick.
function aiName(st) { return (st && st.aiName) || "Claude"; }

function needsClaude(st) {
  if (st.helpMode === "claudecode" || st.helpMode === "api") return null;
  return el("div", { class: "card error" }, "Lessons and grading need an AI to answer inside the extension. In ",
    el("a", { href: "options.html" }, "settings"), ", choose \"On this computer\" (your Claude or ChatGPT plan).");
}

function renderDesign(st) {
  const root = [header(st), historyLine(st), needsClaude(st)];
  const mixed = st.item.id === "mixed";
  if (!st.body) {
    const intro = mixed
      ? [el("p", {}, "Mixed review: today we design a real system together, built from lessons you've done before" + (st.covers && st.covers.length ? `: ${st.covers.join(", ")}.` : ".")),
        el("p", {}, "You'll see the whole architecture first, then click into each part for a refresher and a couple of questions built from your old answers. At the end you extend the design yourself on a drawing board.")]
      : [el("p", {}, `Today's lesson is about ${st.item.points}.`),
        st.review && st.pastAttempts ? el("p", {}, "This is a review, so the questions are new ones built from your answers last time.") : null];
    root.push(el("div", { class: "card" }, ...intro,
      el("p", { class: "muted small" }, `${aiName(st)} writes it fresh for you. It takes up to ${mixed || (st.review && st.pastAttempts) ? "two minutes" : "a minute"}.`),
      el("button", { disabled: !!busy || !!needsClaude(st), onclick: () => run("generateLesson", { id: st.item.id, review: st.review }, mixed ? "Designing today's system…" : "Writing your lesson…") }, mixed ? "Start the walkthrough" : "Start lesson")));
    return root;
  }
  if (st.walkthrough) return root.concat(renderWalkthrough(st));
  const words = st.body.split(/\s+/).length;
  root.push(el("div", { class: "card" },
    el("div", { class: "muted small", style: "margin-bottom:6px" }, `Reading · about ${Math.max(1, Math.round(words / 200))} min`),
    md(st.body)));
  // The quiz stays hidden until the reading is done.
  const started = st.grade || (st.answers && st.answers.length) || quizOpened();
  if (!started) {
    root.push(el("div", { class: "card" },
      el("h2", {}, "Quiz"),
      el("p", { class: "muted small" }, `${st.questions.length} questions about what you just read: multiple choice, drag and drop, and a written answer or two. Take your time with the reading first.`),
      el("button", { onclick: () => { openQuiz(); render(); } }, "I've finished reading. Start the quiz")));
    return root;
  }
  root.push(renderQuiz(st));
  return root;
}

// ---------- the interactive quiz ----------

let quizAnswers = null;   // answers being edited, one per question
let quizFor = null;       // which lesson session they belong to

function quizState(st) {
  const key = `${st.item.id}:${st.sessionId || ""}`;
  if (quizFor !== key) {
    quizFor = key;
    quizAnswers = st.answers ? st.answers.slice() : loadQuizDraft();
    walkPart = 0;
  }
  return quizAnswers;
}

// Draws question i, and redraws just that question when its answer changes.
// `after(i)` runs after each change (e.g. to update the walkthrough's checkmarks).
function questionBlock(st, i, after) {
  const answers = quizState(st);
  let block;
  const draw = () => {
    const b = QuizUI.render(st.questions[i], {
      index: i, value: answers[i], seed: `${quizFor}:${i}`, locked: !!st.grade,
      result: st.grade && st.grade.results ? st.grade.results[i] : null,
      onChange: (v, { quiet } = {}) => {
        answers[i] = v;
        saveQuizDraft(answers);
        if (after) after(i);
        if (quiet) return; // typing: keep focus, don't redraw
        const next = draw();
        block.replaceWith(next);
        block = next;
      }
    });
    b.querySelector(".prompt").after(el("button", { class: "ask-link", onclick: () => askAbout(i) },
      st.grade ? `Ask ${aiName(st)} about this question` : `Stuck? Ask ${aiName(st)} about the idea behind it`));
    return b;
  };
  block = draw();
  return block;
}

function aiCount(st) { return st.questions.filter((q) => Quiz.isAiGraded(q)).length; }

function renderQuiz(st) {
  const qs = st.questions;
  const ai = aiCount(st);
  const kinds = ai ? `${qs.length - ai} are checked right away and ${ai} ${ai === 1 ? "is" : "are"} graded by ${aiName(st)}.` : "All of them are checked right away.";
  const quiz = el("div", { class: "card quiz" }, el("h2", {}, "Quiz"),
    el("p", { class: "muted small" }, `${qs.length} questions. ${kinds} Drag-and-drop questions also work by clicking a chip and then where it goes.`));
  qs.forEach((q, i) => quiz.append(questionBlock(st, i)));
  quiz.append(submitOrResult(st));
  return quiz;
}

function submitOrResult(st) {
  const qs = st.questions;
  const answers = quizState(st);
  const mixed = st.item.id === "mixed";
  if (st.grade) {
    return el("div", { class: "card", style: "background:var(--bg)" },
      el("div", { class: "progress", style: "font-size:22px" }, scoreText(st.grade.score)),
      el("p", {}, st.grade.summary || ""),
      st.grade.score < 0.6 && !mixed ? el("p", { class: "muted small" }, "Next time you get a new lesson. This one comes back in two weeks with new questions built from today's answers.") : null,
      el("div", { class: "row" },
        el("button", { class: "secondary", onclick: () => load({ next: true }) }, "Another lesson (optional)")));
  }
  const ai = aiCount(st);
  return el("div", { class: "row", style: "margin-top:14px" },
    el("button", { disabled: !!busy, onclick: () => {
      const missing = qs.filter((q, i) => !Quiz.answered(q, answers[i])).length;
      if (missing === qs.length) { error = "Answer at least one question first."; render(); return; }
      if (missing && !confirmMissing(missing)) return;
      run("gradeLesson", { id: st.item.id, answers: answers.slice() }, ai ? `Checking your answers. ${aiName(st)} is grading the written ones…` : "Checking your answers…");
    } }, "Submit"));
}

// ---------- mixed review: design a system together ----------

let walkPart = 0; // which part of the architecture is open

function renderWalkthrough(st) {
  const w = st.walkthrough;
  const answers = quizState(st);
  const partDone = (p) => p.questions.length && p.questions.every((i) => Quiz.answered(st.questions[i], answers[i]));
  const nodeToPart = new Map(w.parts.map((p, k) => [p.node, k]));
  const diagramBox = el("div", { class: "walk-diagram" });
  const steps = el("div", { class: "walk-steps" });
  const panel = el("div", { class: "card walk-part" });

  const drawMap = () => {
    const done = new Set(w.parts.filter(partDone).map((p) => p.node));
    diagramBox.replaceChildren(Diagram.render(w.diagram, {
      selected: w.parts[walkPart] && w.parts[walkPart].node, done, highlight: new Set(nodeToPart.keys()),
      onSelect: (node) => { if (nodeToPart.has(node)) open(nodeToPart.get(node)); }
    }));
    steps.replaceChildren(...w.parts.map((p, k) => el("button", {
      class: "walk-step" + (k === walkPart ? " on" : "") + (partDone(p) ? " done" : ""), type: "button", onclick: () => open(k)
    }, el("span", { class: "n" }, partDone(p) ? "✓" : String(k + 1)), p.title)));
  };
  const drawPanel = () => {
    const p = w.parts[walkPart];
    panel.replaceChildren(
      el("div", { class: "muted small" }, `Part ${walkPart + 1} of ${w.parts.length}`),
      el("h2", {}, p.title), md(p.body),
      ...p.questions.map((i) => questionBlock(st, i, drawMap)),
      el("div", { class: "row", style: "margin-top:12px" },
        walkPart > 0 ? el("button", { class: "secondary", onclick: () => open(walkPart - 1) }, "← Previous part") : null,
        el("div", { class: "spacer" }),
        walkPart < w.parts.length - 1
          ? el("button", { onclick: () => open(walkPart + 1) }, "Next part →")
          : el("button", { onclick: () => document.getElementById("walk-final") && document.getElementById("walk-final").scrollIntoView({ behavior: "smooth" }) }, "On to your design ↓")));
  };
  const open = (k) => {
    walkPart = k;
    drawMap();
    drawPanel();
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  drawMap();
  drawPanel();

  const out = [
    el("div", { class: "card" },
      el("div", { class: "muted small" }, "Design it together"),
      el("h2", {}, `Designing ${w.system}`),
      md(w.intro),
      diagramBox,
      el("p", { class: "muted small" }, "Click a highlighted box to learn about that part. Each part has a question or two."),
      steps),
    panel
  ];
  if (w.finalIndex !== null && w.finalIndex !== undefined) {
    out.push(el("div", { class: "card", id: "walk-final" },
      el("div", { class: "muted small" }, "Your turn"),
      el("h2", {}, "Extend the design"),
      el("p", { class: "muted small" }, "Draw it on the board: add boxes, connect them with arrows, and explain your choices in the notes."),
      questionBlock(st, w.finalIndex)));
  }
  out.push(el("div", { class: "card" }, el("h2", {}, st.grade ? "Result" : "Done?"),
    st.grade ? null : el("p", { class: "muted small" }, `${st.questions.length} questions across ${w.parts.length} parts and your design. Multiple choice and drag-and-drop are checked right away; ${aiName(st)} grades the written answers and your design.`),
    submitOrResult(st)));
  return out;
}

// A second click on Submit within a few seconds sends with unanswered questions.
let missingWarnedAt = 0;
function confirmMissing(n) {
  if (Date.now() - missingWarnedAt < 8000) return true;
  missingWarnedAt = Date.now();
  error = `${n} question${n === 1 ? " is" : "s are"} still unanswered. Click Submit again to send anyway.`;
  render();
  return false;
}

function renderBehavioral(st) {
  const root = [header(st), historyLine(st), needsClaude(st)];
  const box = el("textarea", { class: "answer-box", placeholder: "Write your answer the way you'd say it out loud. Aim for about 2 minutes spoken." });
  box.value = (st.answers && st.answers[0]) || draft(0);
  box.addEventListener("input", () => saveDraft(0, box.value));
  const card = el("div", { class: "card" },
    st.item.scenario ? el("p", {}, el("strong", {}, "Scenario: "), st.item.scenario) : null,
    st.item.scenario ? el("p", { class: "muted small" }, "Answer as if this happened to you, or swap in a real story of your own.") : null,
    el("p", {}, el("strong", {}, "Tip: "), st.item.tip),
    el("p", { class: "muted small" }, "For stories, use STAR: Situation, Task, Action (most of the answer, and say \"I\", not \"we\"), Result."),
    box);
  if (st.grade) {
    box.disabled = true;
    const g = st.grade;
    card.append(
      el("div", { class: "progress", style: "font-size:22px; margin-top:14px" }, `${Math.round(g.score * 10)}/10`),
      el("p", {}, g.summary || ""),
      g.strengths && g.strengths.length ? el("div", {}, el("strong", {}, "What worked"), el("ul", {}, ...g.strengths.map((x) => el("li", {}, x)))) : null,
      g.improvements && g.improvements.length ? el("div", {}, el("strong", {}, "To improve"), el("ul", {}, ...g.improvements.map((x) => el("li", {}, x)))) : null,
      g.improvedAnswer ? el("div", {}, el("strong", {}, "Stronger version"), md(g.improvedAnswer)) : null,
      el("div", { class: "row", style: "margin-top:12px" },
        el("button", { class: "secondary", onclick: () => load({ id: st.item.id, retry: true }) }, "Try this one again"),
        el("button", { class: "secondary", onclick: () => load({ next: true }) }, "Another question (optional)")));
  } else {
    card.append(el("div", { class: "row", style: "margin-top:12px" },
      el("button", { disabled: !!busy || !!needsClaude(st), onclick: () => run("gradeBehavioral", { id: st.item.id, answer: box.value }, "Reviewing your answer…") }, "Get feedback")));
  }
  root.push(card);
  return root;
}

// Unsent answers survive closing the tab.
function draftKey(i) { return `draft:${type}:${current && current.item.id}:${i}`; }
function draft(i) { try { return localStorage.getItem(draftKey(i)) || ""; } catch { return ""; } }
function saveDraft(i, v) { try { localStorage.setItem(draftKey(i), v); } catch { /* ignore */ } }
function quizKey() { return `quiz:${current && current.item.id}:${new Date().toDateString()}`; }
function quizOpened() { try { return localStorage.getItem(quizKey()) === "1"; } catch { return false; } }
function openQuiz() { try { localStorage.setItem(quizKey(), "1"); } catch { /* ignore */ } }
function clearDrafts() { try { for (let i = 0; i < 5; i++) localStorage.removeItem(draftKey(i)); localStorage.removeItem(quizDraftKey()); } catch { /* ignore */ } }
function quizDraftKey() { return `quizdraft:${quizFor}`; }
function loadQuizDraft() { try { const a = JSON.parse(localStorage.getItem(quizDraftKey()) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } }
function saveQuizDraft(a) {
  try { localStorage.setItem(quizDraftKey(), JSON.stringify(a)); }
  catch { // a big picture can fill the page's storage; keep everything else
    try { localStorage.setItem(quizDraftKey(), JSON.stringify(a.map((x) => (x && x.image ? { ...x, image: null } : x)))); } catch { /* ignore */ }
  }
}

// ---------- Ask Claude chat (system design lessons) ----------
// A panel beside the lesson for questions about it. Until the quiz is graded,
// Claude explains the ideas but won't hand over quiz answers.

let chatOpen = false;
let chatBusy = "";
let chatError = "";
let chatDraft = "";
let chatPending = "";
const chatFab = el("button", { class: "chat-fab", onclick: () => toggleChat() }, "Ask Claude");
const chatPanel = el("div", { class: "chat-panel" });
document.body.append(chatFab, chatPanel);

function chatAvailable() { return !!(current && current.type === "design" && current.body); }

function toggleChat(open = !chatOpen) {
  chatOpen = open;
  renderChat();
  if (chatOpen) {
    const input = chatPanel.querySelector("textarea");
    if (input) input.focus();
  }
}

function askAbout(i) {
  const graded = !!current.grade;
  chatDraft = graded
    ? `About question ${i + 1}: why is the model answer right, and what did I miss?`
    : `I'm stuck on question ${i + 1}. Can you explain the idea it's testing without giving me the answer?`;
  toggleChat(true);
}

async function sendChat() {
  const text = chatDraft.trim();
  if (!text || chatBusy || !chatAvailable()) return;
  chatBusy = "Thinking…"; chatError = ""; chatPending = text; chatDraft = "";
  renderChat();
  const id = current.item.id;
  try {
    const r = await LearnStep.runLearnStep(send, (host, m) => browser.runtime.sendNativeMessage(host, m), { type: "lessonChat", id, text });
    if (current && current.item.id === id) current.chat = r.chat;
  } catch (e) {
    chatError = e.message;
    if (!chatDraft) chatDraft = text;
  }
  chatBusy = ""; chatPending = "";
  renderChat();
}

function renderChat() {
  const show = chatAvailable();
  chatFab.style.display = show ? "" : "none";
  chatFab.textContent = `Ask ${aiName(current)}`;
  chatPanel.classList.toggle("open", show && chatOpen);
  if (!show) return;
  const graded = !!current.grade;
  const blocked = needsClaude(current);
  const log = el("div", { class: "chat-log" });
  const chat = current.chat || [];
  if (!chat.length && !chatPending) {
    log.append(el("p", { class: "muted small", style: "margin:0" },
      "Ask anything about today's lesson or system design in general. " +
      (graded ? `The quiz is graded, so ${aiName(current)} can go through the model answers with you.`
        : `Until the quiz is graded, ${aiName(current)} explains the ideas but won't write your quiz answers.`)));
  }
  for (const m of chat) {
    if (m.role === "user") log.append(el("div", { class: "msg user" }, m.text));
    else log.append(el("div", { class: "msg assistant" }, md(m.text)));
  }
  if (chatPending) log.append(el("div", { class: "msg user" }, chatPending));
  if (chatBusy) log.append(el("div", { class: "loading small" }, chatBusy));
  if (chatError) log.append(el("div", { class: "error small" }, chatError));
  if (blocked) log.append(blocked);

  const input = el("textarea", { rows: "2", placeholder: graded ? "Ask about the lesson or your grade" : "Ask about the lesson (e.g. when would I pick X over Y?)" });
  input.value = chatDraft;
  input.disabled = !!blocked;
  input.addEventListener("input", () => { chatDraft = input.value; });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); }
    if (e.key === "Escape") toggleChat(false);
  });
  const askBtn = el("button", { disabled: !!chatBusy || !!blocked, onclick: () => sendChat() }, "Ask");
  chatPanel.replaceChildren(
    el("div", { class: "chat-head" },
      el("strong", {}, `${aiName(current)} tutor`),
      el("span", { class: "muted small" }, graded ? "Quiz graded" : "No quiz answers until graded"),
      el("div", { class: "spacer" }),
      el("button", { class: "close", title: "Close", onclick: () => toggleChat(false) }, "×")),
    log,
    el("div", { class: "chat-ask" }, input, askBtn));
  log.scrollTop = log.scrollHeight;
  if (chatOpen && document.activeElement === document.body) input.focus();
}

function render() {
  renderChat();
  const root = document.getElementById("root");
  if (!current) { root.replaceChildren(el("p", { class: "loading" }, busy || "Loading…")); return; }
  const parts = current.type === "design" ? renderDesign(current) : renderBehavioral(current);
  if (busy) parts.push(el("p", { class: "loading" }, busy));
  if (error) parts.push(el("p", { class: "error" }, error));
  root.replaceChildren(...parts.filter(Boolean));
}

async function run(msgType, payload, label) {
  busy = label; error = ""; render();
  try {
    current = await LearnStep.runLearnStep(send, (host, m) => browser.runtime.sendNativeMessage(host, m), { type: msgType, ...payload });
    if (current.grade) clearDrafts();
  } catch (e) { error = e.message; }
  busy = ""; render();
  if (msgType === "generateLesson") window.scrollTo(0, 0);
}

async function load(opts = {}) {
  busy = ""; error = "";
  const id = opts.id || (opts.next ? null : params.get("id"));
  try {
    current = await send({ type: "getLearn", kind: type, ...(id ? { id } : {}), next: !!opts.next });
    if (opts.retry) current = { ...current, grade: null, answers: null };
    const u = new URL(location.href);
    u.searchParams.set("id", current.item.id);
    history.replaceState(null, "", u);
  } catch (e) { error = e.message; current = null; }
  render();
  window.scrollTo(0, 0);
}

load();
