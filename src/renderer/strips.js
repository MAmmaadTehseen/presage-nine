// Draws one finished set: the breathing trace, a tick above for each breath
// the camera saw, and the person's own keys below.

import { detailText, verdictText } from '../core/words.js';
import { overlaps } from '../core/signal-quality.js';

const NS = 'http://www.w3.org/2000/svg';
const W = 900;
const H = 76;

const el = (name, attrs = {}) => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};

export function addHatchPattern() {
  const svg = el('svg', { width: 0, height: 0, 'aria-hidden': 'true', style: 'position:absolute' });
  const p = el('pattern', { id: 'hatch', width: 7, height: 7, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
  p.append(el('line', { x1: 0, y1: 0, x2: 0, y2: 7, stroke: '#b8ab98', 'stroke-width': 1.5, opacity: 0.6 }));
  const defs = el('defs');
  defs.append(p);
  svg.append(defs);
  document.body.append(svg);
}

function drawing(set, samples, spans) {
  const pad = 400;
  const from = set.from + pad;
  const to = Math.max(set.to, set.breathTimes.at(-1) ?? 0) + pad;
  const x = (t) => (((t - from) / (to - from)) * W).toFixed(1);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });

  const part = samples.filter((s) => s.t >= from && s.t <= to);
  if (part.length > 1) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of part) { lo = Math.min(lo, s.v); hi = Math.max(hi, s.v); }
    const every = Math.max(1, Math.floor(part.length / 450));
    const points = part.filter((_, i) => i % every === 0)
      .map((s) => `${x(s.t)},${(54 - ((s.v - lo) / (hi - lo || 1)) * 36).toFixed(1)}`);
    svg.append(el('polyline', { class: 'wave', points: points.join(' ') }));
  }
  for (const s of spans) {
    if (!overlaps([s], from, to)) continue;
    const a = Number(x(Math.max(s.from, from)));
    const b = Number(x(Math.min(s.to, to)));
    svg.append(el('rect', { class: 'hatch', x: a, y: 0, width: Math.max(2, b - a), height: H }));
  }
  for (const t of set.breathTimes) svg.append(el('line', { class: 'tick', x1: x(t), x2: x(t), y1: 2, y2: 11 }));
  for (const k of set.keyTimes) {
    svg.append(el('line', { class: `key ${k.key}`, x1: x(k.t), x2: x(k.t), y1: k.key === 'count' ? 64 : 58, y2: 75 }));
  }
  return svg;
}

export function setRow(set, samples, spans, { startedAt = null, fresh = false } = {}) {
  const li = document.createElement('li');
  li.dataset.verdict = set.verdict;
  if (fresh) li.className = 'fresh';
  const words = document.createElement('div');
  const verdict = document.createElement('span');
  verdict.className = 'verdict';
  verdict.textContent = verdictText(set);
  const detail = document.createElement('span');
  detail.className = 'detail';
  detail.textContent = detailText(set, startedAt);
  words.append(verdict, detail);
  li.append(drawing(set, samples, spans), words);
  return li;
}
