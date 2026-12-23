/** Catena audio della voce. Con `cabin` il timbro diventa quello di un'intelligenza di bordo: doppio lieve e pulito, parole sempre chiare. */
export function chain(c: BaseAudioContext, src: AudioNode, cabin: boolean): void {
  const filter = (type: BiquadFilterType, f: number, g: number) => {
    const n = c.createBiquadFilter();
    n.type = type;
    n.frequency.value = f;
    n.gain.value = g;
    return n;
  };
  const k = c.createDynamicsCompressor();
  k.threshold.value = -20;
  k.ratio.value = 4;
  // corpo nei bassi, chiarezza a 3 kHz per farsi capire sopra il rumore dell'auto
  const body = src.connect(filter('highpass', 65, 0)).connect(filter('lowshelf', 170, cabin ? 2 : 4)).connect(filter('peaking', 3000, 4));
  body.connect(k);
  if (cabin) {
    for (const [ms, gain, hz] of [[9, 0.42, 0.23], [17, 0.26, 0.31]]) {
      const d = c.createDelay(0.1), g = c.createGain(), lfo = c.createOscillator(), depth = c.createGain();
      d.delayTime.value = ms / 1000;
      g.gain.value = gain;
      lfo.frequency.value = hz;
      depth.gain.value = 0.0012;
      lfo.connect(depth).connect(d.delayTime);
      lfo.start();
      lfo.stop(c.currentTime + 30);
      body.connect(filter('highpass', 350, 0)).connect(d).connect(g).connect(k);
    }
  }
  // margine: la somma dei rami supererebbe il massimo e gracchierebbe
  const out = c.createGain();
  out.gain.value = 0.8;
  k.connect(out).connect(c.destination);
}
