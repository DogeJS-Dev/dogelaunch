/** A small candlestick chart on a canvas: candles, volume bars, last price line and a crosshair. No pan or zoom. */
import type { Candle } from '../candles';
import { formatAmount } from '../money';

const T = {
  grid: '#1E2750',
  axis: '#7D89B8',
  up: '#3EF0B0',
  dn: '#FF7A8A',
  last: '#FFD93B',
  cross: 'rgba(232,236,255,.45)',
  tipBg: 'rgba(10,14,28,.92)',
  tx: '#E8ECFF',
};
const MONO = '500 11px "JetBrains Mono", ui-monospace, Menlo, monospace';

export function priceText(wei: bigint): string {
  return formatAmount(wei, { sig: 4, frac: 4 });
}

export interface Overlay {
  /** Letter badges on single candles; `i` is an index into the candles given to set(). */
  marks: { i: number; kind: 'H' | 'L' | 'M' | 'V' }[];
  /** A line through the chart (the 20-candle average), one value per candle. */
  line: (number | null)[] | null;
  /** Dotted lines across the chart at a price, drawn only when the price is in view. */
  levels: { price: number; label: string }[];
}

const MARK: Record<string, { bg: string; fg: string; text: string }> = {
  H: { bg: '#3EF0B0', fg: '#04261A', text: 'H' },
  L: { bg: '#FF8FB8', fg: '#3A0A1C', text: 'L' },
  M: { bg: '#FFD93B', fg: '#231A00', text: '↕' },
  V: { bg: '#C9D0F2', fg: '#10152C', text: '▮' },
};

export class CandleChart {
  private overlay: Overlay | null = null;
  private style: 'candles' | 'line' = 'candles';

  /** 'candles', or 'line': a filled line of the closing prices with light volume bars, like the Coins page. */
  setStyle(s: 'candles' | 'line'): void {
    this.style = s;
    this.draw();
  }
  private ctx: CanvasRenderingContext2D;
  private candles: Candle[] = [];
  private interval = 3600;
  private hover: { x: number; y: number } | null = null;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private empty = '';

