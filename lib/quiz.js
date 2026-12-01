// Interactive quiz questions for system design lessons: what each question type
// looks like, how answers are checked in the extension (no AI needed), and how
// questions and answers read as text for the AI prompts.
//
// Question types:
//   mc       { q, options: [..], answer: 0 | [0, 2], why }   one answer, or "select all" when answer is a list
//   order    { q, items: [..in the right order], why }         drag into order
//   match    { q, pairs: [[left, right], ..], why }            drag each right onto its left
//   fill     { q, flow: ["Client", null, "App servers"], answers: [..one per null], extra: [..], why }
//                                                              drag components into the empty boxes
//   estimate { q, answer: 1200, unit: "TB", why }              number; full credit within 2x, half within 5x
//   free     { q }                                              written answer, graded by the AI
//   draw     { q }                                              diagram on the drawing board (or a pasted picture), graded by the AI
//            answer: { board: { nodes, edges }, text, image }
// Old quizzes stored plain strings; `normalize` turns those into free questions.
(function (root) {
  const D = () => root.Diagram || (typeof require === "function" ? require("./diagram.js") : null);
  const boardNodes = (a) => (a && a.board && Array.isArray(a.board.nodes) ? a.board.nodes.length : 0);
  const TYPES = ["mc", "order", "match", "fill", "estimate", "free", "draw"];
  const AI_TYPES = ["free", "draw"];

  const str = (x) => String(x == null ? "" : x).trim();
  const strList = (a) => (Array.isArray(a) ? a.map(str).filter(Boolean) : []);

  // Cleans one question (from lib/quizzes.js or written by the AI). Returns null
  // when it can't be used.
  function normalize(raw) {
    if (typeof raw === "string") return raw.trim() ? { type: "free", q: raw.trim() } : null;
    if (!raw || typeof raw !== "object") return null;
    const type = TYPES.includes(raw.type) ? raw.type : null;
    const q = str(raw.q || raw.question || raw.prompt);
    if (!type || !q) return null;
    const why = str(raw.why || raw.explanation);
    const out = { type, q };
    if (why) out.why = why;
    if (type === "mc") {
      const options = strList(raw.options);
      const ans = Array.isArray(raw.answer) ? raw.answer.map(Number) : [Number(raw.answer)];
      if (options.length < 2 || !ans.length || ans.some((i) => !Number.isInteger(i) || i < 0 || i >= options.length)) return null;
      if (new Set(options).size !== options.length) return null;
      out.options = options;
      out.answer = Array.isArray(raw.answer) ? [...new Set(ans)].sort((a, b) => a - b) : ans[0];
    } else if (type === "order") {
      const items = strList(raw.items);
      if (items.length < 3 || new Set(items).size !== items.length) return null;
      out.items = items;
    } else if (type === "match") {
      const pairs = (Array.isArray(raw.pairs) ? raw.pairs : []).map((p) => (Array.isArray(p) ? [str(p[0]), str(p[1])] : null)).filter((p) => p && p[0] && p[1]);
      if (pairs.length < 2 || new Set(pairs.map((p) => p[1])).size !== pairs.length) return null;
      out.pairs = pairs;
    } else if (type === "fill") {
      const flow = (Array.isArray(raw.flow) ? raw.flow : []).map((x) => (x == null || x === "" ? null : str(x)));
      const answers = strList(raw.answers);
      const blanks = flow.filter((x) => x === null).length;
      if (flow.length < 2 || !blanks || blanks !== answers.length) return null;
      const extra = strList(raw.extra).filter((x) => !answers.includes(x));
      if (new Set(answers).size !== answers.length) return null;
      Object.assign(out, { flow, answers, extra });
    } else if (type === "estimate") {
      const answer = Number(raw.answer);
      if (!(answer > 0) || !Number.isFinite(answer)) return null;
      out.answer = answer;
      out.unit = str(raw.unit);
    }
    return out;
  }

  function normalizeAll(list) { return (Array.isArray(list) ? list : []).map(normalize).filter(Boolean); }

  const isAiGraded = (q) => AI_TYPES.includes(q.type);

  // ---------- local scoring ----------

  function parseNumber(s) {
    const t = String(s == null ? "" : s).replace(/,/g, "").trim().toLowerCase();
    const m = t.match(/^(-?\d*\.?\d+)\s*(k|thousand|m|million|b|billion|t|trillion)?/);
    if (!m) return NaN;
    const mult = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9, t: 1e12, trillion: 1e12 }[m[2]] || 1;
    return Number(m[1]) * mult;
  }

  // Fraction of item pairs that are in the right relative order, so one item
  // in the wrong place still earns most of the credit.
  function orderScore(correct, given) {
    const pos = new Map((given || []).map((x, i) => [x, i]));
    let ok = 0;
    let total = 0;
    for (let i = 0; i < correct.length; i++) {
      for (let j = i + 1; j < correct.length; j++) {
        total++;
        const a = pos.get(correct[i]);
        const b = pos.get(correct[j]);
        if (a !== undefined && b !== undefined && a < b) ok++;
      }
    }
    return total ? ok / total : 0;
  }

  // Checks one answer. Returns { score: 0-1, correct: true/false } or null for
  // questions the AI grades.
  function scoreLocal(q, a) {
    if (isAiGraded(q)) return null;
    let score = 0;
    if (q.type === "mc") {
      if (Array.isArray(q.answer)) {
        const picked = new Set(Array.isArray(a) ? a : []);
        const right = q.answer.filter((i) => picked.has(i)).length;
        const wrong = [...picked].filter((i) => !q.answer.includes(i)).length;
        score = Math.max(0, (right - wrong) / q.answer.length);
      } else {
        score = Number(a) === q.answer && a !== null && a !== undefined && a !== "" ? 1 : 0;
      }
    } else if (q.type === "order") {
      score = Array.isArray(a) && a.length ? orderScore(q.items, a) : 0;
    } else if (q.type === "match") {
      const given = Array.isArray(a) ? a : [];
      score = q.pairs.filter((p, i) => given[i] === p[1]).length / q.pairs.length;
    } else if (q.type === "fill") {
      const given = Array.isArray(a) ? a : [];
      score = q.answers.filter((x, i) => given[i] === x).length / q.answers.length;
    } else if (q.type === "estimate") {
      const n = parseNumber(a);
      if (n > 0) {
        const ratio = Math.max(n / q.answer, q.answer / n);
        score = ratio <= 2 ? 1 : ratio <= 5 ? 0.5 : 0;
      }
    }
    score = Math.round(score * 100) / 100;
    return { score, correct: score === 1 };
  }

  // ---------- text for prompts and history ----------

  const letter = (i) => String.fromCharCode(65 + i);

  function correctText(q) {
    if (q.type === "mc") return (Array.isArray(q.answer) ? q.answer : [q.answer]).map((i) => `${letter(i)}) ${q.options[i]}`).join("; ");
    if (q.type === "order") return q.items.join(" → ");
    if (q.type === "match") return q.pairs.map((p) => `${p[0]} = ${p[1]}`).join("; ");
    if (q.type === "fill") { let k = 0; return q.flow.map((x) => (x === null ? `[${q.answers[k++]}]` : x)).join(" → "); }
    if (q.type === "estimate") return `about ${q.answer.toLocaleString("en-US")}${q.unit ? " " + q.unit : ""}`;
    return "";
  }

  // The question as one block of text, with its options or items.
  function questionText(q) {
    const kind = {
      mc: Array.isArray(q.answer) ? "Multiple choice, select all that apply" : "Multiple choice",
      order: "Put in order", match: "Match", fill: "Fill in the diagram", estimate: "Estimate",
      free: "Written answer", draw: "Diagram"
    }[q.type];
    const lines = [`[${kind}] ${q.q}`];
    if (q.type === "mc") q.options.forEach((o, i) => lines.push(`${letter(i)}) ${o}`));
    if (q.type === "order") lines.push(`Items: ${q.items.slice().sort().join("; ")}`);
    if (q.type === "match") lines.push(`Left: ${q.pairs.map((p) => p[0]).join("; ")}. Right: ${q.pairs.map((p) => p[1]).slice().sort().join("; ")}`);
    if (q.type === "fill") lines.push(`Diagram: ${q.flow.map((x) => (x === null ? "[ ? ]" : x)).join(" → ")}. Choices: ${q.answers.concat(q.extra || []).slice().sort().join("; ")}`);
    if (q.type === "estimate" && q.unit) lines.push(`Answer in ${q.unit}.`);
    return lines.join("\n");
  }

  // What the student answered, as text.
  function answerText(q, a) {
    const none = "(no answer)";
    if (a === null || a === undefined || a === "") return none;
    if (q.type === "mc") {
      const picks = (Array.isArray(a) ? a : [a]).map(Number).filter((i) => q.options[i] !== undefined);
      return picks.length ? picks.map((i) => `${letter(i)}) ${q.options[i]}`).join("; ") : none;
    }
    if (q.type === "order") return Array.isArray(a) && a.length ? a.join(" → ") : none;
    if (q.type === "match") return Array.isArray(a) ? q.pairs.map((p, i) => `${p[0]} = ${a[i] || "?"}`).join("; ") : none;
    if (q.type === "fill") { let k = 0; const g = Array.isArray(a) ? a : []; return q.flow.map((x) => (x === null ? `[${g[k++] || "?"}]` : x)).join(" → "); }
    if (q.type === "estimate") return `${str(a)}${q.unit ? " " + q.unit : ""}`;
    if (q.type === "draw") {
      const t = str(a && a.text);
      const board = boardNodes(a) ? `Diagram drawn on the board:\n${D().toText(a.board)}` : "";
      const pic = a && a.image ? "(also attached a picture of a diagram)" : "";
      return [board, pic, t ? `Notes: ${t}` : ""].filter(Boolean).join("\n") || none;
    }
    return str(a) || none;
  }

  // Whether the student gave any answer to this question.
  function answered(q, a) {
    if (a === null || a === undefined || a === "") return false;
    if (q.type === "draw") return !!(a.image || str(a.text) || boardNodes(a));
    if (Array.isArray(a)) return a.some((x) => x !== null && x !== undefined && x !== "");
    return str(a) !== "";
  }

  // An answer saved for later prompts and history, without the picture itself.
  function storableAnswer(q, a) {
    if (q.type === "draw" && a && typeof a === "object") return { text: str(a.text), board: a.board || null, image: a.image ? true : false };
    return a === undefined ? null : a;
  }

  // ---------- stable shuffles ----------

  function hash(s) {
    let h = 2166136261;
    for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function shuffled(list, seed) {
    const a = list.slice();
    let x = hash(seed) || 1;
    for (let i = a.length - 1; i > 0; i--) {
      x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
      const j = x % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    // A shuffle that happens to come out in the right order isn't a puzzle.
    if (a.length > 1 && a.every((v, i) => v === list[i])) a.push(a.shift());
    return a;
  }

  const api = {
    TYPES, AI_TYPES, normalize, normalizeAll, isAiGraded, parseNumber, orderScore, scoreLocal,
    questionText, answerText, correctText, answered, storableAnswer, shuffled, letter
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Quiz = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
