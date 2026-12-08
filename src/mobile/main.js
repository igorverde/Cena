// Ponto de entrada do app Android (Capacitor). Roda o mesmo backend do computador,
// com os arquivos em Documentos/Cena do tablet e sem o Claude.
import * as vfs from './vfs.js';

const FONTS = ['400-normal', '700-normal', '400-italic', '700-italic'].map((v) => `/assets/fontsource/files/courier-prime-latin-${v}.woff`);

async function capacitor() {
  const cap = globalThis.Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
  return { Filesystem, Directory, Encoding };
}

async function boot() {
  const cap = await capacitor();
  if (cap) {
    try { await cap.Filesystem.requestPermissions(); } catch { /* Android novo não pede */ }
  }
  await vfs.init({ capacitor: cap });
  for (const f of FONTS) { vfs.ASSETS.add(f); await vfs.preloadAsset(f).catch(() => vfs.ASSETS.delete(f)); }
  const { createBackend } = await import('../server/backend.js');
  const backend = createBackend({ mode: 'android', dirs: { library: '/Cena', config: '/Cena/.cena/config', data: '/Cena/.cena/dados' } });

  window.cena = {
    mode: 'android',
    async call(name, args = {}, onEvent, id) { return backend.call(name, args, { emit: onEvent, id }); },
    onOpenFile() {},
    // o Android pode encerrar o app em segundo plano: grava tudo ao sair de cena
    onBeforeClose(fn) { document.addEventListener('visibilitychange', () => { if (document.hidden) fn(); }); },
    // exportações vão para Documentos/Cena/Exportados e podem ser compartilhadas
    async saveBytes(name, base64) {
      const safe = name.replace(/[\\/:*?"<>|]/g, '');
      if (cap) {
        const r = await cap.Filesystem.writeFile({ path: `Cena/Exportados/${safe}`, data: base64, directory: cap.Directory.Documents, recursive: true });
        try { const { Share } = await import('@capacitor/share'); await Share.share({ title: safe, url: r.uri, dialogTitle: 'Enviar ou abrir' }); } catch { /* compartilhar é opcional */ }
        return { path: `Documentos/Cena/Exportados/${safe}` };
      }
      return null; // no navegador de teste, o app usa o download normal
    },
    storage: vfs.storageName(),
  };
  await import('../renderer/app.js');
}

boot().catch((e) => { document.body.style.opacity = 1; document.body.textContent = `Erro ao iniciar o Cena: ${e.message}`; console.error(e); });
