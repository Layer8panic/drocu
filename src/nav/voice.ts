/** Voce e suoni. Su iPhone si sbloccano solo dopo un tocco. */
let ctx: AudioContext | null = null;
let spoke = false;

/** Va chiamata dentro un tocco completo (click): Safari ignora l'inizio del tocco. */
export function unlock() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state !== 'running') void ctx.resume();
    if (!has || spoke) return;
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
/** Le voci "eloquence" sono quelle robotiche che Safari mette in cima all'elenco. */
const robot = (v: SpeechSynthesisVoice) => /eloquence/i.test(v.voiceURI) || /^(eddy|flo|grandma|grandpa|nonn[ao]|reed|rocko|sandy|shelley)\b/i.test(v.name);
const quality = (v: SpeechSynthesisVoice) => (robot(v) ? 3 : /premium/i.test(v.name + v.voiceURI) ? 0 : /enhanced|migliorat|natural/i.test(v.name + v.voiceURI) ? 1 : 2);
/** Voci italiane, le migliori davanti. */
export function voices(): SpeechSynthesisVoice[] {
  if (!has) return [];
  const it = speechSynthesis.getVoices().filter((v) => /^it/i.test(v.lang));
  return it.filter((v, i) => it.findIndex((x) => x.name === v.name) === i).sort((a, b) => quality(a) - quality(b) || +/^alice/i.test(a.name) - +/^alice/i.test(b.name) || a.name.localeCompare(b.name));
}

interface Item { text: string; p: number; at: number }
let queue: Item[] = [];
let now: Item | null = null;
/** la frase in corso va tenuta da parte: Safari altrimenti la butta via a metà e resta muto */
let talking: SpeechSynthesisUtterance | null = null;
let cut: (() => void) | null = null;
export const voice = { uri: '', rate: 1, pitch: 1, muted: false };

/** I messaggi vecchi scadono: una svolta detta in ritardo è peggio di una non detta. */
const LIFE = 7000;

export function say(text: string, p = 5) {
  if (!has || voice.muted) return;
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
  const u = new SpeechSynthesisUtterance(it.text);
  u.lang = 'it-IT';
  u.rate = voice.rate;
  u.pitch = voice.pitch;
  const v = voices();
  // se l'elenco ha solo voci robotiche si lascia scegliere all'iPhone
  u.voice = v.find((x) => x.voiceURI === voice.uri) ?? (v[0] && !robot(v[0]) ? v[0] : null);
  const done = () => {
    if (now !== it) return;
    now = talking = cut = null;
    setTimeout(pump, 150);
  };
  cut = () => {
    speechSynthesis.cancel();
    done(); // Safari non sempre avvisa che ha smesso
  };
  u.onend = u.onerror = done;
  setTimeout(done, 2500 + it.text.length * 110); // Safari ogni tanto si dimentica di dire che ha finito
  talking = u;
  speechSynthesis.resume(); // dopo una telefonata o un cambio di app resta in pausa
  speechSynthesis.speak(talking);
}

export function hush() {
  queue = [];
  now = talking = cut = null;
  if (has) speechSynthesis.cancel();
}
