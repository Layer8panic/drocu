/** Voce neurale: testo → fonemi (espeak-ng) → audio (Piper su onnxruntime). Sta in un worker: la mappa non si ferma mai. */
import load from 'espeak-ng';
import * as ort from 'onnxruntime-web/wasm';

export interface Init { model: ArrayBuffer; ort: ArrayBuffer; espeak: ArrayBuffer; map: Record<string, number[]> }
type Msg = { init: Init } | { id: number; text: string; len: number };

let map: Init['map'] = {}, es: WebAssembly.Module, net: ort.InferenceSession;

async function phonemes(text: string): Promise<string> {
  const marks = [...text.matchAll(/[^,.;:!?]*[^\s,.;:!?][^,.;:!?]*([,.;:!?]?)/g)].map((m) => m[1]);
  const e = await load({
    arguments: ['--phonout', 'f', '-q', '-b=1', '--ipa', '-v', 'it', text], print() {}, printErr() {},
    instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => (void WebAssembly.instantiate(es, imports).then((i) => done(i, es)), {}),
  });
  const lines = e.FS.readFile('f', { encoding: 'utf8' }).split('\n').map((x) => x.trim()).filter(Boolean);
  return lines.map((l, i) => l + (lines.length === marks.length ? marks[i] : ',')).join(' ').replace(/\u0361/g, '').normalize('NFD');
}

async function run(text: string, len: number): Promise<Float32Array> {
  const ids = [1, 0];
  for (const c of await phonemes(text)) if (map[c]) ids.push(map[c][0], 0);
  ids.push(2);
  const out = await net.run({
    input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
    scales: new ort.Tensor('float32', Float32Array.of(0.5, len, 0.6), [3]),
  });
  return Float32Array.from(Object.values(out)[0].data as Float32Array);
}

let line = Promise.resolve();
self.onmessage = ({ data: d }: MessageEvent<Msg>) => {
  line = line.then(async () => {
    try {
      if ('init' in d) {
        map = d.init.map;
        es = await WebAssembly.compile(d.init.espeak);
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.wasmBinary = d.init.ort;
        net = await ort.InferenceSession.create(d.init.model, { executionProviders: ['wasm'] });
        await run('Pronto.', 1); // il primo giro è lento: lo si fa subito
        return self.postMessage({ ready: true });
      }
      const pcm = await run(d.text, d.len);
      self.postMessage({ id: d.id, pcm }, { transfer: [pcm.buffer] });
    } catch (e) {
      self.postMessage({ id: 'id' in d ? d.id : 0, error: String(e) });
    }
  });
};
