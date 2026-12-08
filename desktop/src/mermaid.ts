import { marked } from "marked";
import { detectLanguage, highlightLine, type HighlightLang } from "./highlight";

export type FlowDirection = "LR" | "RL" | "TD" | "TB";

export interface FlowNode {
  id: string;
  label: string;
  shape: "rect" | "round" | "diamond";
}

export interface FlowEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
}

export interface ParsedFlowchart {
  direction: FlowDirection;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function parseNodeToken(raw: string): FlowNode | null {
  const t = raw.trim();
  if (!t) return null;

  // Match ID followed by shape delimiters: ["..."], (...), {...}, ([...]), [[...]]
  const m = t.match(/^([A-Za-z0-9_.-]+)\s*(?:\(\[(.*?)\]\)|\[\[(.*?)\]\]|\[(.*?)\]|\((.*?)\)|\{(.*?)\})$/);
  if (m) {
    const id = m[1];
    const labelRaw = m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? id;
    const shape: FlowNode["shape"] = m[6] !== undefined ? "diamond" : m[2] !== undefined || m[5] !== undefined ? "round" : "rect";
    return { id, label: unquote(labelRaw), shape };
  }

  const bare = t.match(/^([A-Za-z0-9_.-]+)$/);
  if (bare) {
    return { id: bare[1], label: bare[1], shape: "rect" };
  }
  return null;
}

export function parseMermaidFlowchart(source: string): ParsedFlowchart | null {
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("%%"));

  if (lines.length === 0) return null;

  const headerMatch = lines[0].match(/^(?:flowchart|graph)\s+(LR|RL|TD|TB)\b/i);
  if (!headerMatch) return null;

  const direction = headerMatch[1].toUpperCase() as FlowDirection;
  const nodeMap = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];

  const ensureNode = (token: string): string | null => {
    const parsed = parseNodeToken(token);
    if (!parsed) return null;
    const existing = nodeMap.get(parsed.id);
    if (!existing) {
      nodeMap.set(parsed.id, parsed);
    } else if (parsed.label !== parsed.id && existing.label === existing.id) {
      nodeMap.set(parsed.id, parsed);
    }
    return parsed.id;
  };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].replace(/;$/, "").trim();
    if (!line || /^(?:subgraph|end|style|classDef|class|click|linkStyle)\b/i.test(line)) {
      continue;
    }

    // Split chained edges by edge operators: -->, -.->, ==>, ---, with optional |label|
    const edgeRe = /\s+(-->|-\.->|==>|---)(?:\|([^|]*)\|)?\s+/g;
    const parts: string[] = [];
    const ops: Array<{ op: string; label?: string }> = [];
    let last = 0;

    for (const m of line.matchAll(edgeRe)) {
      const idx = m.index ?? 0;
      parts.push(line.slice(last, idx));
      ops.push({ op: m[1], label: m[2]?.trim() || undefined });
      last = idx + m[0].length;
    }
    parts.push(line.slice(last));

    if (ops.length === 0) {
      ensureNode(line);
      continue;
    }

    for (let j = 0; j < ops.length; j++) {
      const fromGroup = parts[j].split("&").map((s) => s.trim()).filter(Boolean);
      const toGroup = parts[j + 1].split("&").map((s) => s.trim()).filter(Boolean);
      const dashed = ops[j].op === "-.->";

      for (const fTok of fromGroup) {
        const fromId = ensureNode(fTok);
        if (!fromId) continue;
        for (const tTok of toGroup) {
          const toId = ensureNode(tTok);
          if (!toId) continue;
          edges.push({ from: fromId, to: toId, label: ops[j].label, dashed });
        }
      }
    }
  }

  if (nodeMap.size === 0) return null;
  return {
    direction,
    nodes: Array.from(nodeMap.values()),
    edges,
  };
}

function estimateTextWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    // CJK / full-width characters take ~13px, ASCII takes ~7.5px
    w += ch.charCodeAt(0) > 0x2e80 ? 13 : 7.5;
  }
  return w;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderMermaidFlowchartSvg(source: string): string | null {
  const parsed = parseMermaidFlowchart(source);
  if (!parsed) return null;

  const { direction, nodes, edges } = parsed;
  const isHorizontal = direction === "LR" || direction === "RL";

  // 1. Topological longest-path layering
  const layerMap = new Map<string, number>();
  const inDegree = new Map<string, number>();
  const outMap = new Map<string, string[]>();

  for (const n of nodes) {
    layerMap.set(n.id, 0);
    inDegree.set(n.id, 0);
    outMap.set(n.id, []);
  }
  for (const e of edges) {
    if (e.from === e.to) continue;
    outMap.get(e.from)?.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const n of nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) queue.push(n.id);
  }

  const visited = new Set<string>();
  while (queue.length > 0) {
    const cur = queue.shift()!;
    visited.add(cur);
    const curLayer = layerMap.get(cur) ?? 0;
    for (const nxt of outMap.get(cur) ?? []) {
      layerMap.set(nxt, Math.max(layerMap.get(nxt) ?? 0, curLayer + 1));
      const deg = (inDegree.get(nxt) ?? 1) - 1;
      inDegree.set(nxt, deg);
      if (deg <= 0 && !visited.has(nxt)) {
        queue.push(nxt);
      }
    }
  }

  // Group into layers
  const layers = new Map<number, FlowNode[]>();
  let maxLayer = 0;
  for (const n of nodes) {
    const l = layerMap.get(n.id) ?? 0;
    maxLayer = Math.max(maxLayer, l);
    const arr = layers.get(l) ?? [];
    arr.push(n);
    layers.set(l, arr);
  }

  if (direction === "RL") {
    const flipped = new Map<number, FlowNode[]>();
    for (const [l, arr] of layers) {
      flipped.set(maxLayer - l, arr);
    }
    layers.clear();
    for (const [l, arr] of flipped) layers.set(l, arr);
  }

  // 2. Measure node boxes
  const boxMap = new Map<string, { w: number; h: number; x: number; y: number }>();
  for (const n of nodes) {
    const w = Math.max(110, Math.min(340, Math.ceil(estimateTextWidth(n.label) + 36)));
    const h = 44;
    boxMap.set(n.id, { w, h, x: 0, y: 0 });
  }

  const padX = 24;
  const padY = 22;
  const colGap = 52;
  const rowGap = 22;

  let totalW = 0;
  let totalH = 0;

  if (isHorizontal) {
    const colWidths: number[] = [];
    for (let l = 0; l <= maxLayer; l++) {
      const arr = layers.get(l) ?? [];
      colWidths[l] = Math.max(110, ...arr.map((n) => boxMap.get(n.id)!.w));
    }

    let curX = padX;
    for (let l = 0; l <= maxLayer; l++) {
      const arr = layers.get(l) ?? [];
      let curY = padY;
      for (const n of arr) {
        const box = boxMap.get(n.id)!;
        box.x = curX;
        box.y = curY;
        curY += box.h + rowGap;
      }
      totalH = Math.max(totalH, curY - rowGap + padY);
      curX += colWidths[l] + colGap;
    }
    totalW = curX - colGap + padX;
  } else {
    const rowHeights: number[] = [];
    for (let l = 0; l <= maxLayer; l++) {
      const arr = layers.get(l) ?? [];
      rowHeights[l] = Math.max(44, ...arr.map((n) => boxMap.get(n.id)!.h));
    }

    let curY = padY;
    for (let l = 0; l <= maxLayer; l++) {
      const arr = layers.get(l) ?? [];
      let curX = padX;
      for (const n of arr) {
        const box = boxMap.get(n.id)!;
        box.x = curX;
        box.y = curY;
        curX += box.w + colGap;
      }
      totalW = Math.max(totalW, curX - colGap + padX);
      curY += rowHeights[l] + rowGap;
    }
    totalH = curY - rowGap + padY;
  }

  const markerId = `arrow-${Math.random().toString(36).slice(2, 8)}`;

  const edgeSvgs = edges
    .map((e) => {
      const a = boxMap.get(e.from);
      const b = boxMap.get(e.to);
      if (!a || !b) return "";

      let d = "";
      let lx = 0;
      let ly = 0;

      if (isHorizontal) {
        const forward = a.x <= b.x;
        const x1 = forward ? a.x + a.w : a.x;
        const y1 = a.y + a.h / 2;
        const x2 = forward ? b.x : b.x + b.w;
        const y2 = b.y + b.h / 2;
        const mx = (x1 + x2) / 2;
        d = `M ${x1} ${y1} L ${mx} ${y1} L ${mx} ${y2} L ${x2} ${y2}`;
        lx = mx;
        ly = (y1 + y2) / 2 - 6;
      } else {
        const x1 = a.x + a.w / 2;
        const y1 = a.y + a.h;
        const x2 = b.x + b.w / 2;
        const y2 = b.y;
        const my = (y1 + y2) / 2;
        d = `M ${x1} ${y1} L ${x1} ${my} L ${x2} ${my} L ${x2} ${y2}`;
        lx = (x1 + x2) / 2;
        ly = my - 6;
      }

      const dash = e.dashed ? ` stroke-dasharray="4 4"` : "";
      const labelEl = e.label
        ? `<text x="${lx}" y="${ly}" text-anchor="middle" class="mermaid-edge-label">${escapeXml(e.label)}</text>`
        : "";
      return `<path d="${d}" fill="none" class="mermaid-edge"${dash} marker-end="url(#${markerId})" />${labelEl}`;
    })
    .join("");

  const nodeSvgs = nodes
    .map((n) => {
      const box = boxMap.get(n.id)!;
      const rx = n.shape === "round" ? 22 : 8;
      return `
        <g class="mermaid-node">
          <rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="${rx}" class="mermaid-node-rect" />
          <text x="${box.x + box.w / 2}" y="${box.y + box.h / 2 + 4.5}" text-anchor="middle" class="mermaid-node-text">${escapeXml(n.label)}</text>
        </g>
      `;
    })
    .join("");

  return `
    <div class="mermaid-diagram">
      <svg viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <marker id="${markerId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1.5 L 10 5 L 0 8.5 z" class="mermaid-arrow" />
          </marker>
        </defs>
        ${edgeSvgs}
        ${nodeSvgs}
      </svg>
    </div>
  `;
}

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderStyledCodeCard(langRaw: string, code: string): string {
  const langLabel = langRaw.trim() || "text";
  const cleanCode = code.replace(/\n$/, "");

  if (langLabel.toLowerCase() === "diff") {
    const diffLines = cleanCode
      .split("\n")
      .map((line) => {
        const cls =
          line.startsWith("+") && !line.startsWith("+++")
            ? "diff-line add"
            : line.startsWith("-") && !line.startsWith("---")
              ? "diff-line del"
              : line.startsWith("@@")
                ? "diff-line hunk"
                : "diff-line";
        return `<div class="${cls}">${escapeXml(line || " ")}</div>`;
      })
      .join("");
    return `
      <div class="md-code-card">
        <div class="md-code-header">
          <span>diff · 差异对比</span>
          <button type="button" class="md-code-copy" data-copy-code="${escapeAttr(cleanCode)}">复制</button>
        </div>
        <div class="md-diff-body">${diffLines}</div>
      </div>
    `;
  }

  const mapped = detectLanguage(`file.${langLabel}`) as HighlightLang;
  const effectiveLang: HighlightLang = mapped !== "text" ? mapped : (langLabel.toLowerCase() as HighlightLang);
  const lines = cleanCode.split("\n");
  const highlighted = lines
    .slice(0, 1500)
    .map((l) => highlightLine(l, effectiveLang))
    .join("\n");

  return `
    <div class="md-code-card">
      <div class="md-code-header">
        <span>${escapeXml(langLabel)}</span>
        <button type="button" class="md-code-copy" data-copy-code="${escapeAttr(cleanCode)}">复制</button>
      </div>
      <pre><code>${highlighted}</code></pre>
    </div>
  `;
}

