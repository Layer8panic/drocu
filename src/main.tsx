import { render } from 'preact';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-700.css';
import './ui/style.css';
import { App } from './ui/app.tsx';
import { pressFx } from './ui/press.ts';
import * as S from './nav/state.ts';

render(<App />, document.getElementById('app')!);

pressFx();

// A ogni avvio, e quando rientri nell'app, si cerca la versione nuova: appena è pronta si ricarica, mai mentre guidi o scrivi
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const sw = navigator.serviceWorker, had = !!sw.controller;
  const idle = () => S.mode.peek() === 'home' && !S.free.peek() && !S.pin.peek() && !S.maps.peek() && !document.querySelector('[role=dialog]');
  let timer = 0;
  void sw.register('./sw.js', { updateViaCache: 'none' }).then((r) => {
    const look = () => void r?.update().catch(() => {});
    look();
    setInterval(look, 36e5);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && look());
  });
  sw.addEventListener('controllerchange', () => {
    if (!had || timer) return;
    timer = setInterval(() => {
      if (!idle()) return;
      clearInterval(timer);
      try {
        sessionStorage.setItem('drocu.new', '1');
      } catch { /* navigazione privata */ }
      location.reload();
    }, 700) as unknown as number;
  });
  try {
    if (sessionStorage.getItem('drocu.new')) {
      sessionStorage.removeItem('drocu.new');
      S.notify('Drocu è aggiornata');
    }
  } catch { /* navigazione privata */ }
}
