/* global el, Diagram */
/* exported Board */
// A small drawing board for designing a system: add boxes, drag them around,
// connect them with labeled arrows. The result is a { nodes, edges } spec that
// the AI grades as text (Diagram.toText), so no picture reading is needed.
//
// Board.create({ value, locked, onChange }) returns an element. `value` is
// { nodes: [{ id, label, kind, x, y }], edges: [[from, to, label]] }.

const Board = (() => {
  const W = 760;
  const H = 430;
  const NW = 128;
  const NH = 48;
  const PALETTE = [
    ["client", "Client"], ["lb", "Load balancer"], ["service", "Service"], ["cache", "Cache"],
    ["db", "Database"], ["queue", "Queue"], ["storage", "Object storage"], ["cdn", "CDN"], ["other", "Other"]
  ];
  const NS = "http://www.w3.org/2000/svg";
  const s = (tag, attrs = {}, text) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, String(v));
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function clean(value) {
    const v = value && typeof value === "object" ? value : {};
    const nodes = (Array.isArray(v.nodes) ? v.nodes : []).filter((n) => n && n.id).map((n) => ({
      id: String(n.id), label: String(n.label || ""), kind: Diagram.KINDS[n.kind] !== undefined ? n.kind : "service",
      x: clamp(Number(n.x) || 20, 0, W - NW), y: clamp(Number(n.y) || 20, 0, H - NH)
    }));
    const ids = new Set(nodes.map((n) => n.id));
    const edges = (Array.isArray(v.edges) ? v.edges : []).filter((e) => Array.isArray(e) && ids.has(e[0]) && ids.has(e[1])).map((e) => [e[0], e[1], String(e[2] || "")]);
    return { nodes, edges };
  }

  function create({ value, locked, onChange }) {
    const state = clean(value);
    let selected = null;      // { node: id } or { edge: index }
    let connecting = false;   // next node click finishes an arrow from the selected node
    let freezeEditor = false;
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "board-canvas" + (locked ? " locked" : "") });
    const editor = el("div", { class: "board-editor" });
    const wrap = el("div", { class: "board" });
    const emit = () => onChange && onChange(JSON.parse(JSON.stringify(state)), { quiet: true });

    const nodeById = (id) => state.nodes.find((n) => n.id === id);
    const center = (n) => ({ x: n.x + NW / 2, y: n.y + NH / 2 });

    // Where an arrow from a to b leaves a's box edge.
    function edgePoint(n, toward) {
      const c = center(n);
      const dx = toward.x - c.x;
      const dy = toward.y - c.y;
      if (!dx && !dy) return c;
      const k = Math.min(Math.abs((NW / 2 + 3) / (dx || 1e-9)), Math.abs((NH / 2 + 3) / (dy || 1e-9)));
      return { x: c.x + dx * k, y: c.y + dy * k };
    }

    function toSvg(ev) {
      const m = svg.getScreenCTM();
      if (!m) return { x: 0, y: 0 };
      const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
      return { x: p.x, y: p.y };
    }

    function draw() {
      svg.replaceChildren();
      const defs = s("defs");
      const mk = s("marker", { id: "board-arrow", viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" });
      mk.append(s("path", { d: "M0,0 L10,5 L0,10 z", class: "dg-arrowhead" }));
      defs.append(mk);
      svg.append(defs, s("rect", { x: 0, y: 0, width: W, height: H, class: "board-bg" }));
      if (!state.nodes.length) {
        svg.append(s("text", { x: W / 2, y: H / 2, class: "board-empty" }, locked ? "Nothing drawn." : "Add boxes with the buttons above, then connect them."));
      }
      state.edges.forEach((e, i) => {
        const a = nodeById(e[0]);
        const b = nodeById(e[1]);
        const p1 = edgePoint(a, center(b));
        const p2 = edgePoint(b, center(a));
        const isSel = selected && selected.edge === i;
        const g = s("g", { class: "board-edge" + (isSel ? " selected" : "") });
        g.append(s("line", { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, class: "board-hit" }));
        g.append(s("line", { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, class: "dg-edge", "marker-end": "url(#board-arrow)" }));
        if (e[2]) {
          const mx = (p1.x + p2.x) / 2;
          const my = (p1.y + p2.y) / 2;
          const w = e[2].length * 6.2 + 10;
          g.append(s("rect", { x: mx - w / 2, y: my - 9, width: w, height: 16, rx: 4, class: "dg-edge-label-bg" }));
          g.append(s("text", { x: mx, y: my + 3, class: "dg-edge-label" }, e[2]));
        }
        if (!locked) g.addEventListener("pointerdown", (ev) => { ev.stopPropagation(); selected = { edge: i }; connecting = false; draw(); });
        svg.append(g);
      });
      for (const n of state.nodes) {
        const isSel = selected && selected.node === n.id;
        const g = s("g", { class: `dg-node dg-${n.kind}` + (isSel ? " selected" : "") + (connecting && !isSel ? " target" : "") });
        g.append(s("rect", { x: n.x, y: n.y, width: NW, height: NH, rx: n.kind === "db" || n.kind === "storage" ? 14 : 8 }));
        const kind = Diagram.KINDS[n.kind];
        if (kind) g.append(s("text", { x: n.x + NW / 2, y: n.y + 17, class: "dg-kind" }, kind.toUpperCase()));
        g.append(s("text", { x: n.x + NW / 2, y: kind ? n.y + 35 : n.y + NH / 2 + 5, class: "dg-label" }, (n.label || "(no name)").slice(0, 20)));
        if (!locked) g.addEventListener("pointerdown", (ev) => startDrag(ev, n));
        svg.append(g);
      }
      if (!freezeEditor) drawEditor();
    }

    function startDrag(ev, n) {
      ev.stopPropagation();
      ev.preventDefault();
      if (connecting && selected && selected.node && selected.node !== n.id) {
        const dup = state.edges.some((e) => e[0] === selected.node && e[1] === n.id);
        if (!dup) state.edges.push([selected.node, n.id, ""]);
        connecting = false;
        selected = { edge: dup ? state.edges.findIndex((e) => e[0] === selected.node && e[1] === n.id) : state.edges.length - 1 };
        emit(); draw();
        return;
      }
      if (ev.shiftKey && selected && selected.node && selected.node !== n.id) {
        state.edges.push([selected.node, n.id, ""]);
        selected = { node: n.id };
        emit(); draw();
        return;
      }
      selected = { node: n.id };
      connecting = false;
      const start = toSvg(ev);
      const ox = n.x;
      const oy = n.y;
      let moved = false;
      const move = (e) => {
        const p = toSvg(e);
        n.x = clamp(ox + p.x - start.x, 0, W - NW);
        n.y = clamp(oy + p.y - start.y, 0, H - NH);
        moved = true;
        draw();
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        if (moved) emit();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      draw();
    }

    // A free spot for a new box, scanning a grid left to right.
    function freeSpot() {
      for (let row = 0; row < 6; row++) {
        for (let col = 0; col < 5; col++) {
          const x = 20 + col * (NW + 22);
          const y = 20 + row * (NH + 22);
          if (x + NW > W || y + NH > H) continue;
          if (!state.nodes.some((n) => Math.abs(n.x - x) < NW && Math.abs(n.y - y) < NH)) return { x, y };
        }
      }
      return { x: 20 + Math.random() * (W - NW - 40), y: 20 + Math.random() * (H - NH - 40) };
    }

    function add(kind, label) {
      let i = state.nodes.length + 1;
      while (nodeById(`n${i}`)) i++;
      const id = `n${i}`;
      state.nodes.push({ id, label, kind, ...freeSpot() });
      // A new box is connected from the selected one, which is how most designs grow.
      selected = { node: id };
      connecting = false;
      emit(); draw();
      const input = editor.querySelector("input");
      if (input) { input.focus(); input.select(); }
    }

    function remove() {
      if (selected && selected.node) {
        state.nodes = state.nodes.filter((n) => n.id !== selected.node);
        state.edges = state.edges.filter((e) => e[0] !== selected.node && e[1] !== selected.node);
      } else if (selected && selected.edge !== undefined) {
        state.edges.splice(selected.edge, 1);
      }
      selected = null;
      connecting = false;
      emit(); draw();
    }

    function drawEditor() {
      if (locked) { editor.replaceChildren(); return; }
      if (selected && selected.node && nodeById(selected.node)) {
        const n = nodeById(selected.node);
        const name = el("input", { type: "text", value: n.label, placeholder: "Name, e.g. Redis or Upload service", maxlength: "30" });
        name.addEventListener("input", () => { n.label = name.value; emit(); redrawSoon(); });
        const kind = el("select", {}, ...PALETTE.map(([k, l]) => el("option", { value: k, selected: n.kind === k }, l)));
        kind.addEventListener("change", () => { n.kind = kind.value; emit(); draw(); });
        editor.replaceChildren(
          el("span", { class: "muted small" }, "Box"), name, kind,
          el("button", { type: "button", class: connecting ? "" : "secondary", onclick: () => { connecting = !connecting; draw(); } }, connecting ? "Click a box to connect…" : "Draw arrow from here"),
          el("button", { type: "button", class: "secondary", onclick: remove }, "Delete"));
      } else if (selected && selected.edge !== undefined && state.edges[selected.edge]) {
        const e = state.edges[selected.edge];
        const label = el("input", { type: "text", value: e[2], placeholder: "Arrow label, e.g. read on cache miss", maxlength: "30" });
        label.addEventListener("input", () => { e[2] = label.value; emit(); redrawSoon(); });
        editor.replaceChildren(
          el("span", { class: "muted small" }, `Arrow ${nodeById(e[0]).label || "?"} → ${nodeById(e[1]).label || "?"}`), label,
          el("button", { type: "button", class: "secondary", onclick: () => { state.edges[selected.edge] = [e[1], e[0], e[2]]; emit(); draw(); } }, "Reverse"),
          el("button", { type: "button", class: "secondary", onclick: remove }, "Delete"));
      } else {
        editor.replaceChildren(el("span", { class: "muted small" },
          "Click a box to rename it or draw an arrow from it (or Shift+click another box). Drag boxes to move them. Click an arrow to label it."));
      }
    }

    // Redraws the canvas but not the editor, so typing keeps focus.
    let pending = 0;
    function redrawSoon() {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => { freezeEditor = true; draw(); freezeEditor = false; });
    }

    if (!locked) {
      svg.addEventListener("pointerdown", () => { selected = null; connecting = false; draw(); });
      wrap.addEventListener("keydown", (ev) => {
        if ((ev.key === "Delete" || ev.key === "Backspace") && selected && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { ev.preventDefault(); remove(); }
        if (ev.key === "Escape") { connecting = false; selected = null; draw(); }
      });
      wrap.setAttribute("tabindex", "-1");
      wrap.append(el("div", { class: "board-palette" },
        el("span", { class: "muted small" }, "Add:"),
        ...PALETTE.map(([k, l]) => el("button", { type: "button", class: "secondary chip-btn", onclick: () => add(k, k === "other" ? "" : l) }, `+ ${l}`))));
    }
    wrap.append(svg, editor);
    draw();
    return wrap;
  }

  return { create, clean };
})();
