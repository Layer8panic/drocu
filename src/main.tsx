import { render } from 'preact';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-700.css';
import './ui/style.css';
import { App } from './ui/app.tsx';
import * as S from './nav/state.ts';

render(<App />, document.getElementById('app')!);

// Una versione nuova si installa in silenzio e parte al prossimo avvio: mai ricaricare mentre si guida
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  void navigator.serviceWorker.register('./sw.js').then((r) => setInterval(() => void r.update().catch(() => {}), 36e5));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (had && S.mode.peek() === 'home' && !S.free.peek()) location.reload();
  });
}
