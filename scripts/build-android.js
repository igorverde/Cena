// Empacota o Cena para o app Android (Capacitor) em dist-android/.
// O backend do computador roda dentro do app, com substitutos para os módulos do Node.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-android');
const shim = (f) => path.join(root, 'src/mobile/shims', f);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// módulos que só existem no computador
const replace = {
  name: 'cena-android',
  setup(b) {
    const map = {
      'node:fs/promises': shim('fs-promises.js'), 'node:fs': shim('fs.js'), 'node:os': shim('os.js'),
      'node:child_process': shim('child_process.js'), 'node:module': shim('module.js'), 'node:crypto': shim('crypto.js'),
      'node:path': require.resolve('path-browserify'),
      pdfkit: path.join(path.dirname(require.resolve('pdfkit')), 'pdfkit.standalone.js'),
      url: shim('url.js'),
    };
    b.onResolve({ filter: /^(node:|pdfkit$|url$)/ }, (a) => (map[a.path] ? { path: map[a.path] } : { errors: [{ text: `módulo do Node sem substituto: ${a.path}` }] }));
    // o Claude fica no computador
    b.onResolve({ filter: /\/claude\.js$/ }, (a) => (a.importer.includes(`${path.sep}server${path.sep}`) ? { path: path.join(root, 'src/mobile/claude-stub.js') } : undefined));
  },
};

await build({
  entryPoints: [path.join(root, 'src/mobile/main.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome110',
  minify: process.env.NODE_ENV !== 'development',
  sourcemap: true,
  outfile: path.join(out, 'app.js'),
  plugins: [replace],
  inject: [shim('inject.js')],
  define: { 'globalThis.__CENA_VERSION__': JSON.stringify(pkg.version), 'import.meta.url': '"file:///app/src/server/x.js"' },
  logLevel: 'warning',
});

// página: a nuvem (WebDAV) precisa sair para a internet
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8')
  .replace("connect-src 'self'", "connect-src 'self' https: http:");
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.copyFileSync(path.join(root, 'src/renderer/styles.css'), path.join(out, 'styles.css'));

// fontes da tela e do PDF, e dicionários
const fontDir = path.join(path.dirname(require.resolve('@fontsource/courier-prime/package.json')), 'files');
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
fs.mkdirSync(path.join(out, 'assets/fontsource/files'), { recursive: true });
for (const [src, dest] of [['400-normal', '400'], ['700-normal', '700'], ['400-italic', '400-italic'], ['700-italic', '700-italic']]) {
  fs.copyFileSync(path.join(fontDir, `courier-prime-latin-${src}.woff2`), path.join(out, 'fonts', `courier-prime-${dest}.woff2`));
  fs.copyFileSync(path.join(fontDir, `courier-prime-latin-${src}.woff`), path.join(out, 'assets/fontsource/files', `courier-prime-latin-${src}.woff`));
}
for (const d of ['dictionary-pt', 'dictionary-en']) {
  const dir = path.dirname(require.resolve(d));
  fs.mkdirSync(path.join(out, 'assets/dict', d), { recursive: true });
  for (const f of ['index.aff', 'index.dic']) fs.copyFileSync(path.join(dir, f), path.join(out, 'assets/dict', d, f));
}
console.log('app Android pronto em dist-android/');
