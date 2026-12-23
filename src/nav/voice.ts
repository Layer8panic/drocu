/** Voce e suoni. Su iPhone si sbloccano solo dopo un tocco. */
let ctx: AudioContext | null = null;
let ready = false;

export function unlock() {
  if (ready) return;
  ready = true;
  try {
    // la musica si abbassa invece di fermarsi (Safari 16.4 e successivi)
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = 'transient';
    ctx = new AudioContext();
    void ctx.resume();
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
export const voice = { uri: '', rate: 1, muted: false };

/** I messaggi vecchi scadono: una svolta detta in ritardo è peggio di una non detta. */
const LIFE = 7000;

export function say(text: string, p = 5) {
  if (!has || voice.muted) return;
  queue.push({ text, p, at: Date.now() });
  queue.sort((a, b) => b.p - a.p || a.at - b.at);
  queue = queue.slice(0, 3);
  if (now && p >= 9 && now.p < p - 1) speechSynthesis.cancel();
  pump();
}

function pump() {
  if (now) return;
  queue = queue.filter((x) => Date.now() - x.at < LIFE);
  const it = queue.shift();
  if (!it) return;
  now = it;
  const u = new SpeechSynthesisUtterance(it.text);
  u.lang = 'it-IT';
  u.rate = voice.rate;
  const v = voices();
  u.voice = v.find((x) => x.voiceURI === voice.uri) ?? v[0] ?? null;
  const done = () => {
    if (now !== it) return;
    now = null;
    setTimeout(pump, 150);
  };
  u.onend = u.onerror = done;
  setTimeout(done, 2500 + it.text.length * 110); // Safari ogni tanto si dimentica di dire che ha finito
  speechSynthesis.speak(u);
}

export function hush() {
  queue = [];
  now = null;
  if (has) speechSynthesis.cancel();
}
