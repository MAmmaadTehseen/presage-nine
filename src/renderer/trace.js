// The moving line. It shows only the last twelve seconds, about three breaths,
// on purpose: with a longer window you could count the humps on the screen
// instead of keeping the count in your head.

const WINDOW_MS = 12000;
const COLOURS = { line: '#f1e8d8', dim: '#8d8171', rule: '#2b241c' };

export class Trace {
  constructor(canvas, now) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.now = now;
    this.points = []; // {t, v, trusted}
    this.ticks = []; // times of detected breaths
    this.lo = null;
    this.hi = null;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.running = false;
    this.lastDraw = 0;
  }

  add(t, v, trusted) {
    this.points.push({ t, v, trusted });
    while (this.points.length && this.points[0].t < t - WINDOW_MS * 1.5) this.points.shift();
  }

  tick(t) {
    this.ticks.push(t);
    if (this.ticks.length > 12) this.ticks.shift();
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = (ms) => {
      if (!this.running) return;
      // Reduced motion: the pen moves across a still page, redrawn four times
      // a second, instead of the whole page sliding sixty times a second.
      if (!this.reduced.matches || ms - this.lastDraw > 250) {
        this.lastDraw = ms;
        this.draw();
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  stop() { this.running = false; }

  draw() {
    const { canvas, ctx, points } = this;
    const scale = devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const t = this.now();
    const sweep = this.reduced.matches;
    const pen = sweep ? ((t % WINDOW_MS) / WINDOW_MS) * w : w * 0.88;
    const x = (at) => (sweep ? ((at % WINDOW_MS) / WINDOW_MS) * w : pen - ((t - at) / WINDOW_MS) * w);

    // One faint rule per second, like the time marks on a drum recording.
    ctx.strokeStyle = COLOURS.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let s = Math.ceil((t - WINDOW_MS) / 1000) * 1000; s <= t; s += 1000) {
      const at = Math.round(sweep ? x(s) : x(s)) + 0.5;
      ctx.moveTo(at, 0);
      ctx.lineTo(at, h);
    }
    ctx.stroke();
    if (points.length < 2) return;

    let lo = Infinity;
    let hi = -Infinity;
    for (const p of points) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); }
    // Ease the scale so one big movement does not make the line jump.
    this.lo = this.lo === null ? lo : this.lo + (lo - this.lo) * 0.08;
    this.hi = this.hi === null ? hi : this.hi + (hi - this.hi) * 0.08;
    const span = this.hi - this.lo || 1;
    const y = (v) => h * 0.84 - ((v - this.lo) / span) * h * 0.6;

    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.2;
    const from = t - WINDOW_MS * (sweep ? 0.96 : 1);
    let prev = null;
    for (const p of points) {
      if (p.t < from) continue;
      const px = x(p.t);
      if (prev && px > prev.px && p.t - prev.t < 1000) {
        ctx.strokeStyle = p.trusted ? COLOURS.line : COLOURS.dim;
        ctx.setLineDash(p.trusted ? [] : [3, 5]);
        ctx.lineDashOffset = -px;
        ctx.beginPath();
        ctx.moveTo(prev.px, prev.py);
        ctx.lineTo(px, y(p.v));
        ctx.stroke();
      }
      prev = { px, py: y(p.v), t: p.t };
    }
    ctx.setLineDash([]);
    if (prev) {
      ctx.fillStyle = COLOURS.line;
      ctx.beginPath();
      ctx.arc(prev.px, prev.py, 4.5, 0, 7);
      ctx.fill();
    }

    ctx.strokeStyle = COLOURS.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const at of this.ticks) {
      if (at < from) continue;
      ctx.moveTo(x(at), 12);
      ctx.lineTo(x(at), 28);
    }
    ctx.stroke();
  }
}
