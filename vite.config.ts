import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';

/** Elenca i file del sito dentro il service worker: l'app si apre anche senza rete. */
function offline(): Plugin {
  return {
    name: 'offline', apply: 'build',
    closeBundle() {
      const files = (readdirSync('dist', { recursive: true, withFileTypes: true }))
        .filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`.replace(/^dist\//, '').replaceAll('\\', '/'))
        .filter((f) => !/^(data\/|sw\.js|404\.html)|\.woff$|\.map$|\.wasm$/.test(f)).sort();
      const h = createHash('sha1');
      for (const f of files) h.update(f).update(readFileSync(`dist/${f}`));
      writeFileSync('dist/sw.js', readFileSync('src/sw.js', 'utf8').replace('__VERSION__', h.digest('hex').slice(0, 10)).replace('[/*FILES*/]', JSON.stringify(files)));
    },
  };
}

export default defineConfig({ base: './', plugins: [offline()], worker: { format: 'es' }, build: { target: 'es2022', chunkSizeWarningLimit: 1400 } });
