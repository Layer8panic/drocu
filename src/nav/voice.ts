/** Voce e suoni. Su iPhone si sbloccano solo dopo un tocco. */
import * as speaker from './speaker.ts';

let ctx: AudioContext | null = null;
let spoke = false;

/** Va chiamata dentro un tocco completo (click): Safari ignora l'inizio del tocco. */
export function unlock() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state !== 'running') void ctx.resume();
    if (spoke) return;
    spoke = true;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  } catch {
    /* niente audio */
  }
}

const TONES = { over: [[880, 0.12], [1320, 0.12]], alert: [[660, 0.1], [990, 0.14]], tutor: [[520, 0.1], [520, 0.1], [780, 0.14]], turn: [[740, 0.08]] } as const;
export type Tone = keyof typeof TONES;

export function beep(kind: Tone) {
  if (!ctx) return;
  if (ctx.state !== 'running') void ctx.resume();
  let t = ctx.currentTime + 0.01;
  for (const [f, d] of TONES[kind]) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = kind === 'over' ? 'square' : 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(kind === 'over' ? 0.16 : 0.3, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + d + 0.02);
    t += d + 0.04;
  }
}

const has = typeof speechSynthesis !== 'undefined';
const quality = (v: SpeechSynthesisVoice) => (/premium/i.test(v.name + v.voiceURI) ? 0 : /enhanced|migliorat|natural/i.test(v.name + v.voiceURI) ? 1 : 2);
/** Voci italiane, le migliori davanti. */
export function voices(): SpeechSynthesisVoice[] {
  if (!has) return [];
  const it = speechSynthesis.getVoices().filter((v) => /^it/i.test(v.lang));
  return it.filter((v, i) => it.findIndex((x) => x.name === v.name) === i).sort((a, b) => quality(a) - quality(b) || a.name.localeCompare(b.name));
}

interface Item { text: string; p: number; at: number }
let queue: Item[] = [];
let now: Item | null = null;
/** `uri`: vuoto = la migliore che c'è, 'riccardo' = quella neurale, altrimenti una voce del telefono */
export const voice = { uri: '', rate: 1, deep: 0.6, muted: false };
const neural = () => !!ctx && speaker.state.peek() === 'ready' && (voice.uri === '' || voice.uri === 'riccardo');

/** I messaggi vecchi scadono: una svolta detta in ritardo è peggio di una non detta. */
const LIFE = 7000;

let cut: (() => void) | null = null;

export function say(text: string, p = 5) {
  if ((!has && !neural()) || voice.muted) return;
  queue.push({ text, p, at: Date.now() });
  queue.sort((a, b) => b.p - a.p || a.at - b.at);
  queue = queue.slice(0, 3);
  if (now && p >= 9 && now.p < p - 1) cut?.();
  pump();
}

function pump() {
  if (now) return;
  queue = queue.filter((x) => Date.now() - x.at < LIFE);
  const it = queue.shift();
  if (!it) return;
  now = it;
  const done = () => {
    if (now !== it) return;
    now = cut = null;
    setTimeout(pump, 150);
  };
  if (!neural()) return phone(it, done);
  // più lenta la riproduzione, più bassi tono e timbro; la frase si genera più svelta della stessa misura, così il ritmo resta giusto
  const slow = 1 - voice.deep * 0.38;
  cut = done;
  void speaker.synth(it.text, slow / (voice.rate * 0.88)).then((pcm) => {
    if (now !== it) return;
    if (pcm) play(pcm, slow, done);
    else phone(it, done);
  });
}

function play(pcm: Float32Array, rate: number, done: () => void) {
  const c = ctx!;
  if (c.state !== 'running') void c.resume();
  const b = c.createBuffer(1, pcm.length, speaker.RATE);
  const top = pcm.reduce((m, x) => Math.max(m, Math.abs(x)), 0.05);
  b.getChannelData(0).set(pcm.map((x) => (x / top) * 0.9));
  const s = c.createBufferSource();
  s.buffer = b;
  s.playbackRate.value = rate;
  // corpo nei bassi, chiarezza a 3 kHz per farsi capire sopra il rumore dell'auto
  const eq = ([['highpass', 65, 0], ['lowshelf', 170, 4], ['peaking', 3000, 4]] as const).map(([type, f, g]) => {
    const n = c.createBiquadFilter();
    n.type = type;
    n.frequency.value = f;
    n.gain.value = g;
    return n;
  });
  const k = c.createDynamicsCompressor();
  k.threshold.value = -20;
  k.ratio.value = 4;
  let end: AudioNode = s;
  for (const n of [...eq, k, c.destination]) end = end.connect(n);
  s.onended = done;
  cut = () => {
    s.stop();
    done();
  };
  setTimeout(done, (b.duration / rate) * 1000 + 1500);
  s.start();
}

function phone(it: Item, done: () => void) {
  if (!has) return done();
  const u = new SpeechSynthesisUtterance(it.text);
  u.lang = 'it-IT';
  u.rate = voice.rate;
  const v = voices();
  u.voice = v.find((x) => x.voiceURI === voice.uri) ?? v[0] ?? null;
  u.onend = u.onerror = done;
  cut = () => speechSynthesis.cancel();
  setTimeout(done, 2500 + it.text.length * 110); // Safari ogni tanto si dimentica di dire che ha finito
  speechSynthesis.speak(u);
}

export function hush() {
  queue = [];
  const c = cut;
  now = cut = null;
  c?.();
  if (has) speechSynthesis.cancel();
}
