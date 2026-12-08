// Sistema de arquivos do app Android (e do teste no navegador).
// O backend do Cena usa a API de arquivos do Node; aqui ela é atendida por:
//  - Capacitor Filesystem, na pasta Documentos do tablet (caminhos virtuais "/Cena/...");
//  - memória, quando não há Capacitor (testes no navegador);
//  - "/assets/...": arquivos embutidos no app (dicionários e fontes), somente leitura.
import { Buffer } from 'buffer';

const ROOT = '/Cena';
const index = new Map(); // caminho -> { type: 'file' | 'directory', mtime, size }
const assetCache = new Map(); // "/assets/..." -> Uint8Array (pré-carregados, para leitura síncrona)
export const ASSETS = new Set();

let adapter = null;

const norm = (p) => {
  const parts = [];
  for (const s of String(p).split('/')) { if (!s || s === '.') continue; if (s === '..') parts.pop(); else parts.push(s); }
  return '/' + parts.join('/');
};
const parent = (p) => norm(p).replace(/\/[^/]*$/, '') || '/';
const rel = (p) => norm(p).slice(1); // "/Cena/x" -> "Cena/x"
const enoent = (p) => Object.assign(new Error(`ENOENT: arquivo ou pasta não encontrado: ${p}`), { code: 'ENOENT' });
const eexist = (p) => Object.assign(new Error(`EEXIST: já existe: ${p}`), { code: 'EEXIST' });
const toText = (d) => (typeof d === 'string' ? d : Buffer.from(d).toString('utf8'));

// ---------------------------------------------------------------------------
// Adaptador em memória (testes no navegador)
function memoryAdapter() {
  const files = new Map();
  return {
    name: 'memória',
    async read(p) { if (!files.has(p)) throw enoent(p); return files.get(p).data; },
    async write(p, data) { files.set(p, { data, mtime: Date.now() }); },
    async mkdir() {},
    async remove(p) { files.delete(p); },
    async rename(a, b) { for (const [k, v] of [...files]) if (k === a || k.startsWith(a + '/')) { files.delete(k); files.set(b + k.slice(a.length), v); } },
    async list() { return []; }, // o índice em memória já é a verdade
    async stat(p) { const f = files.get(p); return f ? { mtime: f.mtime, size: f.data.length } : null; },
  };
}

// Adaptador do Capacitor (tablet): Documentos/Cena
function capacitorAdapter(Filesystem, Directory, Encoding) {
  const D = Directory.Documents;
  return {
    name: 'tablet',
    async read(p) { return (await Filesystem.readFile({ path: rel(p), directory: D, encoding: Encoding.UTF8 })).data; },
    async write(p, data) {
      if (typeof data === 'string') await Filesystem.writeFile({ path: rel(p), directory: D, data, encoding: Encoding.UTF8, recursive: true });
      else await Filesystem.writeFile({ path: rel(p), directory: D, data: Buffer.from(data).toString('base64'), recursive: true });
    },
    async mkdir(p) { try { await Filesystem.mkdir({ path: rel(p), directory: D, recursive: true }); } catch { /* já existe */ } },
    async remove(p, isDir) { if (isDir) await Filesystem.rmdir({ path: rel(p), directory: D, recursive: true }); else await Filesystem.deleteFile({ path: rel(p), directory: D }); },
    async rename(a, b) { await Filesystem.rename({ from: rel(a), to: rel(b), directory: D, toDirectory: D }); },
    async list(p) {
      const r = await Filesystem.readdir({ path: rel(p), directory: D });
      return r.files.map((f) => ({ name: f.name, type: f.type, mtime: Number(f.mtime) || Date.now(), size: f.size || 0 }));
    },
    async stat(p) { try { const s = await Filesystem.stat({ path: rel(p), directory: D }); return { mtime: Number(s.mtime) || Date.now(), size: s.size || 0, type: s.type }; } catch { return null; } },
  };
}

async function scan(dir) {
  index.set(dir, { type: 'directory', mtime: Date.now(), size: 0 });
  let items = [];
  try { items = await adapter.list(dir); } catch { return; }
  for (const it of items) {
    const p = `${dir}/${it.name}`;
    if (it.type === 'directory') await scan(p);
    else index.set(p, { type: 'file', mtime: it.mtime, size: it.size });
  }
}

/** Inicializa: escolhe o armazenamento, cria /Cena e indexa os arquivos existentes. */
export async function init({ capacitor = null } = {}) {
  adapter = capacitor ? capacitorAdapter(capacitor.Filesystem, capacitor.Directory, capacitor.Encoding) : memoryAdapter();
  index.clear();
  index.set('/', { type: 'directory', mtime: 0, size: 0 });
  await adapter.mkdir(ROOT);
  await scan(ROOT);
  return adapter.name;
}

