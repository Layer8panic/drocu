import React from 'react';
import ReactDOM from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import './index.css';
import App from './App';
import { registerSW } from 'virtual:pwa-register';

// nuova versione pubblicata: si aggiorna da sola senza restare sulla vecchia cache
registerSW({ immediate: true });

// Se qualcosa si rompe mostra l'errore invece di una pagina vuota
function showFatal(msg: string) {
  let el = document.getElementById('fatal');
  if (!el) {
    el = document.createElement('pre');
    el.id = 'fatal';
    el.style.cssText = 'position:fixed;inset:0;z-index:9999;margin:0;padding:16px;background:#111;color:#fca5a5;font:13px/1.4 monospace;white-space:pre-wrap;overflow:auto';
    document.body.appendChild(el);
  }
  el.textContent = `Drocu: errore\n\n${msg}\n\nRicarica la pagina. Se resta, manda uno screenshot.`;
}
window.addEventListener('error', (e) => showFatal(`${e.message}\n${e.error?.stack ?? ''}`));
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason as { message?: string; stack?: string } | undefined;
  console.error(r);
  if (r?.message && /maplibre|render|undefined|null/i.test(r.message)) showFatal(`${r.message}\n${r.stack ?? ''}`);
});

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  componentDidCatch(err: Error) {
    showFatal(`${err.message}\n${err.stack ?? ''}`);
  }
  render() {
    return this.state.err ? null : this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
