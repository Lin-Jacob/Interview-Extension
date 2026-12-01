/* global el, Quiz, Board */
/* exported QuizUI */
// Draws one interactive quiz question and reports answer changes. Drag-and-drop
// questions also work by clicking: click a chip, then click where it goes.
//
// QuizUI.render(q, { index, value, seed, locked, result, onChange }) returns an element.
// `value` is the current answer; `onChange(newValue)` is called on every change and
// the caller re-renders the question.

const QuizUI = (() => {
  const letter = (i) => String.fromCharCode(65 + i);

  // Which chip is picked up by click (for click-to-place), per question.
  const held = new Map();

  function prompt(q, i) {
    const tag = {
      mc: Array.isArray(q.answer) ? "Select all that apply" : "Multiple choice",
      order: "Drag into order", match: "Drag to match", fill: "Complete the diagram",
      estimate: "Estimate", free: "Written answer", draw: "Design it"
    }[q.type];
    return el("div", { class: "prompt" }, el("span", { class: "qtag" }, tag), `${i + 1}. ${q.q}`);
  }

  // ---------- multiple choice ----------

  function mc(q, { value, locked, result, onChange, seed }) {
    const multi = Array.isArray(q.answer);
    const picked = new Set(multi ? (Array.isArray(value) ? value : []) : value === null || value === undefined || value === "" ? [] : [Number(value)]);
    const order = Quiz.shuffled(q.options.map((_, i) => i), seed);
    const right = new Set(multi ? q.answer : [q.answer]);
    return el("div", { class: "options" }, ...order.map((i, pos) => {
      const on = picked.has(i);
      let cls = "option" + (on ? " on" : "");
      if (result) cls += right.has(i) ? " right" : on ? " wrong" : "";
      return el("button", {
        class: cls, type: "button", disabled: locked,
        onclick: () => {
          if (multi) { on ? picked.delete(i) : picked.add(i); onChange([...picked].sort((a, b) => a - b)); }
          else onChange(i);
        }
      }, el("span", { class: "key" }, multi ? (on ? "☑" : "☐") : letter(pos)), el("span", {}, q.options[i]));
    }));
  }

  // ---------- ordering ----------

  function order(q, { value, locked, result, onChange, seed }) {
    const list = Array.isArray(value) && value.length === q.items.length ? value.slice() : Quiz.shuffled(q.items, seed);
    const move = (from, to) => {
      if (to < 0 || to >= list.length || from === to) return;
      const [x] = list.splice(from, 1);
      list.splice(to, 0, x);
      onChange(list);
    };
    const wrap = el("ol", { class: "order-list" });
    list.forEach((item, i) => {
      const ok = result ? q.items[i] === item : null;
      const li = el("li", { class: "order-item" + (ok === true ? " right" : ok === false ? " wrong" : ""), draggable: locked ? "false" : "true" },
        el("span", { class: "grip" }, "⠿"),
        el("span", { class: "spacer" }, item),
        locked ? null : el("button", { class: "mini", type: "button", title: "Move up", disabled: i === 0, onclick: () => move(i, i - 1) }, "↑"),
        locked ? null : el("button", { class: "mini", type: "button", title: "Move down", disabled: i === list.length - 1, onclick: () => move(i, i + 1) }, "↓"));
      if (!locked) {
        li.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", String(i)); li.classList.add("dragging"); });
        li.addEventListener("dragend", () => li.classList.remove("dragging"));
        li.addEventListener("dragover", (e) => { e.preventDefault(); li.classList.add("over"); });
        li.addEventListener("dragleave", () => li.classList.remove("over"));
        li.addEventListener("drop", (e) => { e.preventDefault(); move(Number(e.dataTransfer.getData("text/plain")), i); });
      }
      wrap.append(li);
    });
    // Save the starting shuffle, so it isn't counted as "no answer" if it's left alone.
    if (!Array.isArray(value) && !locked) queueMicrotask(() => onChange(list));
    return wrap;
  }

  // ---------- slots: match and fill ----------

  // Shared by "match" and "fill": a row of slots and a bank of chips. `slots`
  // is the current chip in each slot (or null).
  function slotMachine({ key, choices, slots, locked, onChange }) {
    const used = new Set(slots.filter(Boolean));
    const place = (chip, at) => {
      const next = slots.slice();
      const from = next.indexOf(chip);
      if (from >= 0) next[from] = next[at] || null; // swap with whatever was there
      next[at] = chip;
      held.delete(key);
      onChange(next);
    };
    const clear = (at) => { const next = slots.slice(); next[at] = null; onChange(next); };
    const chip = (text) => {
      const c = el("button", { class: "chip" + (held.get(key) === text ? " held" : ""), type: "button", draggable: locked ? "false" : "true", disabled: locked,
        onclick: () => { held.get(key) === text ? held.delete(key) : held.set(key, text); onChange(slots.slice()); } }, text);
      c.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", text));
      return c;
    };
    const slot = (at, { ok } = {}) => {
      const v = slots[at];
      const s = el("div", { class: "slot" + (v ? " filled" : "") + (ok === true ? " right" : ok === false ? " wrong" : ""), title: v && !locked ? "Click to take it out" : "",
        onclick: () => {
          if (locked) return;
          const h = held.get(key);
          if (h) place(h, at);
          else if (v) clear(at);
        } }, v || "drop here");
      if (!locked) {
        s.addEventListener("dragover", (e) => { e.preventDefault(); s.classList.add("over"); });
        s.addEventListener("dragleave", () => s.classList.remove("over"));
        s.addEventListener("drop", (e) => { e.preventDefault(); const t = e.dataTransfer.getData("text/plain"); if (choices.includes(t)) place(t, at); });
      }
      return s;
    };
    const bank = el("div", { class: "bank" }, ...choices.filter((c) => !used.has(c)).map(chip));
    if (!locked) {
      bank.addEventListener("dragover", (e) => e.preventDefault());
      bank.addEventListener("drop", (e) => { e.preventDefault(); const t = e.dataTransfer.getData("text/plain"); const at = slots.indexOf(t); if (at >= 0) clear(at); });
    }
    return { slot, bank };
  }

  function match(q, { index, value, locked, result, onChange, seed }) {
    const slots = q.pairs.map((_, i) => (Array.isArray(value) && value[i]) || null);
    const choices = Quiz.shuffled(q.pairs.map((p) => p[1]), seed);
    const { slot, bank } = slotMachine({ key: `m${index}`, choices, slots, locked, onChange });
    return el("div", {},
      el("div", { class: "match-grid" }, ...q.pairs.flatMap((p, i) => [
        el("div", { class: "match-left" }, p[0]),
        slot(i, { ok: result ? slots[i] === p[1] : undefined })])),
      locked ? null : bank);
  }

  function fill(q, { index, value, locked, result, onChange, seed }) {
    const slots = q.answers.map((_, i) => (Array.isArray(value) && value[i]) || null);
    const choices = Quiz.shuffled(q.answers.concat(q.extra || []), seed);
    const { slot, bank } = slotMachine({ key: `f${index}`, choices, slots, locked, onChange });
    let k = 0;
    const flow = el("div", { class: "flow" });
    q.flow.forEach((node, i) => {
      if (i) flow.append(el("span", { class: "arrow" }, "→"));
      if (node === null) { const at = k++; flow.append(slot(at, { ok: result ? slots[at] === q.answers[at] : undefined })); }
      else flow.append(el("div", { class: "node" }, node));
    });
    return el("div", {}, flow, locked ? null : bank);
  }

  // ---------- estimate ----------

  function estimate(q, { value, locked, onChange }) {
    const input = el("input", { type: "text", inputmode: "decimal", placeholder: "e.g. 1200 or 1.2k", disabled: locked, class: "estimate" });
    input.value = value == null ? "" : String(value);
    input.addEventListener("change", () => onChange(input.value));
    input.addEventListener("input", () => onChange(input.value, { quiet: true }));
    const n = Quiz.parseNumber(input.value);
    return el("div", { class: "row" }, input, q.unit ? el("span", { class: "muted" }, q.unit) : null,
      n > 0 && !/^\d+$/.test(input.value.trim()) ? el("span", { class: "muted small" }, `= ${n.toLocaleString("en-US")}`) : null);
  }

  // ---------- written answers ----------

  function free(q, { value, locked, onChange }) {
    const box = el("textarea", { rows: "4", placeholder: "Your answer, a few sentences, the way you'd say it in an interview", disabled: locked });
    box.value = typeof value === "string" ? value : "";
    box.addEventListener("input", () => onChange(box.value, { quiet: true }));
    return box;
  }

  // ---------- diagrams: a picture, plus optional notes ----------

  const MAX_SIDE = 1600;

  // Shrinks a picture to at most 1600px a side as JPEG, so it stays small
  // enough to save as a draft and send to the AI.
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file isn't a picture Firefox can open.")); };
      img.src = url;
    });
  }

  // The diagram question taking pastes (Ctrl+V anywhere on the page goes to the
  // first unanswered one), so the page can route them.
  const pasteTargets = [];
  const pictureErrors = new Map();
  document.addEventListener("paste", (e) => {
    const file = [...(e.clipboardData ? e.clipboardData.files : [])].find((f) => f.type.startsWith("image/"));
    if (!file) return;
    const target = pasteTargets.find((t) => t.isActive()) || pasteTargets.find((t) => !t.hasImage()) || pasteTargets[0];
    if (!target) return;
    e.preventDefault();
    target.take(file);
  });

  function draw(q, { index, value, locked, onChange }) {
    const v = value && typeof value === "object" ? value : { text: typeof value === "string" ? value : "", image: null, board: null };
    const error = pictureErrors.get(index) || "";
    const take = async (file) => {
      let image;
      try { image = await shrink(file); } catch (e) { pictureErrors.set(index, e.message); onChange(latest()); return; }
      pictureErrors.delete(index);
      onChange({ ...latest(), image });
    };
    // The drawing board keeps its own state and reports every change quietly.
    let board = v.board || null;
    const boardEl = Board.create({ value: board, locked, onChange: (b) => { board = b; onChange({ ...v, board: b }, { quiet: true }); } });
    const latest = () => ({ ...v, board });

    const picker = el("input", { type: "file", accept: "image/*", style: "display:none" });
    picker.addEventListener("change", () => { if (picker.files[0]) take(picker.files[0]); });
    const zone = el("div", { class: "drop-zone" + (v.image ? " has-image" : ""), tabindex: "0" });
    if (v.image) {
      zone.append(el("img", { src: v.image, alt: "Your diagram" }));
      if (!locked) zone.append(el("div", { class: "row" },
        el("button", { class: "secondary", type: "button", onclick: () => picker.click() }, "Replace"),
        el("button", { class: "secondary", type: "button", onclick: () => onChange({ ...latest(), image: null }) }, "Remove")));
    } else if (!locked) {
      zone.append(
        el("div", {}, el("strong", {}, "Paste (Ctrl+V), drop, or "), el("button", { class: "linklike", type: "button", onclick: () => picker.click() }, "choose a picture")),
        el("div", { class: "muted small" }, "A photo of paper or a screenshot from Excalidraw or draw.io, if you'd rather draw somewhere else."));
    }
    const notes = el("textarea", { rows: "3", placeholder: "Notes: explain your choices (what each part does, trade-offs). Optional but it helps the grade.", disabled: locked });
    notes.value = v.text || "";
    notes.addEventListener("input", () => onChange({ ...latest(), text: notes.value }, { quiet: true }));
    if (!locked) {
      zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
      zone.addEventListener("dragleave", () => zone.classList.remove("over"));
      zone.addEventListener("drop", (e) => {
        e.preventDefault(); zone.classList.remove("over");
        const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/"));
        if (f) take(f);
      });
      for (let i = pasteTargets.length - 1; i >= 0; i--) if (pasteTargets[i].index === index || !pasteTargets[i].zone.isConnected) pasteTargets.splice(i, 1);
      pasteTargets.push({ index, zone, isActive: () => zone.contains(document.activeElement) || notes.contains(document.activeElement) || boardEl.contains(document.activeElement), hasImage: () => !!v.image, take });
    }
    const picture = v.image || !locked
      ? el("details", { class: "picture-alt", open: !!v.image }, el("summary", {}, v.image ? "Your picture" : "Or use a picture instead"), zone, picker)
      : null;
    return el("div", {}, boardEl, notes, picture, error ? el("div", { class: "error small" }, error) : null);
  }

  // ---------- feedback after grading ----------

  function feedback(q, r) {
    if (!r) return null;
    const local = !Quiz.isAiGraded(q);
    const verdict = local ? (r.score >= 10 ? "Correct" : r.score > 0 ? "Partly right" : "Not quite") : `${r.score}/10`;
    return el("div", { class: "result " + (r.score >= 10 ? "good" : r.score >= 5 ? "ok" : "bad") },
      el("div", { class: "score" }, verdict + (local && r.score < 10 && r.score > 0 ? ` (${r.score}/10)` : "")),
      r.feedback ? el("div", {}, r.feedback) : null,
      r.modelAnswer ? el("div", { class: "muted small", style: "margin-top:4px" }, el("strong", {}, local ? "Answer: " : "Model answer: "), r.modelAnswer) : null);
  }

  const DRAW = { mc, order, match, fill, estimate, free, draw };

  function render(q, opts) {
    const body = DRAW[q.type] ? DRAW[q.type](q, opts) : free(q, opts);
    return el("div", { class: "q q-" + q.type, "data-index": String(opts.index) }, prompt(q, opts.index), body, feedback(q, opts.result));
  }

  return { render };
})();
