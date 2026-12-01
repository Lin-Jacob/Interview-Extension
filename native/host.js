#!/usr/bin/env node
// Native messaging host for LeetCode Daily Lock. Firefox starts it for each
// hint, sends one length-prefixed JSON message on stdin, and reads one reply on
// stdout. It answers by running Claude Code (`claude -p`) or OpenAI's Codex CLI
// (`codex exec`), whichever the extension's settings pick, so answers use the
// plan that tool is signed in with (Claude Pro, ChatGPT Plus or Pro). The prompts
// themselves come from the extension (lib/prompts.js) and are the same for
// both. It also passes
// today's progress to the game blocker (gameguard.js) and keeps it running.
"use strict";
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const CONFIG_PATH = path.join(__dirname, "config.json");
const WORK_DIR = path.join(os.homedir(), ".leetcode-daily-lock", "workspace");
const TIMEOUT_MS = 5 * 60 * 1000;
const GUARD_TASK = "LeetCode Daily Lock game blocker";

const DROP_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDECODE", "OPENAI_API_KEY", "CODEX_API_KEY"];
// Codex session ids are returned as "codex:<id>" so a conversation started with
// one tool is never resumed with the other.
const CODEX_PREFIX = "codex:";
const OTHER_TOOL = "That conversation was with a different AI tool, so the session can't be resumed.";

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  } catch {
    return { claude: { command: "claude", args: [] } };
  }
}

// Builds the argv for one turn. Tools are off so Claude only talks; the fixed
// working directory keeps project files and CLAUDE.md out of the conversation.
function buildArgs({ system, sessionId, model, images }) {
  // With pictures, the prompt goes in as a stream-json user message so it can
  // carry image blocks; the reply then comes back as stream-json events.
  const args = images && images.length
    ? ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config"]
    : ["-p", "--output-format", "json", "--tools", "", "--strict-mcp-config"];
  if (system) args.push("--system-prompt", system);
  if (sessionId) args.push("--resume", sessionId);
  if (model) args.push("--model", model);
  return args;
}

// Removes variables that would make Claude Code or Codex bill an API key, or
// join another Claude Code session, instead of using the signed-in plan.
function childEnv(env = process.env, config = {}) {
  const out = { ...env };
  // Firefox starts us with a bare PATH; restore the one recorded at install time
  // so an npm-installed `claude` (a node script) can find node.
  if (config.path) out.PATH = config.path;
  for (const k of Object.keys(out)) {
    if (DROP_ENV.includes(k) || k.startsWith("CLAUDE_CODE_SESSION")) delete out[k];
  }
  return out;
}

// Pictures for diagram answers arrive as data: URLs. Returns [{ mediaType, data }]
// for the ones that are really images, at most 4.
function parseImages(images) {
  const out = [];
  for (const url of Array.isArray(images) ? images : []) {
    const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(String(url));
    if (m) out.push({ mediaType: m[1].toLowerCase(), data: m[2] });
    if (out.length === 4) break;
  }
  return out;
}

// The stdin for `claude -p --input-format stream-json`: one user message with
// the pictures, then the prompt text.
function streamJsonInput(prompt, images) {
  const content = images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.mediaType, data: im.data } }));
  content.push({ type: "text", text: prompt || "" });
  return JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
}

// Saves pictures as files for `codex exec -i`. Returns the paths.
function writeImageFiles(images, dir = os.tmpdir()) {
  return images.map((im, i) => {
    const ext = im.mediaType.split("/")[1].replace("jpeg", "jpg");
    const file = path.join(dir, `lcdl-diagram-${process.pid}-${Date.now()}-${i}.${ext}`);
    fs.writeFileSync(file, Buffer.from(im.data, "base64"));
    return file;
  });
}

function parseResult(stdout) {
  const text = stdout.trim();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    // stream-json (used with pictures): one event per line; the answer is the "result" event.
    const lines = text.split("\n").filter(Boolean);
    const events = [];
    for (const l of lines) { try { events.push(JSON.parse(l)); } catch { /* not JSON */ } }
    data = events.filter((d) => d && d.type === "result").pop() || JSON.parse(lines.pop() || "");
  }
  if (Array.isArray(data)) data = data.filter((d) => d && d.type === "result").pop();
  if (!data) throw new Error("Claude Code returned no result.");
  return data;
}

