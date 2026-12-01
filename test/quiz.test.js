// Interactive quiz questions (lib/quiz.js), diagrams (lib/diagram.js), mixed
// review scheduling, and pictures through the bridge.
const test = require("node:test");
const assert = require("node:assert");
const Quiz = require("../lib/quiz.js");
const Diagram = require("../lib/diagram.js");
const Core = require("../lib/core.js");
const Prompts = require("../lib/prompts.js");
const host = require("../native/host.js");

test("questions are cleaned, and broken ones dropped", () => {
  assert.deepStrictEqual(Quiz.normalize("Why?"), { type: "free", q: "Why?" });
  assert.strictEqual(Quiz.normalize({ type: "mc", q: "x", options: ["a"], answer: 0 }), null, "needs two options");
  assert.strictEqual(Quiz.normalize({ type: "mc", q: "x", options: ["a", "b"], answer: 2 }), null, "answer in range");
  assert.strictEqual(Quiz.normalize({ type: "match", q: "x", pairs: [["a", "1"], ["b", "1"]] }), null, "right sides must differ");
  assert.strictEqual(Quiz.normalize({ type: "fill", q: "x", flow: ["A", null, null], answers: ["B"] }), null, "one answer per blank");
  assert.strictEqual(Quiz.normalize({ type: "estimate", q: "x", answer: -1 }), null);
  assert.strictEqual(Quiz.normalize({ type: "essay", q: "x" }), null);
  const f = Quiz.normalize({ type: "fill", q: "x", flow: ["A", "", "C"], answers: ["B"], extra: ["B", "D"] });
  assert.deepStrictEqual(f.flow, ["A", null, "C"]);
  assert.deepStrictEqual(f.extra, ["D"], "an extra that is also an answer is dropped");
});

test("auto-checked answers are scored without the AI", () => {
  const mc = { type: "mc", q: "q", options: ["a", "b", "c"], answer: 1 };
  assert.strictEqual(Quiz.scoreLocal(mc, 1).score, 1);
  assert.strictEqual(Quiz.scoreLocal(mc, 0).score, 0);
  assert.strictEqual(Quiz.scoreLocal(mc, null).score, 0);
  const multi = { type: "mc", q: "q", options: ["a", "b", "c", "d"], answer: [0, 2] };
  assert.strictEqual(Quiz.scoreLocal(multi, [0, 2]).score, 1);
  assert.strictEqual(Quiz.scoreLocal(multi, [0]).score, 0.5);
  assert.strictEqual(Quiz.scoreLocal(multi, [0, 1]).score, 0, "a wrong pick cancels a right one");
  assert.strictEqual(Quiz.scoreLocal(multi, [0, 1, 2, 3]).score, 0, "selecting everything doesn't pay");
  const order = { type: "order", q: "q", items: ["a", "b", "c", "d"] };
  assert.strictEqual(Quiz.scoreLocal(order, ["a", "b", "c", "d"]).score, 1);
  assert.strictEqual(Quiz.scoreLocal(order, ["b", "a", "c", "d"]).score, 0.83, "one swap keeps most credit");
  assert.strictEqual(Quiz.scoreLocal(order, ["d", "c", "b", "a"]).score, 0);
  const match = { type: "match", q: "q", pairs: [["x", "1"], ["y", "2"]] };
  assert.strictEqual(Quiz.scoreLocal(match, ["1", null]).score, 0.5);
  const fill = { type: "fill", q: "q", flow: ["A", null, null], answers: ["B", "C"], extra: [] };
  assert.strictEqual(Quiz.scoreLocal(fill, ["B", "C"]).score, 1);
  assert.strictEqual(Quiz.scoreLocal(fill, ["C", "B"]).score, 0);
  const est = { type: "estimate", q: "q", answer: 1000 };
  assert.strictEqual(Quiz.scoreLocal(est, "1.5k").score, 1);
  assert.strictEqual(Quiz.scoreLocal(est, "3,000").score, 0.5);
  assert.strictEqual(Quiz.scoreLocal(est, "100").score, 0);
  assert.strictEqual(Quiz.scoreLocal({ type: "free", q: "q" }, "x"), null);
  assert.strictEqual(Quiz.parseNumber("2 million"), 2e6);
});

test("answers read as text for the AI, including drawing-board designs", () => {
  const mc = { type: "mc", q: "q", options: ["a", "b"], answer: 1 };
  assert.strictEqual(Quiz.answerText(mc, 0), "A) a");
  assert.strictEqual(Quiz.correctText(mc), "B) b");
  const draw = { type: "draw", q: "Design it" };
  const board = { nodes: [{ id: "n1", label: "App", kind: "client" }, { id: "n2", label: "Redis", kind: "cache" }], edges: [["n1", "n2", "read"]] };
  const text = Quiz.answerText(draw, { board, text: "cache hot links", image: "data:image/png;base64,AAAA" });
  assert.match(text, /Boxes: App \(client\); Redis \(cache\)/);
  assert.match(text, /Arrows: App → Redis \(read\)/);
  assert.match(text, /also attached a picture/);
  assert.match(text, /Notes: cache hot links/);
  assert.ok(Quiz.answered(draw, { board }));
  assert.ok(!Quiz.answered(draw, { board: { nodes: [] }, text: " " }));
  assert.deepStrictEqual(Quiz.storableAnswer(draw, { board, text: "x", image: "data:..." }), { text: "x", board, image: true }, "pictures aren't kept in history");
});

test("shuffles are stable and never already solved", () => {
  const items = ["a", "b", "c", "d", "e"];
  assert.deepStrictEqual(Quiz.shuffled(items, "s1"), Quiz.shuffled(items, "s1"));
  for (let i = 0; i < 50; i++) assert.notDeepStrictEqual(Quiz.shuffled(["a", "b"], "seed" + i), ["a", "b"]);
});

