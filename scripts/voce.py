"""Incide i pezzi della voce con Kokoro-82M (Apache-2.0) e li chiude in archivi.
  python3 scripts/voce.py base  <modello> pezzi.txt public/voce            pezzi fissi
  python3 scripts/voce.py nomi  <modello> nomi.txt  public/voce  <minuti>  nomi di strade e città, un po' per volta
"""
import json, os, re, struct, subprocess, sys, tempfile, time
import numpy as np, onnxruntime as ort

# un numero è una voce di Kokoro, una coppia è l'impasto a metà di due voci
ALL = {'sara': 35, 'nicola': 36, 'luce': (35, 30), 'vera': (35, 28), 'otto': (36, 17), 'leo': (36, 26)}
VOICES = {k: v for k, v in ALL.items() if k in os.environ.get('VOCI', ' '.join(ALL)).split()}
TIE = {'a^ɪ': 'I', 'a^ʊ': 'W', 'd^z': 'ʣ', 'd^ʒ': 'ʤ', 'e^ɪ': 'A', 'o^ʊ': 'O', 'ə^ʊ': 'Q', 's^s': 'ss', 't^s': 'ʦ', 't^ʃ': 'ʧ', 'ɔ^ɪ': 'Y'}
# parole che espeak accenta male
FIX = {'immettiti': 'immˈettiti', 'pattuglia': 'patˈuʎʎa'}
mode, model, listing, out = sys.argv[1:5]
minutes = float(sys.argv[5]) if len(sys.argv) > 5 else 1e9

tok = {}
for l in open(f'{model}/tokens.txt', encoding='utf8'):
    k, i = l.rstrip('\n').rsplit(' ', 1)
    tok[k or ' '] = int(i)
style = np.fromfile(f'{model}/voices.bin', np.float32).reshape(-1, 510, 1, 256)
STYLE = {k: style[v] if isinstance(v, int) else (style[v[0]] + style[v[1]]) / 2 for k, v in VOICES.items()}
o = ort.SessionOptions()
o.intra_op_num_threads = os.cpu_count()
net = ort.InferenceSession(f'{model}/model.onnx', o, providers=['CPUExecutionProvider'])


def phonemes(lines):
    def text(t):
        t = re.sub(r'[(),.:;!?"]', ' ', t).replace('’', "'")
        # "tra cento metri" suona come "trecento metri": da 100 a 190 si dice "a cento metri"
        t = re.sub(r'^tra (1\d\d metri)$', r'a \1', t)
        # "scendi a ottanta" si impasta: una pausa minima prima delle decine che iniziano per vocale
        return t
    lines = [text(t) for t in lines]
    cmd = os.environ.get('ESPEAK', 'espeak-ng -v it -q --ipa --tie=^ -b1').split()
    r = [subprocess.run([*cmd, t], capture_output=True, text=True).stdout for t in lines]
    plain = {'immettiti': 'immettˈitɪ', 'pattuglia': 'pattˈuʎa'}
    res = []
    for p in r:
        p = ' '.join(p.split())
        for a, b in TIE.items():
            p = p.replace(a, b)
        p = p.replace('^', '')
        # le doppie si sentono meglio scritte due volte
        p = re.sub(r'([^\Wː])ː', lambda m: m[0] if m[1] in 'aeiouɛɔ' else m[1] * 2, p).replace('ˈett', 'ˈɛtt')
        p = re.sub(r'(?<=[aei]) (?=ˈ?[uo]\S*(tt|nd)\S*)', ', ', p) if re.match(r'(ʃˈɛnd|mˈɛdj|mˈassim)', p) else p
        for w, f in FIX.items():
            if w in lines[len(res)]:
                p = p.replace(plain[w], f)
        res.append(p + '.')
    return res


def speak(p, voice):
    ids = [tok[c] for c in p if c in tok][:508]
    y = net.run(None, {'tokens': np.array([[0, *ids, 0]]), 'style': STYLE[voice][len(ids)], 'speed': np.array([1.08], np.float32)})[0].ravel()
    loud = np.flatnonzero(np.abs(y) > 0.012 * np.abs(y).max() + 1e-4)
    y = y[max(0, loud[0] - 360):loud[-1] + 1200]
    y[-900:] *= np.linspace(1, 0, 900)
    return y * (0.1 / max(1e-4, np.sqrt(np.mean(y[np.abs(y) > 0.02 * np.abs(y).max()] ** 2))))


def mp3(y):
    y = np.tanh(y * 1.05).astype(np.float32)
    return subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', '24000', '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '48k', '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', '-'], input=y.tobytes(), capture_output=True, check=True).stdout


def fnv(k):
    h = 0x811C9DC5
    for b in k.encode():
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return f'{h % 1024:03x}'


def load(path):
    if not os.path.exists(path):
        return {}
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[:4])[0]
    return {k: b[4 + n + a:4 + n + a + l] for k, (a, l) in json.loads(b[4:4 + n]).items()}


def store(path, d):
    idx, at = {}, 0
    for k, v in d.items():
        idx[k] = [at, len(v)]
        at += len(v)
    j = json.dumps(idx, ensure_ascii=False, separators=(',', ':')).encode()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'wb') as f:
        f.write(struct.pack('<I', len(j)) + j + b''.join(d.values()))
    os.replace(path + '.tmp', path)


keys = [l.rstrip('\n') for l in open(listing, encoding='utf8') if l.strip()]
stop = time.time() + minutes * 60
made = 0
packs = {}
path = (lambda v, k: f'{out}/{v}/base.bin') if mode == 'base' else (lambda v, k: f'{out}/{v}/n/{fnv(k)}.bin')
for i in range(0, len(keys), 40):
    if time.time() > stop:
        break
    chunk = keys[i:i + 40]
    todo = []
    for v in VOICES:
        for k in chunk:
            p = path(v, k)
            if p not in packs:
                packs[p] = [load(p), False]
            if k not in packs[p][0]:
                todo.append((v, k, p))
    if not todo:
        continue
    ph = dict(zip(names := list(dict.fromkeys(k for _, k, _ in todo)), phonemes(names)))
    for v, k, p in todo:
        packs[p][0][k] = mp3(speak(ph[k], v))
        packs[p][1] = True
        made += 1
    if (i // 40) % 10 == 0:
        print(f'{i + len(chunk)}/{len(keys)}, incisi {made}', flush=True)
        for p, (d, new) in packs.items():
            if new:
                store(p, d)
                packs[p][1] = False
for p, (d, new) in packs.items():
    if mode == 'base':
        d = {k: x for k, x in d.items() if k in set(keys)}
    if new:
        store(p, d)
print('pezzi nuovi:', made, 'di', len(keys) * len(VOICES))