function run(command, args, { input = "", cwd, env, timeoutMs = TIMEOUT_MS, name = "Claude Code" } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: env || childEnv(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${name} took too long to answer.`)); }, timeoutMs);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end(input);
  });
}

// Saves what the extension reported for gameguard.js, then starts the guard if
// it isn't running (for example after it was ended in Task Manager).
function reportGames(msg) {
  const guard = require(path.join(__dirname, "gameguard.js"));
  const state = {
    date: String(msg.date || ""),
    dayStartHour: Number(msg.dayStartHour) || 0,
    done: !!msg.done,
    enabled: msg.enabled !== false,
    processes: Array.isArray(msg.processes) ? msg.processes.map(String) : guard.DEFAULT_GAMES,
    updatedAt: Date.now()
  };
  fs.mkdirSync(path.dirname(guard.STATE_PATH), { recursive: true });
  fs.writeFileSync(guard.STATE_PATH, JSON.stringify(state, null, 2));
  if (guard.otherGuardRunning()) return { guard: "running" };
  // On Windows, Firefox closes everything the bridge starts when the bridge
  // exits, so ask Task Scheduler (set up by install.js) to start it instead.
  if (process.platform === "win32" && spawnSync("schtasks", ["/run", "/tn", GUARD_TASK], { windowsHide: true, stdio: "ignore" }).status === 0) {
    return { guard: "started" };
  }
  const child = spawn(process.execPath, [path.join(__dirname, "gameguard.js")], { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  return { guard: "started" };
}

// ---- Codex (OpenAI's CLI, signed in with a ChatGPT plan) ----

// Codex has no separate system prompt flag, so a new conversation gets the
// instructions at the top of its first message, and resumed turns keep them.
function codexPrompt({ system, prompt }) {
  if (!system) return prompt || "";
  return [
    "Follow the instructions below for this whole conversation. Answer in text only: don't run commands, read files or edit anything.",
    `<instructions>\n${system}\n</instructions>`,
    prompt || ""
  ].join("\n\n");
}

// argv for `codex exec`. Read-only sandbox and an empty working folder, like
// Claude Code's tools-off mode; -o writes the final answer to a file.
function buildCodexArgs({ sessionId, model, outFile, imageFiles = [] }) {
  const common = ["--json", "--skip-git-repo-check", "-o", outFile];
  if (model) common.push("-m", model);
  for (const f of imageFiles) common.push("-i", f);
  if (sessionId) return ["exec", "-s", "read-only", "resume", ...common, sessionId, "-"];
  return ["exec", "-s", "read-only", ...common, "-"];
}

// Reads `codex exec --json` events: the thread id, the last agent message and
// any failure.
function parseCodexEvents(stdout) {
  const out = { threadId: null, text: "", error: "" };
  for (const line of String(stdout || "").split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== "object") continue;
    if (e.type === "thread.started" && e.thread_id) out.threadId = e.thread_id;
    if (e.type === "item.completed" && e.item && e.item.type === "agent_message" && typeof e.item.text === "string") out.text = e.item.text;
    if (e.type === "turn.failed") out.error = String((e.error && e.error.message) || "Codex failed to answer.");
  }
  return out;
}

const CODEX_LOGIN = "Codex isn't signed in. Run `codex login` in a terminal and sign in with your ChatGPT account.";
const isAuthError = (t) => /not logged in|login|log in|unauthori[sz]ed|401|auth/i.test(t);

async function askCodex(msg, { command, args: baseArgs = [] }, env) {
  let sessionId = msg.sessionId || null;
  if (sessionId) {
    if (!sessionId.startsWith(CODEX_PREFIX)) throw new Error(OTHER_TOOL);
    sessionId = sessionId.slice(CODEX_PREFIX.length);
  }
  const outFile = path.join(os.tmpdir(), `lcdl-codex-${process.pid}-${Date.now()}.txt`);
  const input = sessionId ? msg.prompt || "" : codexPrompt(msg);
  const imageFiles = writeImageFiles(parseImages(msg.images));
  const cleanup = () => { for (const f of imageFiles) fs.rmSync(f, { force: true }); };
  let r;
  try {
    r = await run(command, baseArgs.concat(buildCodexArgs({ sessionId, model: msg.model, outFile, imageFiles })), { input, cwd: WORK_DIR, env, name: "Codex" });
  } catch (e) {
    fs.rmSync(outFile, { force: true });
    cleanup();
    throw e;
  }
  cleanup();
  let last = "";
  try { last = fs.readFileSync(outFile, "utf8"); } catch { /* fall back to the events */ }
  fs.rmSync(outFile, { force: true });
  const ev = parseCodexEvents(r.stdout);
  const text = (last.trim() ? last : ev.text).trim();
  if (r.code !== 0 || ev.error || !text) {
    const why = (ev.error || r.stderr.split("\n").find((l) => /error/i.test(l)) || r.stderr || `Codex exited with code ${r.code}`).trim().slice(0, 500);
    if (sessionId && /thread\/resume|no rollout|not found/i.test(r.stderr + ev.error)) throw new Error(`Couldn't resume the earlier Codex session. (${why})`);
    if (isAuthError(why)) throw new Error(`${CODEX_LOGIN} (${why})`);
    throw new Error(`Codex error: ${why}`);
  }
  const id = ev.threadId || sessionId;
  return { text, sessionId: id ? CODEX_PREFIX + id : null };
}