/** Pré-carrega arquivos embutidos para leitura síncrona (fontes do PDF). */
export async function preloadAsset(p) {
  const r = await fetch(norm(p).slice(1));
  if (!r.ok) throw enoent(p);
  assetCache.set(norm(p), new Uint8Array(await r.arrayBuffer()));
}

function ensureParents(p) {
  let d = parent(p);
  const chain = [];
  while (d !== '/' && !index.has(d)) { chain.unshift(d); d = parent(d); }
  for (const c of chain) index.set(c, { type: 'directory', mtime: Date.now(), size: 0 });
}

// ---------------------------------------------------------------------------
// API no formato de node:fs/promises

export const promises = {
  async readFile(p, enc) {
    p = norm(p);
    if (p.startsWith('/assets/')) {
      if (assetCache.has(p)) { const b = Buffer.from(assetCache.get(p)); return enc ? b.toString('utf8') : b; }
      const r = await fetch(p.slice(1));
      if (!r.ok) throw enoent(p);
      return enc ? r.text() : Buffer.from(await r.arrayBuffer());
    }
    const it = index.get(p);
    if (it && it.type === 'directory') throw Object.assign(new Error(`EISDIR: ${p}`), { code: 'EISDIR' });
    const data = await adapter.read(p).catch(() => { throw enoent(p); });
    index.set(p, { type: 'file', mtime: it?.mtime || Date.now(), size: data.length });
    const text = toText(data);
    return enc ? text : Buffer.from(text, 'utf8');
  },
  async writeFile(p, data) {
    p = norm(p);
    ensureParents(p);
    const value = typeof data === 'string' ? data : toText(data);
    await adapter.write(p, value);
    index.set(p, { type: 'file', mtime: Date.now(), size: value.length });
  },
  async mkdir(p, opts = {}) {
    p = norm(p);
    if (index.has(p)) { if (opts.recursive) return; throw eexist(p); }
    if (!opts.recursive && !index.has(parent(p))) throw enoent(parent(p));
    ensureParents(p);
    await adapter.mkdir(p);
    index.set(p, { type: 'directory', mtime: Date.now(), size: 0 });
  },
  async readdir(p, opts = {}) {
    p = norm(p);
    if (!index.has(p) || index.get(p).type !== 'directory') throw enoent(p);
    // relê do armazenamento: arquivos podem ter chegado por um app de sincronização
    if (adapter.name !== 'memória') {
      try {
        for (const it of await adapter.list(p)) {
          const c = `${p}/${it.name}`;
          if (!index.has(c)) index.set(c, { type: it.type === 'directory' ? 'directory' : 'file', mtime: it.mtime, size: it.size });
        }
      } catch { /* mantém o índice */ }
    }
    const names = [];
    for (const [k, v] of index) if (k !== p && parent(k) === p) names.push({ name: k.slice(p.length + 1), v });
    names.sort((a, b) => a.name.localeCompare(b.name));
    if (!opts.withFileTypes) return names.map((n) => n.name);
    return names.map(({ name, v }) => ({ name, isDirectory: () => v.type === 'directory', isFile: () => v.type === 'file' }));
  },
  async stat(p) {
    p = norm(p);
    let it = index.get(p);
    if (!it) throw enoent(p);
    if (it.type === 'file' && adapter.name !== 'memória') {
      const s = await adapter.stat(p);
      if (s) it = { ...it, mtime: s.mtime, size: s.size };
    }
    return { mtimeMs: it.mtime, size: it.size, isDirectory: () => it.type === 'directory', isFile: () => it.type === 'file' };
  },
  async rename(a, b) {
    a = norm(a); b = norm(b);
    if (!index.has(a)) throw enoent(a);
    ensureParents(b);
    await adapter.rename(a, b);
    for (const [k, v] of [...index]) if (k === a || k.startsWith(a + '/')) { index.delete(k); index.set(b + k.slice(a.length), { ...v, mtime: Date.now() }); }
  },
  async copyFile(a, b) { await promises.writeFile(b, await promises.readFile(a, 'utf8')); },
  async unlink(p) {
    p = norm(p);
    if (!index.has(p)) throw enoent(p);
    await adapter.remove(p, false);
    index.delete(p);
  },
};

export function existsSync(p) {
  p = norm(p);
  if (p.startsWith('/assets/')) return ASSETS.has(p) || assetCache.has(p);
  return index.has(p);
}

export function readFileSync(p, enc) {
  const s = String(p);
  if (s.endsWith('package.json')) return JSON.stringify({ version: globalThis.__CENA_VERSION__ || '0' });
  const n = norm(s);
  if (assetCache.has(n)) { const b = Buffer.from(assetCache.get(n)); return enc ? b.toString('utf8') : b; }
  throw enoent(n);
}

export const storageName = () => adapter?.name;
