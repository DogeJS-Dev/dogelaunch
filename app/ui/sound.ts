/**
 * Little sounds made in the browser (no audio files): a coin clink, a whoosh, a pop, a tick and a short fanfare.
 * One clearly visible button in the top bar turns them all off; the choice is remembered.
 */
type Name = 'coin' | 'whoosh' | 'pop' | 'tick' | 'fanfare' | 'charge';

let ctx: AudioContext | null = null;
let muted = false;
try {
  muted = localStorage.getItem('dl-mute') === '1';
} catch {
  /* private mode */
}
const subs = new Set<(m: boolean) => void>();

export const isMuted = (): boolean => muted;
export function setMuted(m: boolean): void {
  muted = m;
  try {
    localStorage.setItem('dl-mute', m ? '1' : '0');
  } catch {
    /* fine */
  }
  for (const f of subs) f(m);
  if (!m) play('tick');
}
export function onMute(fn: (m: boolean) => void): void {
  subs.add(fn);
}

function audio(): AudioContext | null {
  if (muted) return null;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx.state === 'running' || ctx.state === 'suspended' ? ctx : null;
  } catch {
    return null;
  }
}

/** One note: frequency (optionally sliding to another), length, loudness, wave shape, start delay. */
function note(a: AudioContext, f: number, to: number | null, len: number, vol: number, type: OscillatorType, at = 0): void {
  const o = a.createOscillator();
  const g = a.createGain();
  const t = a.currentTime + at;
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + len + 0.03);
}

function noise(a: AudioContext, len: number, vol: number, from: number, to: number): void {
  const n = Math.floor(a.sampleRate * len);
  const buf = a.createBuffer(1, n, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 0.9;
  const t = a.currentTime;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + len);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + len * 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  src.connect(f).connect(g).connect(a.destination);
  src.start(t);
}

export function play(name: Name): void {
  const a = audio();
  if (!a) return;
  try {
    if (name === 'coin') {
      note(a, 1568, null, 0.09, 0.12, 'square');
      note(a, 2093, null, 0.32, 0.12, 'square', 0.07);
    } else if (name === 'whoosh') noise(a, 0.9, 0.22, 300, 4200);
    else if (name === 'pop') note(a, 520, 880, 0.09, 0.1, 'sine');
    else if (name === 'tick') note(a, 1200, null, 0.035, 0.05, 'triangle');
    else if (name === 'charge') note(a, 220, 880, 0.85, 0.06, 'sawtooth');
    else [523, 659, 784, 1047, 1319].forEach((f, i) => note(a, f, null, i === 4 ? 0.5 : 0.14, 0.11, 'square', i * 0.1));
  } catch {
    /* sound is decoration: never let it break anything */
  }
}

/** Wires the mute button in the top bar. */
export function mountMute(btn: HTMLElement): void {
  const label = btn.querySelector('span');
  const draw = () => {
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btn.classList.toggle('is-muted', muted);
    if (label) label.textContent = muted ? 'Sound off' : 'Sound on';
    btn.setAttribute('aria-label', muted ? 'Sound is off. Turn sound on' : 'Sound is on. Mute all sounds');
  };
  btn.addEventListener('click', () => setMuted(!muted));
  onMute(draw);
  draw();
}