async function handleCodex(msg, config, env) {
  if (!config.codex) throw new Error("The bridge couldn't find Codex when it was installed. Install it (`npm install -g @openai/codex`), run `codex login` to sign in with ChatGPT, then run `node install.js` again.");
  const { command, args: baseArgs = [] } = config.codex;
  if (msg.type === "ping") {
    const v = await run(command, baseArgs.concat(["--version"]), { cwd: WORK_DIR, env, timeoutMs: 30000, name: "Codex" });
    if (v.code !== 0) throw new Error((v.stderr || v.stdout || "codex --version failed").trim());
    const login = await run(command, baseArgs.concat(["login", "status"]), { cwd: WORK_DIR, env, timeoutMs: 30000, name: "Codex" });
    if (login.code !== 0) throw new Error(CODEX_LOGIN);
    return { version: v.stdout.trim() };
  }
  if (msg.type === "ask") return askCodex(msg, config.codex, env);
  throw new Error(`Unknown message type: ${msg.type}`);
}

// The tool to use: what the extension asked for, else whichever was installed.
function providerFor(msg, config) {
  if (msg.provider === "codex" || msg.provider === "claude") return msg.provider;
  if (!config.claude && config.codex) return "codex";
  return "claude";
}

async function handle(msg, config = loadConfig()) {
  if (msg.type === "games") return reportGames(msg);
  if (providerFor(msg, config) === "codex") {
    fs.mkdirSync(WORK_DIR, { recursive: true });
    return handleCodex(msg, config, childEnv(process.env, config));
  }
  if (msg.sessionId && String(msg.sessionId).startsWith(CODEX_PREFIX)) throw new Error(OTHER_TOOL);
  if (!config.claude) throw new Error("The bridge couldn't find Claude Code when it was installed. Install Claude Code, then run `node install.js` again.");
  const { command, args: baseArgs = [] } = config.claude;
  const env = childEnv(process.env, config);
  fs.mkdirSync(WORK_DIR, { recursive: true });
  if (msg.type === "ping") {
    const r = await run(command, baseArgs.concat(["--version"]), { cwd: WORK_DIR, env, timeoutMs: 30000 });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout || "claude --version failed").trim());
    return { version: r.stdout.trim() };
  }
  if (msg.type === "ask") {
    const images = parseImages(msg.images);
    const input = images.length ? streamJsonInput(msg.prompt, images) : msg.prompt || "";
    const r = await run(command, baseArgs.concat(buildArgs({ ...msg, images })), { input, cwd: WORK_DIR, env });
    let data;
    try {
      data = parseResult(r.stdout);
    } catch {
      throw new Error((r.stderr || r.stdout || `Claude Code exited with code ${r.code}`).trim().slice(0, 500));
    }
    if (data.is_error || data.subtype !== "success") {
      const why = String(data.result || data.subtype || "unknown error");
      if (/login|log in|auth|api key/i.test(why)) throw new Error(`Claude Code isn't signed in. Run \`claude\` in a terminal and log in with your Pro account. (${why})`);
      throw new Error(`Claude Code error: ${why}`);
    }
    return { text: String(data.result || ""), sessionId: data.session_id || null };
  }
  throw new Error(`Unknown message type: ${msg.type}`);
}

// ---- native messaging framing: 4-byte little-endian length + UTF-8 JSON ----

function writeMessage(obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([header, body]));
}

function readOneMessage(stream) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    stream.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length < 4) return;
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) return;
      stream.pause();
      try { resolve(JSON.parse(buf.slice(4, 4 + len).toString("utf8"))); } catch (e) { reject(e); }
    });
    stream.on("end", () => reject(new Error("stdin closed before a full message arrived")));
  });
}

// Long-lived mode: the extension keeps this connection open while Firefox
// runs, and the bridge passes on each game that gameguard.js closes so the
// extension can open today's task in the right window.
function watchGames(send, intervalMs = 2000) {
  const { EVENTS_PATH } = require(path.join(__dirname, "gameguard.js"));
  const read = () => { try { return JSON.parse(fs.readFileSync(EVENTS_PATH, "utf8")); } catch { return null; } };
  let last = (read() || {}).at || 0;
  return setInterval(() => {
    const e = read();
    if (e && e.at > last) {
      last = e.at;
      send({ type: "gameClosed", label: String(e.label || ""), at: e.at });
    }
  }, intervalMs);
}

async function main() {
  let reply;
  try {
    const msg = await readOneMessage(process.stdin);
    if (msg.type === "watch") {
      writeMessage({ ok: true, watching: true });
      watchGames(writeMessage);
      // Firefox closes stdin when the extension disconnects.
      process.stdin.on("end", () => process.exit(0));
      process.stdin.resume();
      return;
    }
    reply = { ok: true, ...(await handle(msg)) };
  } catch (e) {
    reply = { ok: false, error: e.message || String(e) };
  }
  writeMessage(reply);
  process.exit(0);
}

if (require.main === module) main();
module.exports = { buildArgs, buildCodexArgs, parseImages, streamJsonInput, writeImageFiles, codexPrompt, parseCodexEvents, childEnv, parseResult, handle, watchGames, GUARD_TASK };
