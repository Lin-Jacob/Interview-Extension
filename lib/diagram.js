// Draws architecture diagrams (boxes and arrows) as SVG. The AI describes a
// diagram as JSON in a ```diagram code block instead of ASCII art:
//   { "nodes": [{ "id": "lb", "label": "Load balancer", "kind": "lb", "note": "round robin" }],
//     "edges": [["client", "lb", "HTTPS"], ["lb", "app"]], "direction": "LR" }
// kinds: client, service, lb, cache, db, queue, storage, cdn, external, other.
// Nodes are laid out in columns by how far along the request path they are.
// Built with DOM calls only (no innerHTML), so AI text can't inject markup.
(function (root) {
  const KINDS = {
    client: "Client", service: "Service", lb: "Load balancer", cache: "Cache", db: "Database",
    queue: "Queue", storage: "Storage", cdn: "CDN", external: "External", other: ""
  };
  const MAX_NODES = 24;

  const str = (x, n = 60) => String(x == null ? "" : x).trim().slice(0, n);

  // Cleans a diagram spec. Returns null when there's nothing to draw.
  function normalize(raw) {
    if (!raw || typeof raw !== "object") return null;
    const nodes = [];
    const ids = new Set();
    for (const n of Array.isArray(raw.nodes) ? raw.nodes : []) {
      const id = str(n && n.id, 40);
      const label = str(n && (n.label || n.id), 40);
      if (!id || ids.has(id) || nodes.length >= MAX_NODES) continue;
      ids.add(id);
      const kind = KINDS[n.kind] !== undefined ? n.kind : guessKind(label);
      nodes.push({ id, label, kind, note: str(n.note, 50) });
    }
    if (!nodes.length) return null;
    const edges = [];
    for (const e of Array.isArray(raw.edges) ? raw.edges : []) {
      const [from, to, label] = Array.isArray(e) ? e : [e && e.from, e && e.to, e && e.label];
      if (ids.has(str(from, 40)) && ids.has(str(to, 40)) && str(from, 40) !== str(to, 40)) edges.push({ from: str(from, 40), to: str(to, 40), label: str(label, 30) });
    }
    return { nodes, edges, direction: raw.direction === "TB" ? "TB" : "LR", title: str(raw.title, 80) };
  }

  function guessKind(label) {
    const l = label.toLowerCase();
    if (/client|browser|user|mobile|app$/.test(l)) return "client";
    if (/load balancer|\blb\b|gateway/.test(l)) return "lb";
    if (/cache|redis|memcache/.test(l)) return "cache";
    if (/\bdb\b|database|sql|postgres|mysql|dynamo|cassandra|mongo|replica|shard/.test(l)) return "db";
    if (/queue|kafka|stream|topic|sqs|pub\/?sub/.test(l)) return "queue";
    if (/s3|blob|object|storage|bucket|file/.test(l)) return "storage";
    if (/cdn|edge/.test(l)) return "cdn";
    return "service";
  }

  // Column (layer) for each node: longest path from a starting node, ignoring
  // arrows that point back (cycles).
  function layers(d) {
    const out = new Map(d.nodes.map((n) => [n.id, []]));
    for (const e of d.edges) out.get(e.from).push(e.to);
    const state = new Map();
    const back = new Set();
    const visit = (id) => {
      state.set(id, 1);
      for (const t of out.get(id)) {
        if (state.get(t) === 1) back.add(id + "\u0000" + t);
        else if (!state.get(t)) visit(t);
      }
      state.set(id, 2);
    };
    const hasIn = new Set(d.edges.map((e) => e.to));
    for (const n of d.nodes) if (!hasIn.has(n.id) && !state.get(n.id)) visit(n.id);
    for (const n of d.nodes) if (!state.get(n.id)) visit(n.id);
    const fwd = d.edges.filter((e) => !back.has(e.from + "\u0000" + e.to));
    const layer = new Map(d.nodes.map((n) => [n.id, 0]));
    for (let k = 0; k < d.nodes.length; k++) {
      let changed = false;
      for (const e of fwd) {
        if (layer.get(e.to) < layer.get(e.from) + 1) { layer.set(e.to, layer.get(e.from) + 1); changed = true; }
      }
      if (!changed) break;
    }
    return { layer, back };
  }

  // Positions for every node: { id: { x, y, w, h } } plus the overall size.
  function layout(d) {
    const { layer, back } = layers(d);
    const cols = [];
    for (const n of d.nodes) (cols[layer.get(n.id)] ||= []).push(n);
    // Order each column by where its parents are, to keep arrows from crossing.
    const order = new Map();
    cols.forEach((col, c) => {
      if (c) {
        const parentPos = (n) => {
          const ps = d.edges.filter((e) => e.to === n.id && order.has(e.from)).map((e) => order.get(e.from));
          return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 1e9;
        };
        col.sort((a, b) => parentPos(a) - parentPos(b));
      }
      col.forEach((n, i) => order.set(n.id, i));
    });
    const size = (n) => ({ w: Math.max(104, Math.min(190, 7.4 * Math.max(n.label.length, n.note.length * 0.85) + 30)), h: n.note ? 62 : 50 });
    const tb = d.direction === "TB";
    // Leave room between columns for the longest arrow label.
    const longest = Math.max(0, ...d.edges.map((e) => e.label.length));
    const gapMain = tb ? 56 : Math.max(64, Math.min(180, longest * 6.4 + 34));
    const gapCross = 22;
    const pos = {};
    let main = 12;
    let crossMax = 0;
    const colCross = [];
    cols.forEach((col, c) => {
      const sizes = col.map(size);
      const thick = Math.max(...sizes.map((s) => (tb ? s.h : s.w)));
      let cross = 0;
      col.forEach((n, i) => {
        const s = sizes[i];
        pos[n.id] = { ...s, main, cross, thick, col: c };
        cross += (tb ? s.w : s.h) + gapCross;
      });
      colCross[c] = cross - gapCross;
      crossMax = Math.max(crossMax, colCross[c]);
      main += thick + gapMain;
    });
    // Center every column across the widest one.
    for (const n of d.nodes) {
      const p = pos[n.id];
      const shift = (crossMax - colCross[p.col]) / 2 + 12;
      const along = p.main + (p.thick - (tb ? p.h : p.w)) / 2;
      if (tb) { p.x = p.cross + shift; p.y = along; } else { p.x = along; p.y = p.cross + shift; }
    }
    const width = tb ? crossMax + 24 : main - gapMain + 12;
    const height = tb ? main - gapMain + 12 : crossMax + 24;
    return { pos, back, width: Math.max(width, 140), height: Math.max(height, 74) };
  }

  const NS = "http://www.w3.org/2000/svg";
  function s(tag, attrs = {}, text) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, String(v));
    if (text !== undefined) e.textContent = text;
    return e;
  }

  let uid = 0;

  // An SVG element for a diagram. opts: { selected, onSelect(id), done: Set of ids,
  // highlight: Set of clickable ids (default: all when onSelect is given) }
  function render(spec, opts = {}) {
    const d = spec && spec.nodes && spec.edges && spec.direction ? spec : normalize(spec);
    if (!d) return null;
    const { pos, back, width, height } = layout(d);
    const id = `dg${++uid}`;
    const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, class: "diagram" + (opts.onSelect ? " clickable" : ""), role: "img", "aria-label": d.title || "Architecture diagram" });
    svg.style.maxWidth = `${Math.max(width, 280)}px`;
    const defs = s("defs");
    const marker = s("marker", { id: `${id}-arrow`, viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" });
    marker.append(s("path", { d: "M0,0 L10,5 L0,10 z", class: "dg-arrowhead" }));
    defs.append(marker);
    svg.append(defs);
    const tb = d.direction === "TB";
    const labels = [];
    for (const e of d.edges) {
      const a = pos[e.from];
      const b = pos[e.to];
      const isBack = back.has(e.from + "\u0000" + e.to);
      let path;
      let mx;
      let my;
      if (a.col === b.col || isBack) {
        // Same column or pointing back: loop around the side.
        if (tb) {
          const x1 = a.x + a.w; const y1 = a.y + a.h / 2; const x2 = b.x + b.w; const y2 = b.y + b.h / 2;
          const out = Math.max(x1, x2) + 36;
          path = `M${x1},${y1} C${out},${y1} ${out},${y2} ${x2 + 2},${y2}`;
          mx = out - 8; my = (y1 + y2) / 2;
        } else {
          const x1 = a.x + a.w / 2; const y1 = a.y + a.h; const x2 = b.x + b.w / 2; const y2 = b.y + b.h;
          const low = Math.max(y1, y2) + 30;
          path = `M${x1},${y1} C${x1},${low} ${x2},${low} ${x2},${y2 + 2}`;
          mx = (x1 + x2) / 2; my = low - 6;
        }
      } else if (tb) {
        const x1 = a.x + a.w / 2; const y1 = a.y + a.h; const x2 = b.x + b.w / 2; const y2 = b.y - 2;
        const c = (y1 + y2) / 2;
        path = `M${x1},${y1} C${x1},${c} ${x2},${c} ${x2},${y2}`;
        mx = (x1 + x2) / 2; my = c;
      } else {
        const x1 = a.x + a.w; const y1 = a.y + a.h / 2; const x2 = b.x - 2; const y2 = b.y + b.h / 2;
        const c = (x1 + x2) / 2;
        path = `M${x1},${y1} C${c},${y1} ${c},${y2} ${x2},${y2}`;
        mx = c; my = (y1 + y2) / 2;
      }
      svg.append(s("path", { d: path, class: "dg-edge", "marker-end": `url(#${id}-arrow)` }));
      if (e.label) labels.push({ x: mx, y: my, text: e.label });
    }
    for (const n of d.nodes) {
      const p = pos[n.id];
      const g = s("g", { class: `dg-node dg-${n.kind}` + (opts.selected === n.id ? " selected" : "") + (opts.done && opts.done.has(n.id) ? " done" : "") + (opts.highlight && opts.highlight.has(n.id) ? " hot" : ""), "data-id": n.id });
      g.append(s("rect", { x: p.x, y: p.y, width: p.w, height: p.h, rx: n.kind === "db" || n.kind === "storage" ? 14 : 8 }));
      const kind = KINDS[n.kind];
      const top = p.y + (n.note ? 17 : 18);
      if (kind) g.append(s("text", { x: p.x + p.w / 2, y: top, class: "dg-kind" }, kind.toUpperCase()));
      g.append(s("text", { x: p.x + p.w / 2, y: kind ? top + 17 : p.y + p.h / 2 + 5, class: "dg-label" }, n.label));
      if (n.note) g.append(s("text", { x: p.x + p.w / 2, y: top + 33, class: "dg-note" }, n.note));
      if (opts.done && opts.done.has(n.id)) g.append(s("text", { x: p.x + p.w - 10, y: p.y + 14, class: "dg-check" }, "✓"));
      if (opts.onSelect && (!opts.highlight || opts.highlight.has(n.id))) {
        g.setAttribute("tabindex", "0");
        g.setAttribute("role", "button");
        g.addEventListener("click", () => opts.onSelect(n.id));
        g.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); opts.onSelect(n.id); } });
      }
      svg.append(g);
    }
    for (const l of labels) {
      const w = l.text.length * 6.2 + 10;
      svg.append(s("rect", { x: l.x - w / 2, y: l.y - 9, width: w, height: 16, rx: 4, class: "dg-edge-label-bg" }));
      svg.append(s("text", { x: l.x, y: l.y + 3, class: "dg-edge-label" }, l.text));
    }
    return svg;
  }

  // For ```diagram blocks in Markdown: the drawing, or null if the JSON is bad.
  function fromText(text) {
    let raw;
    try { raw = JSON.parse(String(text || "")); } catch { return null; }
    const d = normalize(raw);
    if (!d) return null;
    const fig = document.createElement("figure");
    fig.className = "diagram-figure";
    fig.append(render(d));
    if (d.title) { const c = document.createElement("figcaption"); c.textContent = d.title; fig.append(c); }
    return fig;
  }

  // The diagram as text, for prompts (e.g. grading a drawing-board answer).
  function toText(spec) {
    const d = normalize(spec);
    if (!d) return "(empty diagram)";
    const name = new Map(d.nodes.map((n) => [n.id, n.label]));
    return [
      "Boxes: " + d.nodes.map((n) => `${n.label}${KINDS[n.kind] && KINDS[n.kind] !== n.label ? ` (${KINDS[n.kind].toLowerCase()})` : ""}${n.note ? ` [${n.note}]` : ""}`).join("; "),
      "Arrows: " + (d.edges.length ? d.edges.map((e) => `${name.get(e.from)} → ${name.get(e.to)}${e.label ? ` (${e.label})` : ""}`).join("; ") : "none")
    ].join("\n");
  }

  const api = { KINDS, normalize, layout, render, fromText, toText, guessKind };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Diagram = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
