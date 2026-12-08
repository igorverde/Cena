// Backend do Cena: tudo que precisa do Node (arquivos, nuvem, PDF, Claude).
// É o mesmo para o app Electron (via IPC) e para o modo navegador (via HTTP).
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { CloudSync, sha } from './cloud.js';
import * as claude from './claude.js';
import { toPDF, tablePDF } from '../core/pdf.js';
import { toFDX } from '../core/fdx.js';
import { stats as scriptStats } from '../core/stats.js';
import { toDOCX, toManuscriptPDF } from '../core/manuscript.js';
import * as proj from './project.js';

const require = createRequire(import.meta.url);
const pkg = JSON.parse(fss.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

function xdg(name, fallback) { return process.env[name] || path.join(os.homedir(), fallback); }
function documentsDir() {
  try { const d = execFileSync('xdg-user-dir', ['DOCUMENTS'], { encoding: 'utf8' }).trim(); if (d && d !== os.homedir()) return d; } catch { /* sem xdg-user-dir */ }
  for (const n of ['Documentos', 'Documents']) { const d = path.join(os.homedir(), n); if (fss.existsSync(d)) return d; }
  return path.join(os.homedir(), 'Documentos');
}

const SECRET_KEYS = [['claude', 'apiKey'], ['cloud', 'webdav', 'password']];
const DEFAULTS = {
  lang: 'pt-BR',
  theme: 'auto',
  paper: 'a4',
  sceneNumbers: true,
  boldScenes: true,
  font: 'courier-prime',
  autocorrect: { accents: true, capitalize: true, elements: true },
  wysiwyg: true,
  spellcheck: true,
  userWords: [],
  languagetool: { enabled: false, url: 'https://api.languagetool.org/v2/check' },
  claude: { provider: 'subscription', cliPath: '', apiKey: '', model: claude.DEFAULT_MODEL, directEdits: false },
  cloud: { provider: 'none', webdav: { url: '', username: '', password: '' }, folder: '' },
  recent: [],
  recentProjects: [],
};

function deepMerge(a, b) {
  const out = Array.isArray(a) ? [...a] : { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && a && typeof a[k] === 'object' && !Array.isArray(a[k]) ? deepMerge(a[k], v) : v;
  }
  return out;
}
const getIn = (o, ks) => ks.reduce((x, k) => (x == null ? x : x[k]), o);
const setIn = (o, ks, v) => { let x = o; for (const k of ks.slice(0, -1)) x = x[k] ??= {}; x[ks[ks.length - 1]] = v; };

export function createBackend({ secrets = null, mode = 'web', dirs = {} } = {}) {
  const configDir = dirs.config || path.join(xdg('XDG_CONFIG_HOME', '.config'), 'cena');
  const dataDir = dirs.data || path.join(xdg('XDG_DATA_HOME', '.local/share'), 'cena');
  const library = dirs.library || path.join(documentsDir(), 'Roteiros');
  const settingsFile = path.join(configDir, 'settings.json');
  const historyDir = path.join(dataDir, 'historico');
  const cloud = new CloudSync(path.join(dataDir, 'sync.json'));
  const aborts = new Map();
  let settings = null;
  const lastSnapshot = new Map();

  const enc = (v) => (v && secrets ? 'enc:' + secrets.encrypt(v) : v);
  const dec = (v) => (typeof v === 'string' && v.startsWith('enc:') && secrets ? secrets.decrypt(v.slice(4)) : v);

  async function loadSettings() {
    if (settings) return settings;
    let raw = {};
    try { raw = JSON.parse(await fs.readFile(settingsFile, 'utf8')); } catch { /* primeira execução */ }
    settings = deepMerge(DEFAULTS, raw);
    for (const ks of SECRET_KEYS) { try { setIn(settings, ks, dec(getIn(settings, ks)) || ''); } catch { setIn(settings, ks, ''); } }
    return settings;
  }
  async function saveSettings() {
    const copy = structuredClone(settings);
    for (const ks of SECRET_KEYS) setIn(copy, ks, enc(getIn(copy, ks)));
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(settingsFile, JSON.stringify(copy, null, 2), { mode: 0o600 });
  }
  function masked(s) {
    const c = structuredClone(s);
    c.claude.hasApiKey = !!(s.claude.apiKey || process.env.ANTHROPIC_API_KEY);
    c.claude.ready = s.claude.provider === 'subscription' || c.claude.hasApiKey;
    c.claude.apiKey = '';
    c.cloud.webdav.hasPassword = !!s.cloud.webdav.password;
    c.cloud.webdav.password = '';
    return c;
  }
  const claudeCfg = (s) => ({ provider: s.claude.provider, cliPath: s.claude.cliPath, apiKey: s.claude.apiKey, model: s.claude.model, cwd: path.join(dataDir, 'claude') });

  async function writeAtomic(p, text) {
    await fs.mkdir(path.dirname(p), { recursive: true });
    const tmp = path.join(path.dirname(p), `.${path.basename(p)}.${process.pid}.tmp`);
    await fs.writeFile(tmp, text);
    await fs.rename(tmp, p);
  }
  const histDirFor = (p) => path.join(historyDir, sha(path.resolve(p)).slice(0, 16));

  async function snapshot(p, text, force = false) {
    const last = lastSnapshot.get(p) || 0;
    if (!force && Date.now() - last < 5 * 60 * 1000) return;
    lastSnapshot.set(p, Date.now());
    const dir = histDirFor(p);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, `${Date.now()}.fountain`), text);
    await fs.writeFile(path.join(dir, 'origem.txt'), path.resolve(p));
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.fountain')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - 100))) await fs.unlink(path.join(dir, f));
  }
  async function touchRecent(p) {
    const s = await loadSettings();
    s.recent = [path.resolve(p), ...s.recent.filter((r) => r !== path.resolve(p))].slice(0, 15);
    await saveSettings();
  }

  async function touchRecentProject(dir) {
    const s = await loadSettings();
    s.recentProjects = [path.resolve(dir), ...(s.recentProjects || []).filter((r) => r !== path.resolve(dir))].slice(0, 10);
    await saveSettings();
  }
  // envia o cena.json e a bíblia para a nuvem depois de mudanças no projeto
  async function pushProjectMeta(dir) {
    const s = await loadSettings();
    if (s.cloud.provider === 'none') return;
    const files = [path.join(dir, proj.MANIFEST)];
    const p = await proj.readProject(dir);
    if (p.bible) files.push(p.bible);
    for (const f of files) await cloud.push(s.cloud, f, await fs.readFile(f, 'utf8')).catch(() => {});
  }
  async function openProject(dir) {
    const p = await proj.readProject(dir);
    const s = await loadSettings();
    if (p.type === 'romance') {
      for (const e of p.episodes) e.words = proj.countWords(await fs.readFile(e.path, 'utf8'));
      Object.assign(p, await wordProgress(dir, p.episodes.reduce((n, e) => n + e.words, 0)));
    } else {
      for (const e of p.episodes) {
        try { e.pages = scriptStats(await fs.readFile(e.path, 'utf8'), { paper: s.paper, lang: s.lang }).pages; } catch { e.pages = 0; }
      }
    }
    await touchRecentProject(dir);
    return p;
  }
  // palavras escritas hoje: diferença entre o total agora e o total no primeiro registro do dia
  const goalsFile = path.join(dataDir, 'metas.json');
  async function wordProgress(dir, total) {
    let all = {};
    try { all = JSON.parse(await fs.readFile(goalsFile, 'utf8')); } catch { /* primeiro uso */ }
    const day = new Date().toLocaleDateString('sv-SE');
    const rec = all[dir];
    if (!rec || rec.date !== day) { all[dir] = { date: day, start: total }; await writeAtomic(goalsFile, JSON.stringify(all)); }
    return { words: total, today: Math.max(0, total - all[dir].start) };
  }
  // contexto do projeto para o Claude: obra inteira, ou só bíblia/planejamento, fichas e escaleta
  async function withSeries(args, full = true) {
    if (!args.path) return args;
    const dir = proj.projectOf(args.path);
    if (!dir) return args;
    return { ...args, series: await proj.seriesContext(dir, { skipPath: args.path, full }) };
  }

  const handlers = {
    async 'app.info'() {
      return { mode, version: pkg.version, library, claude: mode !== 'android', platform: process.platform, envKey: !!process.env.ANTHROPIC_API_KEY };
    },
    async 'settings.get'() { return masked(await loadSettings()); },
    async 'settings.set'({ patch }) {
      const s = await loadSettings();
      const p = structuredClone(patch);
      // campos secretos vazios significam "manter o valor atual"
      for (const ks of SECRET_KEYS) if (getIn(p, ks) === '' || getIn(p, ks) === undefined) { const cur = getIn(s, ks); if (getIn(p, ks.slice(0, -1))) setIn(p, ks, cur); }
      if (p.claude) { delete p.claude.hasApiKey; delete p.claude.ready; }
      if (p.cloud?.webdav) delete p.cloud.webdav.hasPassword;
      settings = deepMerge(s, p);
      await saveSettings();
      return masked(settings);
    },
    async 'settings.clearSecret'({ which }) {
      const s = await loadSettings();
      if (which === 'claude') s.claude.apiKey = '';
      if (which === 'webdav') s.cloud.webdav.password = '';
      await saveSettings();
      return masked(s);
    },

    async 'dict.get'({ lang }) {
      const pkgName = lang === 'en-US' ? 'dictionary-en' : 'dictionary-pt';
      const dir = path.dirname(require.resolve(pkgName));
      const [aff, dic] = await Promise.all([fs.readFile(path.join(dir, 'index.aff'), 'utf8'), fs.readFile(path.join(dir, 'index.dic'), 'utf8')]);
      return { aff, dic };
    },
    async 'dict.addWord'({ word }) {
      const s = await loadSettings();
      if (!s.userWords.includes(word)) { s.userWords.push(word); await saveSettings(); }
      return { ok: true };
    },

    async 'doc.list'() {
      const s = await loadSettings();
      await fs.mkdir(library, { recursive: true });
      const files = [];
      for (const f of await fs.readdir(library)) {
        if (!/\.(fountain|spmd|txt)$/i.test(f)) continue;
        const st = await fs.stat(path.join(library, f));
        files.push({ path: path.join(library, f), name: f, mtime: st.mtimeMs });
      }
      const recent = [];
      for (const r of s.recent) { try { const st = await fs.stat(r); recent.push({ path: r, name: path.basename(r), mtime: st.mtimeMs }); } catch { /* removido */ } }
      const projects = [];
      for (const d of await fs.readdir(library, { withFileTypes: true })) {
        if (!d.isDirectory() || !proj.isProject(path.join(library, d.name))) continue;
        const st = await fs.stat(path.join(library, d.name, proj.MANIFEST));
        projects.push({ dir: path.join(library, d.name), name: d.name, mtime: st.mtimeMs });
      }
      for (const r of s.recentProjects || []) if (!projects.some((x) => x.dir === r) && proj.isProject(r)) projects.push({ dir: r, name: path.basename(r), mtime: (await fs.stat(path.join(r, proj.MANIFEST))).mtimeMs });
      return { library, files: files.sort((a, b) => b.mtime - a.mtime), recent, looseRecent: recent.filter((r) => !proj.projectOf(r.path)), projects: projects.sort((a, b) => b.mtime - a.mtime) };
    },
    async 'doc.read'({ path: p }) {
      const text = await fs.readFile(p, 'utf8');
      const st = await fs.stat(p);
      await touchRecent(p);
      const project = proj.projectOf(p);
      if (project) await touchRecentProject(project);
      return { path: path.resolve(p), name: path.basename(p), text, mtime: st.mtimeMs, project };
    },
    async 'doc.new'({ title } = {}) {
      await fs.mkdir(library, { recursive: true });
      const base = (title || 'Sem título').replace(/[\\/:*?"<>|]/g, '').trim() || 'Sem título';
      let p = path.join(library, `${base}.fountain`);
      for (let n = 2; fss.existsSync(p); n++) p = path.join(library, `${base} ${n}.fountain`);
      await writeAtomic(p, '');
      await touchRecent(p);
      return { path: p, name: path.basename(p), text: '', mtime: Date.now() };
    },
    async 'doc.save'({ path: p, text, snapshot: force }) {
      await writeAtomic(p, text);
      await snapshot(p, text, !!force);
      const st = await fs.stat(p);
      return { path: p, mtime: st.mtimeMs, savedAt: Date.now() };
    },
    async 'doc.rename'({ path: p, name }) {
      const clean = name.replace(/[\\/:*?"<>|]/g, '').trim();
      if (!clean) throw new Error('Nome inválido.');
      const dest = path.join(path.dirname(p), clean.endsWith('.fountain') ? clean : `${clean}.fountain`);
      if (fss.existsSync(dest)) throw new Error('Já existe um arquivo com esse nome.');
      await fs.rename(p, dest);
      const s = await loadSettings();
      s.recent = s.recent.map((r) => (r === p ? dest : r)); await saveSettings();
      return { path: dest, name: path.basename(dest) };
    },
    async 'file.readText'({ path: p }) { return { text: await fs.readFile(p, 'utf8') }; },
    async 'doc.statDisk'({ path: p }) {
      try { const st = await fs.stat(p); return { mtime: st.mtimeMs }; } catch { return null; }
    },

    async 'history.list'({ path: p }) {
      const dir = histDirFor(p);
      let files = [];
      try { files = (await fs.readdir(dir)).filter((f) => f.endsWith('.fountain')); } catch { /* sem histórico */ }
      const out = [];
      for (const f of files.sort().reverse()) {
        const st = await fs.stat(path.join(dir, f));
        out.push({ id: f, at: Number(f.replace('.fountain', '')), size: st.size });
      }
      return out;
    },
    async 'history.read'({ path: p, id }) {
      if (!/^\d+\.fountain$/.test(id)) throw new Error('Versão inválida.');
      return { text: await fs.readFile(path.join(histDirFor(p), id), 'utf8') };
    },

    // ---- projetos (séries) ----
    async 'project.of'({ path: p }) { return proj.projectOf(p); },
    async 'project.open'({ dir }) { return openProject(dir); },
    async 'project.create'({ name, episodes = 1, type = 'serie', author = '' }) {
      await fs.mkdir(library, { recursive: true });
      const p = await proj.createProject(library, name, { episodes, type, author });
      pushProjectMeta(p.dir);
      return openProject(p.dir);
    },
    async 'project.adopt'({ dir, type }) { const p = await proj.adoptFolder(dir, type); pushProjectMeta(p.dir); return openProject(p.dir); },
    async 'project.addEpisode'({ dir, title }) { const r = await proj.addEpisode(dir, title); pushProjectMeta(dir); return r; },
    async 'project.renameEpisode'({ dir, file, title }) {
      const r = await proj.renameEpisode(dir, file, title);
      const s = await loadSettings();
      s.recent = s.recent.map((x) => (x === path.join(dir, file) ? r.path : x)); await saveSettings();
      pushProjectMeta(dir);
      return r;
    },
    async 'project.reorder'({ dir, files }) { const moved = await proj.reorder(dir, files); pushProjectMeta(dir); return { moved }; },
    async 'project.archive'({ dir, file }) { const r = await proj.archiveEpisode(dir, file); pushProjectMeta(dir); return r; },
    async 'project.saveDraft'({ dir, label }) {
      const r = await proj.saveDraft(dir, label);
      const s = await loadSettings();
      if (s.cloud.provider !== 'none') for (const f of r.files) await cloud.push(s.cloud, path.join(r.dir, f), await fs.readFile(path.join(r.dir, f), 'utf8')).catch(() => {});
      return { name: r.name, files: r.files };
    },
    async 'project.drafts'({ dir }) { return proj.listDrafts(dir); },
    async 'project.readDraft'({ dir, draft, file }) { return { text: await proj.readDraftFile(dir, draft, file) }; },
    async 'project.stats'({ dir }) {
      const s = await loadSettings();
      const p = await proj.readProject(dir);
      const out = [];
      for (const e of p.episodes) {
        const st = scriptStats(await fs.readFile(e.path, 'utf8'), { paper: s.paper, lang: s.lang });
        out.push({ n: e.n, title: e.title, file: e.file, path: e.path, pages: st.pages, scenes: st.scenes.length, characters: st.characters, locations: st.locations });
      }
      return out;
    },
    async 'project.updateItem'({ dir, file, fields }) { await proj.updateItem(dir, file, fields); pushProjectMeta(dir); return { ok: true }; },
    async 'project.updateMeta'({ dir, author, goal }) { await proj.updateMeta(dir, { author, goal }); pushProjectMeta(dir); return { ok: true }; },
    async 'project.addCharacter'({ dir, name }) { return proj.addCharacter(dir, name); },
    async 'project.words'({ dir }) {
      const p = await proj.readProject(dir);
      const chapters = [];
      for (const e of p.episodes) chapters.push({ file: e.file, words: proj.countWords(await fs.readFile(e.path, 'utf8')) });
      return { ...(await wordProgress(dir, chapters.reduce((n, c) => n + c.words, 0))), goal: p.goal, chapters };
    },
    // romance: palavras por capítulo e quantas vezes cada personagem (das fichas) é citado
    async 'project.mentions'({ dir }) {
      const p = await proj.readProject(dir);
      const names = p.characters.map((c) => c.name);
      const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const patterns = names.map((n) => {
        const first = n.split(/\s+/)[0];
        const alts = [n, ...(first.length >= 3 && first !== n ? [first] : [])].map(esc);
        return new RegExp(`(?<![\\p{L}])(?:${alts.join('|')})(?![\\p{L}])`, 'gu');
      });
      const chapters = [];
      for (const e of p.episodes) {
        const t = await fs.readFile(e.path, 'utf8');
        const mentions = {};
        names.forEach((n, i) => { mentions[n] = (t.match(patterns[i]) || []).length; });
        chapters.push({ n: e.n, file: e.file, words: proj.countWords(t), mentions });
      }
      return { chapters, characters: p.characters.map((c) => ({ name: c.name })) };
    },
    async 'project.exportBook'({ dir, format }) {
      const book = await proj.bookContent(dir);
      if (format === 'docx') return { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx', base64: (await toDOCX(book)).toString('base64'), name: book.title };
      if (format === 'pdf') return { mime: 'application/pdf', ext: 'pdf', base64: (await toManuscriptPDF(book)).toString('base64'), name: book.title };
      if (format === 'md') return { mime: 'text/markdown', ext: 'md', base64: Buffer.from(`# ${book.title}\n\n${book.chapters.map((c) => `## Capítulo ${c.n}${c.title && c.title !== `Capítulo ${c.n}` ? ` — ${c.title}` : ''}\n\n${c.body}`).join('\n\n')}\n`).toString('base64'), name: book.title };
      throw new Error(`Formato desconhecido: ${format}`);
    },
    async 'project.exportPdf'({ dir }) {
      const s = await loadSettings();
      const text = await proj.seasonFountain(dir);
      const buf = await toPDF(text, { paper: s.paper, lang: s.lang, sceneNumbers: s.sceneNumbers, boldScenes: s.boldScenes, font: s.font });
      return { mime: 'application/pdf', ext: 'pdf', base64: buf.toString('base64'), name: path.basename(dir) };
    },

    // listas de produção e plano de filmagem gerados, guardados por documento
    async 'prod.get'({ path: p }) {
      try { return JSON.parse(await fs.readFile(path.join(dataDir, 'producao', `${sha(path.resolve(p)).slice(0, 16)}.json`), 'utf8')); } catch { return null; }
    },
    async 'prod.set'({ path: p, data }) {
      await writeAtomic(path.join(dataDir, 'producao', `${sha(path.resolve(p)).slice(0, 16)}.json`), JSON.stringify(data));
      return { ok: true };
    },

    async 'cloud.push'({ path: p, text }) {
      const s = await loadSettings();
      return cloud.push(s.cloud, p, text);
    },
    async 'cloud.check'({ path: p, text }) {
      const s = await loadSettings();
      return cloud.check(s.cloud, p, text);
    },
    async 'cloud.accept'({ path: p, text, etag }) {
      const s = await loadSettings();
      await cloud.accept(s.cloud, p, text, etag);
      return { ok: true };
    },
    async 'cloud.test'({ cfg }) {
      const s = await loadSettings();
      const c = deepMerge(s.cloud, cfg || {});
      if (cfg?.webdav && !cfg.webdav.password) c.webdav.password = s.cloud.webdav.password;
      return cloud.test(c);
    },

    async 'export.file'({ format, text, options = {} }) {
      const s = await loadSettings();
      const opts = { paper: s.paper, lang: s.lang, sceneNumbers: s.sceneNumbers, boldScenes: s.boldScenes, font: s.font, ...options };
      if (format === 'pdf') return { mime: 'application/pdf', ext: 'pdf', base64: (await toPDF(text, opts)).toString('base64') };
      if (format === 'fdx') return { mime: 'application/xml', ext: 'fdx', base64: Buffer.from(toFDX(text)).toString('base64') };
      if (format === 'fountain') return { mime: 'text/plain', ext: 'fountain', base64: Buffer.from(text).toString('base64') };
      throw new Error(`Formato desconhecido: ${format}`);
    },
    async 'export.table'(table) {
      return { mime: 'application/pdf', ext: 'pdf', base64: (await tablePDF(table)).toString('base64') };
    },

    async 'grammar.languagetool'({ text }) {
      const s = await loadSettings();
      if (!s.languagetool.enabled) return { matches: [] };
      const body = new URLSearchParams({ text, language: s.lang, disabledRules: 'WHITESPACE_RULE,UPPERCASE_SENTENCE_START' });
      const res = await fetch(s.languagetool.url, { method: 'POST', body, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`LanguageTool respondeu ${res.status}`);
      const j = await res.json();
      return { matches: j.matches.map((m) => ({ offset: m.offset, length: m.length, message: m.message, replacements: m.replacements.slice(0, 4).map((r) => r.value), rule: m.rule?.issueType })) };
    },

    async 'claude.analyze'(args, ctx) { const s = await loadSettings(); return claude.analyze(claudeCfg(s), { ...(await withSeries(args, args.scope !== 'scene')), paper: s.paper, lang: s.lang }, ctx); },
    async 'claude.chapterCheck'(args, ctx) { const s = await loadSettings(); return claude.chapterCheck(claudeCfg(s), await withSeries(args), ctx); },
    async 'claude.grammar'(args, ctx) { const s = await loadSettings(); return claude.grammar(claudeCfg(s), args, ctx); },
    async 'claude.breakdown'(args, ctx) { const s = await loadSettings(); return claude.breakdown(claudeCfg(s), { ...(await withSeries(args, false)), paper: s.paper, lang: s.lang }, ctx); },
    async 'claude.schedule'(args, ctx) { const s = await loadSettings(); return claude.schedule(claudeCfg(s), { ...(await withSeries(args, false)), paper: s.paper, lang: s.lang }, ctx); },
    async 'claude.chat'(args, ctx) { const s = await loadSettings(); return claude.chat(claudeCfg(s), await withSeries(args), ctx); },
    async 'claude.edit'(args, ctx) { const s = await loadSettings(); return claude.edit(claudeCfg(s), await withSeries(args), ctx); },
    // resumos dos capítulos alterados: o Claude usa resumos quando o livro fica grande demais
    async 'claude.summarize'({ dir }, ctx) {
      const s = await loadSettings();
      const stale = await proj.staleSummaries(dir);
      let done = 0;
      for (const e of stale) {
        if (ctx.signal.aborted) break;
        ctx.emit({ type: 'progress', done, total: stale.length, title: e.title });
        const r = await claude.summarize(claudeCfg(s), { text: e.text, title: e.title, n: e.n }, ctx);
        await proj.updateItem(dir, e.file, { summary: r.text.trim(), summaryHash: e.hash });
        done++;
      }
      return { updated: done, total: stale.length };
    },
    async 'claude.compare'(args, ctx) { const s = await loadSettings(); return claude.compare(claudeCfg(s), await withSeries(args, false), ctx); },
    async 'claude.check'(args, ctx) { const s = await loadSettings(); return claude.check(claudeCfg(s), ctx); },
    async 'call.cancel'({ id }) { aborts.get(id)?.abort(); return { ok: true }; },
  };

  /** Ponto de entrada único: chama um handler com suporte a eventos e cancelamento. */
  async function call(name, args = {}, { emit, id } = {}) {
    const h = handlers[name];
    if (!h) throw new Error(`Comando desconhecido: ${name}`);
    const ac = new AbortController();
    if (id) aborts.set(id, ac);
    try {
      return await h(args, { emit: emit || (() => {}), signal: ac.signal });
    } finally {
      if (id) aborts.delete(id);
    }
  }

  return { call, handlers, register: (name, fn) => { handlers[name] = fn; }, paths: { configDir, dataDir, library } };
}