test("diagrams: specs are cleaned, laid out in columns and described as text", () => {
  const d = Diagram.normalize({
    nodes: [{ id: "c", label: "Browser" }, { id: "lb", label: "Load balancer" }, { id: "app", label: "API", kind: "service" }, { id: "db", label: "Postgres" }, { id: "c", label: "dup" }],
    edges: [["c", "lb"], ["lb", "app"], ["app", "db", "SQL"], ["db", "app"], ["app", "ghost"]]
  });
  assert.strictEqual(d.nodes.length, 4, "duplicate ids dropped");
  assert.deepStrictEqual(d.nodes.map((n) => n.kind), ["client", "lb", "service", "db"], "kinds guessed from labels");
  assert.strictEqual(d.edges.length, 4, "edges to unknown nodes dropped");
  const { pos, back } = Diagram.layout(d);
  assert.ok(pos.c.x < pos.lb.x && pos.lb.x < pos.app.x && pos.app.x < pos.db.x, "left to right along the request");
  assert.ok(back.has("db\u0000app"), "the arrow back is drawn as a loop, not a new column");
  assert.match(Diagram.toText(d), /API → Postgres \(SQL\)/);
  assert.strictEqual(Diagram.normalize({ nodes: [] }), null);
});

test("lesson prompts ask for drawn diagrams; review prompts build on old answers", () => {
  const lesson = { id: "caching", title: "Caching", points: "TTLs" };
  assert.match(Prompts.lessonPrompt({ lesson, questions: [{ type: "mc", q: "Pick", options: ["a", "b"], answer: 0 }] }), /```diagram/);
  const attempt = { ts: Date.now(), score: 0.4, questions: [{ type: "free", q: "Explain cache-aside" }], answers: ["the cache reads the DB itself"], results: [{ score: 3, feedback: "That's read-through." }] };
  const p = Prompts.reviewLessonPrompt({ lesson, attempts: [attempt] });
  assert.match(p, /Their answer: the cache reads the DB itself\nScore: 3\/10\. Feedback: That's read-through\./);
  assert.match(p, /Last time you said/);
  assert.match(p, /```json/);
  const w = Prompts.walkthroughPrompt({ items: [{ lesson, attempt }, { lesson: { id: "sharding", title: "Sharding", points: "hash" }, attempt: null }] });
  assert.match(w, /design a system together/);
  assert.match(w, /"parts"/);
  assert.doesNotMatch(w, /"type":"draw"/, "parts have no draw questions; the final task is the drawing");
});

test("mixed review comes every 4th design day once 3 lessons are done", () => {
  const day = 864e5;
  const now = Date.now();
  const log = { "how-the-web-works": [{ ts: now - 9 * day, score: 0.9 }], apis: [{ ts: now - 7 * day, score: 0.4 }] };
  assert.strictEqual(Core.mixedReviewDue(log, 4), false, "only 2 lessons so far");
  log.estimation = [{ ts: now - 5 * day, score: 0.7 }];
  assert.strictEqual(Core.mixedReviewDue(log, 4), true);
  assert.strictEqual(Core.mixedReviewDue(log, 0), false, "0 turns it off");
  const pick = Core.nextLesson(log, now, { mixedEvery: 4 });
  assert.strictEqual(pick.item.id, Core.MIXED_ID);
  assert.deepStrictEqual(pick.mixed, ["apis", "estimation", "how-the-web-works"], "weakest first");
  log[Core.MIXED_ID] = [{ ts: now - day, score: 0.8 }];
  assert.strictEqual(Core.mixedReviewDue(log, 4), false, "counts again from the last mixed review");
  assert.strictEqual(Core.nextLesson(log, now).item.id, "scaling", "without the setting it's the normal order");
  const stats = Core.computeStats({ lessonLog: log });
  assert.strictEqual(stats.totals.lessons, 3, "mixed reviews aren't counted as lessons");
});

test("the bridge passes pictures to Claude Code as stream-json and to Codex as files", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const imgs = host.parseImages([png, "data:text/html;base64,PGI+", "nope"]);
  assert.deepStrictEqual(imgs, [{ mediaType: "image/png", data: "iVBORw0KGgo=" }], "only real images");
  const args = host.buildArgs({ system: "s", images: imgs });
  assert.ok(args.includes("--input-format") && args.includes("stream-json") && args.includes("--verbose"));
  assert.ok(!host.buildArgs({ system: "s" }).includes("--input-format"), "plain prompts are unchanged");
  const line = JSON.parse(host.streamJsonInput("Grade this", imgs));
  assert.strictEqual(line.type, "user");
  assert.deepStrictEqual(line.message.content.map((c) => c.type), ["image", "text"]);
  assert.strictEqual(line.message.content[0].source.media_type, "image/png");
  const files = host.writeImageFiles(imgs);
  try {
    assert.match(files[0], /\.png$/);
    const codex = host.buildCodexArgs({ outFile: "o.txt", imageFiles: files });
    assert.deepStrictEqual(codex.slice(codex.indexOf("-i"), codex.indexOf("-i") + 2), ["-i", files[0]]);
  } finally {
    for (const f of files) require("node:fs").rmSync(f, { force: true });
  }
  // stream-json output: the answer is the "result" event among others.
  const out = [JSON.stringify({ type: "system" }), JSON.stringify({ type: "result", subtype: "success", result: "8/10", session_id: "s1" })].join("\n");
  assert.strictEqual(host.parseResult(out).result, "8/10");
});