  constructor(
    public canvas: HTMLCanvasElement,
    private tip: HTMLElement,
  ) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      this.hover = { x: e.clientX - r.left, y: e.clientY - r.top };
      this.draw();
    });
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.draw();
    });
    this.resize();
  }

  set(candles: Candle[], interval: number, emptyText = '', overlay: Overlay | null = null): void {
    this.overlay = overlay;
    this.candles = candles;
    this.interval = interval;
    this.empty = emptyText;
    this.draw();
  }

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(10, r.width);
    this.h = Math.max(10, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.draw();
  }

  private draw(): void {
    const { ctx, w, h } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    let axisW = 78;
    let plotW = w - axisW;
    const volH = Math.round(h * 0.18);
    const top = 10;
    const bottom = h - 20; // time labels below
    const priceBottom = bottom - volH - 6;
    ctx.font = MONO;
    if (this.candles.length === 0) {
      ctx.fillStyle = T.axis;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 15px "Comic Sans MS","Comic Neue","Chalkboard SE",cursive';
      ctx.fillText(this.empty, w / 2, h / 2);
      this.tip.hidden = true;
      return;
    }
    const step = 9; // px per candle
    let n = Math.max(1, Math.min(this.candles.length, Math.floor((plotW - 8) / step)));
    let cs = this.candles.slice(-n);
    const toN = (v: bigint) => Number(v) / 1e18;
    let lo = Infinity;
    let hi = -Infinity;
    let vmax = 0;
    for (const c of cs) {
      lo = Math.min(lo, toN(c.l));
      hi = Math.max(hi, toN(c.h));
      vmax = Math.max(vmax, toN(c.v));
    }
    if (hi === lo) {
      hi *= 1.02;
      lo *= 0.98;
    }
    const pad = (hi - lo) * 0.08;
    hi += pad;
    lo = Math.max(0, lo - pad);
    // the price axis is as wide as its longest label
    ctx.font = MONO;
    axisW = Math.ceil(Math.max(ctx.measureText(fmtNum(hi, (hi - lo) / 4)).width, ctx.measureText(fmtNum(lo, (hi - lo) / 4)).width)) + 18;
    plotW = w - axisW;
    if (n * step > plotW - 8) {
      n = Math.max(1, Math.floor((plotW - 8) / step));
      cs = cs.slice(-n);
    }
    const y = (p: number) => top + ((hi - p) / (hi - lo)) * (priceBottom - top);
    const x0 = plotW - n * step;
    const xOf = (i: number) => x0 + i * step + step / 2;

    // grid and price labels
    ctx.strokeStyle = T.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = T.axis;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= 4; k++) {
      const p = lo + ((hi - lo) * k) / 4;
      const yy = Math.round(y(p)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.lineTo(plotW, yy);
      ctx.stroke();
      ctx.fillText(fmtNum(p, (hi - lo) / 4), plotW + 6, yy);
    }
    // time labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const every = Math.max(1, Math.ceil(70 / step));
    for (let i = cs.length - 1; i >= 0; i -= every) ctx.fillText(timeLabel(cs[i]!.t, this.interval), Math.min(plotW - 20, Math.max(20, xOf(i))), h - 5);

    // volume
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i]!;
      if (c.v === 0n || vmax === 0) continue;
      const vh = Math.max(1, (toN(c.v) / vmax) * volH);
      ctx.fillStyle = this.style === 'line' ? 'rgba(201,208,242,.30)' : c.c >= c.o ? 'rgba(62,240,176,.28)' : 'rgba(255,122,138,.28)';
      ctx.fillRect(xOf(i) - 3, bottom - vh, 6, vh);
    }
    if (this.style === 'line') {
      // a filled line through the closes: green when the view ends higher than it began, red when lower
      const first = cs[0]!;
      const end = cs[cs.length - 1]!;
      const col = end.c >= first.o ? T.up : T.dn;
      ctx.beginPath();
      ctx.moveTo(xOf(0) - step / 2, y(toN(first.o)));
      for (let i = 0; i < cs.length; i++) ctx.lineTo(xOf(i), y(toN(cs[i]!.c)));
      ctx.lineTo(plotW, y(toN(end.c)));
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.lineTo(plotW, priceBottom);
      ctx.lineTo(xOf(0) - step / 2, priceBottom);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, top, 0, priceBottom);
      g.addColorStop(0, end.c >= first.o ? 'rgba(62,240,176,.30)' : 'rgba(255,122,138,.30)');
      g.addColorStop(1, 'rgba(18,25,53,0)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineWidth = 1;
    }
    // candles
    for (let i = 0; this.style === 'candles' && i < cs.length; i++) {
      const c = cs[i]!;
      const up = c.c >= c.o;
      const col = up ? T.up : T.dn;
      const xx = Math.round(xOf(i)) + 0.5;
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(xx, y(toN(c.h)));
      ctx.lineTo(xx, y(toN(c.l)));
      ctx.stroke();
      const yo = y(toN(c.o));
      const yc = y(toN(c.c));
      const bh = Math.max(1.5, Math.abs(yc - yo));
      roundRect(ctx, xx - 3.5, Math.min(yo, yc), 7, bh, 1.5);
      ctx.fill();
    }
    // the reading marks: average line, price levels and letter badges
    const ov = this.overlay;
    if (ov) {
      const off = this.candles.length - cs.length;
      if (ov.line) {
        ctx.strokeStyle = '#B58CFF';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let pen = false;
        for (let i = 0; i < cs.length; i++) {
          const v = ov.line[i + off];
          if (v === null || v === undefined) {
            pen = false;
            continue;
          }
          const yy = Math.max(top, Math.min(priceBottom, y(v)));
          if (pen) ctx.lineTo(xOf(i), yy);
          else ctx.moveTo(xOf(i), yy);
          pen = true;
        }
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      for (const lv of ov.levels) {
        if (lv.price <= lo || lv.price >= hi) continue;
        const yy = Math.round(y(lv.price)) + 0.5;
        ctx.strokeStyle = 'rgba(125,137,184,.8)';
        ctx.setLineDash([2, 5]);
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(plotW, yy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = MONO;
        ctx.fillStyle = T.axis;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(lv.label, 4, yy - 2);
      }
      const used: Record<number, number> = {};
      for (const m of ov.marks) {
        const i = m.i - off;
        if (i < 0 || i >= cs.length) continue;
        const c = cs[i]!;
        const st = MARK[m.kind]!;
        const below = m.kind === 'L';
        const stack = used[i * 2 + (below ? 1 : 0)] ?? 0;
        used[i * 2 + (below ? 1 : 0)] = stack + 1;
        let cy = m.kind === 'V' ? bottom - volH - 2 : below ? y(toN(c.l)) + 13 + stack * 18 : y(toN(c.h)) - 13 - stack * 18;
        cy = Math.max(top + 9, Math.min(bottom - 9, cy));
        const cx = Math.max(9, Math.min(plotW - 9, xOf(i)));
        ctx.fillStyle = st.bg;
        ctx.beginPath();
        ctx.arc(cx, cy, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = st.fg;
        ctx.font = '700 10px "JetBrains Mono", ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(st.text, cx, cy + 0.5);
      }
      ctx.font = MONO;
    }
    // last price line
    const last = cs[cs.length - 1]!;
    const ly = Math.round(y(toN(last.c))) + 0.5;
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = T.last;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.moveTo(0, ly);
    ctx.lineTo(plotW, ly);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    tag(ctx, plotW + 2, ly, fmtNum(toN(last.c), (hi - lo) / 4), T.last, '#231A00', axisW - 4);

    // crosshair
    const hv = this.hover;
    if (hv && hv.x < plotW && hv.y > top && hv.y < bottom) {
      const i = Math.max(0, Math.min(cs.length - 1, Math.floor((hv.x - x0) / step)));
      const c = cs[i]!;
      const xx = Math.round(xOf(i)) + 0.5;
      ctx.strokeStyle = T.cross;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(xx, top);
      ctx.lineTo(xx, bottom);
      ctx.moveTo(0, Math.round(hv.y) + 0.5);
      ctx.lineTo(plotW, Math.round(hv.y) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      if (hv.y <= priceBottom) {
        const p = hi - ((hv.y - top) / (priceBottom - top)) * (hi - lo);
        tag(ctx, plotW + 2, hv.y, fmtNum(p, (hi - lo) / 4), '#26305F', T.tx, axisW - 4);
      }
      this.tip.hidden = false;
      this.tip.textContent = `${new Date(c.t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}  O ${priceText(c.o)}  H ${priceText(c.h)}  L ${priceText(c.l)}  C ${priceText(c.c)}  Vol ${formatAmount(c.v, { sig: 3 })} Ð`;
    } else this.tip.hidden = true;
  }
}

/** Enough decimals to tell grid lines `step` apart (and at least 3 significant digits of the price). */
function fmtNum(p: number, step: number): string {
  if (p === 0) return '0';
  const bySig = p >= 1 ? 2 : -Math.floor(Math.log10(p)) + 2;
  const byStep = step > 0 ? -Math.floor(Math.log10(step)) + 1 : 0;
  const d = Math.min(14, Math.max(0, bySig, byStep));
  const t = p.toFixed(d);
  return t.length > 12 && p >= 1 ? p.toPrecision(6) : t;
}

function timeLabel(t: number, interval: number): string {
  const d = new Date(t * 1000);
  if (interval >= 86400) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function tag(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, bg: string, fg: string, maxW: number): void {
  ctx.font = MONO;
  const w = Math.min(maxW, ctx.measureText(text).width + 10);
  ctx.fillStyle = bg;
  roundRect(ctx, x, y - 9, w, 18, 4);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 5, y + 0.5);
}