function transformCallouts(html: string): string {
  return html.replace(
    /<blockquote>\s*<p>(?:\[!(NOTE|TIP|WARNING|IMPORTANT)\]|(NOTE|TIP|WARNING|IMPORTANT)\s*[:：]?)\s*([\s\S]*?)<\/p>([\s\S]*?)<\/blockquote>/gi,
    (_m, tag1: string, tag2: string, firstBody: string, rest: string) => {
      const kind = (tag1 || tag2 || "NOTE").toUpperCase();
      const cls =
        kind === "TIP"
          ? "callout-tip"
          : kind === "WARNING"
            ? "callout-warning"
            : "callout-note";
      return `
        <div class="md-callout ${cls}">
          <span class="md-callout-title">${kind}</span>
          <div class="md-callout-body"><p>${firstBody}</p>${rest}</div>
        </div>
      `;
    }
  );
}

export function renderMarkdownWithMermaid(markdown: string): string {
  const placeholders: string[] = [];

  // 1. Extract ```mermaid blocks
  let processed = markdown.replace(/```mermaid\s*\n([\s\S]*?)```/gi, (_full, code: string) => {
    const svg = renderMermaidFlowchartSvg(code);
    if (!svg) return _full;
    const token = `@@RICH_BLOCK_${placeholders.length}@@`;
    placeholders.push(svg);
    return `\n\n${token}\n\n`;
  });

  // 2. Extract fenced code blocks for Stitch-styled code cards with copy & syntax highlighting
  processed = processed.replace(/```([A-Za-z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g, (_full, lang: string, code: string) => {
    const card = renderStyledCodeCard(lang, code);
    const token = `@@RICH_BLOCK_${placeholders.length}@@`;
    placeholders.push(card);
    return `\n\n${token}\n\n`;
  });

  // 3. Support ==highlight== syntax outside inline code
  processed = processed.replace(/==([^=\n]+)==/g, "<mark>$1</mark>");

  let html = marked.parse(processed) as string;
  html = transformCallouts(html);

  placeholders.forEach((fragment, idx) => {
    const token = `@@RICH_BLOCK_${idx}@@`;
    html = html.replace(new RegExp(`<p>${token}</p>|${token}`, "g"), fragment);
  });
  return html;
}
