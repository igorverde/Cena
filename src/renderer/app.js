// Cena — aplicação (interface).
import { platform, call, saveBytes, pickFile } from './platform.js';
import { h, toast, modal, confirmBox, prompt, debounce, timeAgo, miniMarkdown } from './ui.js';
import {
  createEditor, setDoc, editorConfig, relint, clearSpellCache, setPageBreaks, setChapterCard,
  getSuggestions, acceptAll, rejectAll, nextSuggestion, currentScene, sceneRanges, goTo,
} from './editor.js';
import { createClaudePanel } from './claude-panel.js';
import { createSidebar } from './sidebar.js';
import { countWords } from '../core/words.js';
import { Speller } from '../core/spell.js';
import { fromFDX } from '../core/fdx.js';
import { fixFormatting } from '../core/format.js';
import { stats } from '../core/stats.js';
import { DEFAULT_MODEL_LIST } from './models.js';
import { undo } from '@codemirror/commands';
import { openSearchPanel } from '@codemirror/search';

const $ = (s) => document.querySelector(s);
// caminhos podem usar / (Linux, Mac, Android) ou \ (Windows)
const fileName = (p) => String(p).split(/[\\/]/).pop();
const isInside = (p, dir) => p.startsWith(dir + '/') || p.startsWith(dir + '\\');

const app = {
  settings: null,
  info: null,
  doc: { path: null, name: '', text: '', savedText: '', mtime: 0 },
  save: { state: 'saved', at: 0, error: null },
  cloud: { state: 'off', at: 0, error: null },
  view: null,
  panel: null,
};

// ---------------------------------------------------------------------------
// Inicialização

async function init() {
  app.info = await call('app.info');
  app.noClaude = app.info.claude === false; // no tablet, o Cena roda sem o Claude
  document.body.classList.toggle('no-claude', app.noClaude);
  app.settings = await call('settings.get');
  applyTheme();
  document.body.classList.toggle('web', platform.mode === 'web');

  app.view = createEditor($('#editor'), {
    onChange: onDocChange,
    onSelection: debounce(updateStatus, 150),
    onUpdate: updateReviewBar,
  });
  app.panel = createClaudePanel({
    root: $('#panel'),
    getView: () => app.view,
    getDoc: () => ({ ...app.doc, text: app.view.state.doc.toString(), project: app.project, plain: editorConfig.mode === 'plain', prose: editorConfig.mode === 'prose' }),
    openPath: (p) => openPath(p),
    getSettings: () => app.settings,
    claudeEnabled: !app.noClaude,
    onStatus: (s) => { app.claudeStatus = s; updateStatus(); },
    openEpisode: async (n) => { const e = app.project?.episodes.find((x) => String(x.n) === String(n)); if (e && e.path !== app.doc.path) await openPath(e.path); return !!e; },
    flush: () => flushAll(),
  });
  app.sidebar = createSidebar({
    root: $('#sidebar'),
    getProject: () => app.project,
    getCurrentPath: () => app.doc.path,
    onOpen: (p, opts) => openPath(p, opts),
    onChanged: () => reloadProject(),
    actions: {
      beforeFileChange: () => flushAll(),
      analyzeSeries: app.noClaude ? null : () => { togglePanel('notas', true); app.project?.type === 'romance' ? app.panel.analyzeBook() : app.panel.analyzeSeries(); },
      outline: () => showOutline(),
      exportBook: (f) => exportBook(f),
      saveDraft: saveProjectDraft,
      drafts: showDrafts,
      exportSeason,
    },
  });
  $('#panel').addEventListener('setting', (e) => updateSettings(e.detail));
  $('#panel').addEventListener('undo', () => undo(app.view));

  applyEditorSettings();
  bindKeys();
  platform.onOpenFile?.((p) => openPath(p));
  platform.onBeforeClose?.(() => flushAll());
  addEventListener('focus', checkDiskChange);
  setInterval(() => { if (app.cloud.state === 'error' || app.cloud.state === 'pending') pushCloud(); updateStatus(); }, 30000);

  // documento inicial: arquivo passado na linha de comando, o último aberto, ou um novo
  const pending = platform.mode === 'desktop' ? await call('app.pendingOpen') : null;
  const list = await call('doc.list');
  if (pending) await openPath(pending);
  else if (list.recent[0]) await openPath(list.recent[0].path, { silent: true });
  else await newDoc(true);

  loadSpeller();
  $('#hint-k').textContent = 'Ctrl+K';
  setTimeout(() => document.body.classList.add('ready'), 50);
}

async function loadSpeller() {
  try {
    const { aff, dic } = await call('dict.get', { lang: app.settings.lang });
    await new Promise((r) => setTimeout(r, 0));
    editorConfig.speller = new Speller(aff, dic);
    clearSpellCache();
    relint(app.view);
  } catch (e) { console.warn('dicionário', e); }
}

function applyTheme() {
  const t = app.settings.theme;
  document.documentElement.dataset.theme = t === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => app.settings && applyTheme());

function applyEditorSettings() {
  const s = app.settings;
  editorConfig.settings = s;
  editorConfig.userWords = new Set(s.userWords);
  editorConfig.onAddWord = (w) => call('dict.addWord', { word: w }).then(() => { app.settings.userWords.push(w); });
  editorConfig.languagetool = s.languagetool.enabled ? languageTool : null;
  document.body.classList.toggle('focus-mode', !!app.focusMode);
  if (app.view) relint(app.view);
}

async function updateSettings(patch) {
  const prevLang = app.settings.lang;
  app.settings = await call('settings.set', { patch });
  applyTheme();
  applyEditorSettings();
  if (app.settings.lang !== prevLang) loadSpeller();
  app.stats = null;
  app.panel.render();
  updateStatus();
}

// LanguageTool: verifica parágrafos de ação e diálogo, com cache por parágrafo
const ltCache = new Map();
async function languageTool(state) {
  const doc = state.doc.toString();
  const paras = [];
  const re = /[^\n]+(?:\n[^\n]+)*/g;
  let m;
  while ((m = re.exec(doc))) {
    const t = m[0];
    if (t.length < 12 || /^(INT|EXT|Title:|#|=|\[\[)/i.test(t)) continue;
    paras.push({ from: m.index, text: t });
  }
  const missing = paras.filter((p) => !ltCache.has(p.text)).slice(0, 40);
  if (missing.length) {
    const joined = missing.map((p) => p.text).join('\n\n');
    const { matches } = await call('grammar.languagetool', { text: joined.slice(0, 20000) });
    let off = 0;
    for (const p of missing) {
      const end = off + p.text.length;
      ltCache.set(p.text, matches.filter((x) => x.offset >= off && x.offset + x.length <= end).map((x) => ({ ...x, offset: x.offset - off })));
      off = end + 2;
    }
  }
  return paras.flatMap((p) => (ltCache.get(p.text) || []).map((x) => ({ from: p.from + x.offset, to: p.from + x.offset + x.length, message: x.message, replacements: x.replacements })));
}

// ---------------------------------------------------------------------------
// Documentos e salvamento automático

function loadIntoEditor(d) {
  app.doc = { path: d.path, name: d.name, text: d.text, savedText: d.text, mtime: d.mtime };
  const chapter = app.project?.type === 'romance' ? app.project.episodes.find((e) => e.path === d.path) : null;
  editorConfig.mode = chapter ? 'prose' : /\.(md|txt)$/i.test(d.path) ? 'plain' : 'script';
  document.body.classList.toggle('plain-mode', editorConfig.mode === 'plain');
  document.body.classList.toggle('prose-mode', editorConfig.mode === 'prose');
  app.stats = null;
  setDoc(app.view, d.text);
  app.save = { state: 'saved', at: d.mtime, error: null };
  const shown = d.name.replace(/\.(fountain|md)$/i, '');
  document.title = `${shown}${app.project ? ` — ${app.project.name}` : ''} — Cena`;
  $('#docname').textContent = app.project ? `${app.project.name} · ${shown}` : shown;
  app.sidebar.render();
  updateCard();
  app.words = null; refreshWords();
  app.panel.loadProduction();
  updateStatus();
  app.view.focus();
  checkCloud();
}

async function openPath(p, { silent = false } = {}) {
  await flushAll();
  try {
    if (/\.fdx$/i.test(p)) return importFDXFromPath(p);
    const d = await call('doc.read', { path: p });
    // o arquivo pertence a um projeto? carrega a barra lateral junto
    if (d.project) { if (app.project?.dir !== d.project) app.project = await call('project.open', { dir: d.project }); }
    else app.project = null;
    loadIntoEditor(d);
    if (d.project && !silent && !app.sidebarShownOnce) { document.body.classList.add('sidebar-open'); app.sidebarShownOnce = true; }
  } catch (e) { toast(`Não foi possível abrir: ${e.message}`, { error: true }); }
}

async function reloadProject() {
  if (!app.project) return;
  app.project = await call('project.open', { dir: app.project.dir });
  app.sidebar.render();
  updateCard();
}

// ---------------------------------------------------------------------------
// Projetos (séries)

async function newProject(type = 'serie') {
  const romance = type === 'romance';
  const name = await prompt(romance ? 'Novo romance' : 'Novo projeto (série)', romance ? 'Meu romance' : 'Minha série',
    romance ? 'Título do livro. O Cena cria uma pasta com o planejamento, a pasta de personagens e o primeiro capítulo.' : 'Nome da série. O Cena cria uma pasta com a bíblia e o primeiro episódio.');
  if (!name) return;
  await flushAll();
  const p = await call('project.create', { name, type });
  app.project = p;
  // no romance, começa pelo planejamento
  await openPath(romance ? p.bible : p.episodes[0].path);
  document.body.classList.add('sidebar-open');
  toast(romance ? 'Romance criado. Planeje aqui, crie as fichas dos personagens e a escaleta; Ctrl+\\ mostra e esconde a barra.' : 'Projeto criado. Ctrl+\\ mostra e esconde os episódios.', { ms: 7000 });
}

// ---------------------------------------------------------------------------
// Romance: escaleta, ficha do capítulo, palavras, exportação

function updateCard() {
  const ch = app.project?.type === 'romance' ? app.project.episodes.find((e) => e.path === app.doc.path) : null;
  setChapterCard(app.view, ch ? { n: ch.n, pov: ch.pov, status: ch.status, synopsis: ch.synopsis, file: ch.file } : null);
}
editorConfig.onCardClick = (c) => showOutline(c.file);

async function refreshWords() {
  if (app.project?.type !== 'romance') return;
  try { app.words = await call('project.words', { dir: app.project.dir }); } catch { /* ignora */ }
  for (const c of app.words?.chapters || []) { const e = app.project.episodes.find((x) => x.file === c.file); if (e) e.words = c.words; }
  app.sidebar.render();
  updateStatus();
}

/** Escaleta: a ficha de todos os capítulos (título, ponto de vista, situação, sinopse). */
async function showOutline(focusFile) {
  if (app.project?.type !== 'romance') return;
  await flushAll();
  await reloadProject();
  const p = app.project;
  const STATUS = [['planejado', 'planejado'], ['rascunho', 'rascunho'], ['revisado', 'revisado']];
  const rows = p.episodes.map((e) => {
    const pov = h('input', { type: 'text', value: e.pov, placeholder: 'quem narra / ponto de vista' });
    const st = h('select', {}, STATUS.map(([v, l]) => h('option', { value: v, selected: (e.status || 'planejado') === v }, l)));
    const syn = h('textarea', { placeholder: 'O que acontece neste capítulo? O que muda? Como termina?' }, e.synopsis);
    return { e, pov, st, syn, tr: h('tr', { id: `ol-${e.n}` }, h('td', { class: 'n' }, String(e.n).padStart(2, '0')),
      h('td', { style: { width: '28%' } }, h('b', {}, e.title), h('div', { class: 'row', style: { marginTop: '4px' } }, st), h('div', { style: { marginTop: '4px' } }, pov)),
      h('td', {}, syn)) };
  });
  const save = async () => {
    for (const r of rows) {
      const f = { pov: r.pov.value.trim(), status: r.st.value, synopsis: r.syn.value.trim() };
      if (f.pov !== r.e.pov || f.status !== (r.e.status || 'planejado') || f.synopsis !== r.e.synopsis) await call('project.updateItem', { dir: p.dir, file: r.e.file, fields: f });
    }
    await reloadProject();
  };
  const m = modal(`Escaleta — ${p.name}`, h('div', { class: 'outline' },
    h('p', { class: 'muted small' }, 'Planeje os capítulos antes de escrever. O Claude usa estas fichas para dizer se o capítulo cumpre o planejado (Ctrl+Shift+N).'),
    h('div', { class: 'table-wrap', style: { maxHeight: '60vh' } }, h('table', {}, h('tbody', {}, rows.map((r) => r.tr)))),
    h('div', { class: 'row end full', style: { marginTop: '12px' } },
      h('button', { onclick: async () => { await save(); const t = await prompt('Novo capítulo', `Capítulo ${p.episodes.length + 1}`); if (t) { await call('project.addEpisode', { dir: p.dir, title: t }); m.close(); showOutline(); } } }, '+ Capítulo'),
      h('button', { onclick: () => m.close() }, 'Cancelar'),
      h('button', { class: 'primary', onclick: async () => { await save(); m.close(); toast('Escaleta salva.'); } }, 'Salvar'))), { wide: true });
  if (focusFile) {
    const r = rows.find((x) => x.e.file === focusFile);
    if (r) setTimeout(() => { r.tr.scrollIntoView({ block: 'center' }); r.syn.focus(); }, 50);
  }
}

async function exportBook(format) {
  if (app.project?.type !== 'romance') return;
  await flushAll();
  try {
    const out = await call('project.exportBook', { dir: app.project.dir, format });
    const r = await saveBytes(`${out.name}${format === 'pdf' ? ' - manuscrito' : ''}.${out.ext}`, out.base64, out.ext, out.mime);
    if (r) toast(`Exportado: ${r.path}`, platform.mode === 'desktop' ? { action: { label: 'Mostrar', run: () => call('shell.show', { path: r.path }) } } : {});
  } catch (e) { toast(`Erro ao exportar: ${e.message}`, { error: true }); }
}

async function setGoal() {
  const g = await prompt('Meta diária', String(app.project.goal || 1000), 'Quantas palavras por dia? (0 desliga a meta)');
  if (g == null) return;
  await call('project.updateMeta', { dir: app.project.dir, goal: Number(g) || 0 });
  await reloadProject(); refreshWords();
}
async function setAuthor() {
  const a = await prompt('Autor', app.project.author || '', 'Nome que aparece na página de rosto e no cabeçalho do manuscrito.');
  if (a == null) return;
  await call('project.updateMeta', { dir: app.project.dir, author: a.trim() });
  await reloadProject();
}
async function updateSummaries() {
  if (app.project?.type !== 'romance') return;
  await flushAll();
  app.claudeStatus = 'Claude resumindo capítulos…'; updateStatus();
  try {
    const r = await call('claude.summarize', { dir: app.project.dir }, (ev) => { if (ev.type === 'progress') { app.claudeStatus = `Claude resumindo ${ev.done + 1}/${ev.total}…`; updateStatus(); } });
    toast(r.total ? `${r.updated} resumo(s) atualizado(s). O Claude usa os resumos quando o livro fica grande demais para ler inteiro.` : 'Os resumos já estão em dia.', { ms: 6000 });
  } catch (e) { toast(e.message, { error: true }); }
  app.claudeStatus = ''; updateStatus();
}

async function adoptFolder() {
  if (platform.mode !== 'desktop') { toast('No modo navegador, crie o projeto pela biblioteca.'); return; }
  const r = await call('dialog.pickFolder');
  if (!r) return;
  const p = await call('project.adopt', { dir: r.path });
  app.project = p;
  if (p.episodes[0]) await openPath(p.episodes[0].path); else if (p.bible) await openPath(p.bible);
  document.body.classList.add('sidebar-open');
  toast(`Pasta aberta como projeto: ${p.episodes.length} roteiro(s).`);
}

function toggleSidebar() {
  if (!app.project) { toast('Abra ou crie um projeto (série) para ver os episódios.'); return; }
  document.body.classList.toggle('sidebar-open');
}

async function saveProjectDraft() {
  if (!app.project) return;
  const label = await prompt('Salvar tratamento', 'Tratamento', 'Rótulo (a data entra automaticamente). Todos os roteiros e a bíblia são copiados para Tratamentos/.');
  if (!label) return;
  await flushAll();
  const r = await call('project.saveDraft', { dir: app.project.dir, label });
  toast(`Tratamento salvo: ${r.name} (${r.files.length} arquivos).`);
}

async function showDrafts() {
  if (!app.project) return;
  await flushAll();
  const drafts = await call('project.drafts', { dir: app.project.dir });
  if (!drafts.length) { toast('Ainda não há tratamentos. Use "Salvar tratamento".'); return; }
  const curFile = fileName(app.doc.path || '');
  const out = h('div', { class: 'draft-out' }, h('p', { class: 'muted' }, 'Escolha um tratamento e um arquivo.'));
  let chosen = null;
  const fileList = h('ul', {});
  const pick = async (d, f) => {
    chosen = { draft: d.name, file: f, text: (await call('project.readDraft', { dir: app.project.dir, draft: d.name, file: f })).text };
    out.replaceChildren(
      h('div', { class: 'row' },
        h('b', {}, f.replace(/\.(fountain|md)$/i, '')), h('span', { class: 'muted small' }, ` em ${d.name}`), h('span', { class: 'grow' }),
        f === curFile && !app.noClaude ? h('button', { onclick: () => compareDraft(chosen) }, 'O que mudou? (Claude)') : null,
        f === curFile ? h('button', { onclick: async () => { m.close(); await saveNow({ snapshot: true }); setDoc(app.view, chosen.text); await saveNow({ snapshot: true }); toast('Versão do tratamento restaurada. A anterior está no histórico (Ctrl+K → Histórico).'); } }, 'Restaurar') : null),
      h('pre', { class: 'preview' }, chosen.text.slice(0, 8000)));
  };
  const m = modal(`Tratamentos — ${app.project.name}`, h('div', { class: 'history' },
    h('div', {}, drafts.map((d) => h('details', { open: d === drafts[0] }, h('summary', {}, d.name),
      h('ul', {}, d.files.filter((f) => f !== 'cena.json').map((f) => h('li', {}, h('button', { class: `file ${f === curFile ? 'cur' : ''}`, onclick: () => pick(d, f) }, f.replace(/\.(fountain|md)$/i, '')))))))),
    out), { wide: true });

  async function compareDraft(c) {
    const box = h('div', { class: 'compare', html: '<p class="muted pulse">Claude comparando as versões…</p>' });
    out.replaceChildren(h('h3', {}, `${c.file.replace(/\.(fountain|md)$/i, '')}: ${c.draft} → agora`), box);
    let md = '';
    try {
      await call('claude.compare', { path: app.doc.path, text: app.view.state.doc.toString(), oldText: c.text, label: c.draft }, (ev) => {
        if (ev.type === 'text') { md += ev.text; box.innerHTML = miniMarkdown(md); }
      });
    } catch (e) { box.textContent = e.message; }
  }
}

async function exportSeason() {
  if (!app.project) return;
  await flushAll();
  try {
    const out = await call('project.exportPdf', { dir: app.project.dir });
    const r = await saveBytes(`${out.name} - temporada.pdf`, out.base64, 'pdf', out.mime);
    if (r) toast(`Exportado: ${r.path}`);
  } catch (e) { toast(`Erro ao exportar: ${e.message}`, { error: true }); }
}

async function newDoc(first = false) {
  await flushAll();
  const d = await call('doc.new', {});
  loadIntoEditor(d);
  if (first) toast('Novo roteiro. Tab alterna os elementos; Ctrl+K mostra todos os comandos.', { ms: 6000 });
}

const autosave = debounce(() => saveNow(), 900);
const autoCloud = debounce(() => pushCloud(), 4000);
const autoStats = debounce(() => { app.stats = null; updateStatus(); }, 500);

function onDocChange() {
  app.save.state = 'dirty';
  autosave();
  autoStats();
  app.panel.onEdit();
  document.body.classList.add('typing');
  clearTimeout(app.typingTimer);
  app.typingTimer = setTimeout(() => document.body.classList.remove('typing'), 1800);
  updateStatus();
}

async function saveNow({ snapshot = false } = {}) {
  if (!app.doc.path) return;
  const text = app.view.state.doc.toString();
  if (text === app.doc.savedText && !snapshot) { app.save.state = 'saved'; updateStatus(); return; }
  app.save.state = 'saving'; updateStatus();
  try {
    const r = await call('doc.save', { path: app.doc.path, text, snapshot });
    app.doc.savedText = text;
    app.doc.mtime = r.mtime;
    if (editorConfig.mode === 'prose') refreshWords();
    app.save = { state: app.view.state.doc.toString() === text ? 'saved' : 'dirty', at: r.savedAt, error: null };
    if (app.settings.cloud.provider !== 'none') { app.cloud.state = 'pending'; autoCloud(); }
  } catch (e) {
    app.save = { state: 'error', at: app.save.at, error: e.message };
    toast(`Erro ao salvar: ${e.message}`, { error: true });
  }
  updateStatus();
}

async function pushCloud() {
  if (app.settings.cloud.provider === 'none' || !app.doc.path) { app.cloud.state = 'off'; updateStatus(); return; }
  app.cloud.state = 'syncing'; updateStatus();
  try {
    const r = await call('cloud.push', { path: app.doc.path, text: app.doc.savedText });
    app.cloud = { state: r.status === 'off' ? 'off' : 'synced', at: r.at || Date.now(), error: null };
    if (r.status === 'conflict') toast(`Outra versão foi salva na nuvem por outro dispositivo. Ela foi guardada como: ${r.conflictPath}`, { ms: 10000 });
  } catch (e) {
    app.cloud = { state: 'error', at: app.cloud.at, error: e.message };
  }
  updateStatus();
}

async function checkCloud() {
  if (app.settings.cloud.provider === 'none' || !app.doc.path) { app.cloud.state = 'off'; return; }
  try {
    const r = await call('cloud.check', { path: app.doc.path, text: app.doc.savedText });
    if (r.status === 'remote-changed') {
      const choice = await confirmBox('Versão mais nova na nuvem',
        `A cópia de "${app.doc.name}" na nuvem foi alterada${r.modified ? ` em ${new Date(r.modified).toLocaleString('pt-BR')}` : ''} e é diferente desta. Qual usar? A outra fica no histórico de versões.`,
        [{ label: 'Manter a deste computador', value: 'local' }, { label: 'Usar a da nuvem', value: 'remote', primary: true }]);
      if (choice === 'remote') {
        await call('doc.save', { path: app.doc.path, text: app.doc.savedText, snapshot: true });
        setDoc(app.view, r.text);
        await saveNow({ snapshot: true });
        await call('cloud.accept', { path: app.doc.path, text: r.text, etag: r.etag });
        app.cloud = { state: 'synced', at: Date.now() };
      } else {
        await pushCloud();
      }
    } else if (r.status === 'absent') { pushCloud(); } else app.cloud = { state: 'synced', at: Date.now() };
  } catch (e) { app.cloud = { state: 'error', at: 0, error: e.message }; }
  updateStatus();
}

async function checkDiskChange() {
  if (!app.doc.path) return;
  const st = await call('doc.statDisk', { path: app.doc.path }).catch(() => null);
  if (!st || st.mtime <= app.doc.mtime + 5) return;
  const d = await call('doc.read', { path: app.doc.path });
  if (d.text === app.view.state.doc.toString()) { app.doc.mtime = d.mtime; return; }
  const unchanged = app.view.state.doc.toString() === app.doc.savedText;
  if (unchanged) { const sel = app.view.state.selection.main.head; setDoc(app.view, d.text); app.doc.savedText = d.text; app.doc.mtime = d.mtime; goTo(app.view, Math.min(sel, d.text.length)); toast('O arquivo foi alterado fora do Cena e foi recarregado.'); }
}

async function flushAll() {
  autosave.cancel();
  await saveNow();
  autoCloud.cancel();
  if (app.cloud.state === 'pending') await pushCloud();
}

// ---------------------------------------------------------------------------
// Barra de revisão das alterações propostas pelo Claude

let lastReviewCount = -1;
function updateReviewBar() {
  if (!app.view) return;
  const n = getSuggestions(app.view.state).length;
  if (n === lastReviewCount) return;
  lastReviewCount = n;
  const bar = $('#review');
  bar.classList.toggle('show', n > 0);
  if (!n) { bar.replaceChildren(); return; }
  bar.replaceChildren(
    h('span', {}, `Claude: ${n} alteraç${n === 1 ? 'ão' : 'ões'}`),
    h('button', { onclick: () => nextSuggestion(app.view), title: 'Ir para a próxima' }, 'Próxima'),
    h('button', { onclick: () => { rejectAll(app.view); app.view.focus(); } }, 'Rejeitar todas'),
    h('button', { class: 'primary', onclick: () => { const k = acceptAll(app.view); app.view.focus(); toast(`${k} alteraç${k === 1 ? 'ão aceita' : 'ões aceitas'}.`, { action: { label: 'Desfazer', run: () => undo(app.view) } }); } }, 'Aceitar todas'));
}

// ---------------------------------------------------------------------------
// Barra de status (discreta, some enquanto se digita)

function proseStatus() {
  const words = countWords(app.view.state.doc.toString());
  const ep = app.project?.episodes.find((e) => e.path === app.doc.path);
  const parts = [`${words.toLocaleString('pt-BR')} palavras`];
  if (ep) parts.push(`cap. ${ep.n}/${app.project.episodes.length}`);
  if (app.words) {
    // total do livro = total salvo + diferença do capítulo em edição
    const saved = app.words.chapters.find((c) => c.file === ep?.file)?.words ?? words;
    const today = Math.max(0, app.words.today + (words - saved));
    parts.push(app.project.goal ? `hoje ${today.toLocaleString('pt-BR')}/${app.project.goal.toLocaleString('pt-BR')}${today >= app.project.goal ? ' ✓' : ''}` : `hoje +${today.toLocaleString('pt-BR')}`);
  }
  return parts.join('  ·  ');
}

function updateStatus() {
  if (!app.view) return;
  if (!app.stats && editorConfig.mode !== 'script') {
    app.stats = { pages: 0, scenes: [], pageStarts: [], plain: true };
    setPageBreaks(app.view, [], false);
  }
  if (!app.stats) {
    try {
      app.stats = stats(app.view.state.doc.toString(), { paper: app.settings.paper, lang: app.settings.lang });
      setPageBreaks(app.view, app.stats.pageStarts, app.stats.hasTitle);
      // mantém a contagem de páginas do episódio atualizada na barra lateral
      const ep = app.project?.episodes.find((e) => e.path === app.doc.path);
      if (ep && ep.pages !== app.stats.pages) { ep.pages = app.stats.pages; app.sidebar.render(); }
    } catch (e) { console.warn(e); app.stats = { pages: 0, scenes: [], pageStarts: [] }; }
  }
  // página em que está o cursor
  const curLine = app.view.state.doc.lineAt(app.view.state.selection.main.head).number - 1;
  let curPage = 0;
  for (const p of app.stats.pageStarts) if (p.line <= curLine) curPage = p.page;
  const sc = currentScene(app.view);
  const saveTxt = { saved: 'salvo', dirty: 'editando', saving: 'salvando…', error: 'erro ao salvar' }[app.save.state];
  const cloudTxt = { off: '', pending: 'nuvem ⋯', syncing: 'nuvem ⟳', synced: 'nuvem ✓', error: 'nuvem ⚠' }[app.cloud.state] || '';
  const parts = [
    editorConfig.mode === 'prose' ? proseStatus()
      : app.stats.plain ? (app.project && app.doc.path === app.project.bible ? (app.project.type === 'romance' ? 'Planejamento' : 'Bíblia da série') : app.project?.characters?.some((c) => c.path === app.doc.path) ? 'Ficha de personagem' : 'texto')
      : curPage ? `pág. ${curPage}/${app.stats.pages}` : `${app.stats.pages} pág.`,
    !app.stats.plain && sc.total ? (sc.index >= 0 ? `cena ${sc.index + 1}/${sc.total}` : `${sc.total} cenas`) : null,
    saveTxt,
    cloudTxt || null,
    app.claudeStatus || null,
  ].filter(Boolean);
  const el = $('#status');
  el.textContent = parts.join('  ·  ');
  el.title = [
    app.save.at ? `Salvo ${timeAgo(app.save.at)} em ${app.doc.path}` : app.doc.path,
    app.cloud.state === 'error' ? `Nuvem: ${app.cloud.error} (tentando de novo)` : app.cloud.at ? `Nuvem sincronizada ${timeAgo(app.cloud.at)}` : 'Nuvem desativada — configure em Configurações',
  ].join('\n');
  el.classList.toggle('warn', app.save.state === 'error' || app.cloud.state === 'error');
}

// ---------------------------------------------------------------------------
// Exportar / importar

const baseName = () => (app.doc.name || 'roteiro').replace(/\.fountain$/i, '');

async function exportAs(format) {
  if (editorConfig.mode !== 'script') {
    if (app.project?.type === 'romance') return exportBook(format === 'pdf' ? 'pdf' : format === 'fdx' ? 'docx' : 'md');
    toast('Este documento é texto; exporte um roteiro ou o livro.'); return;
  }
  await flushAll();
  try {
    const out = await call('export.file', { format, text: app.view.state.doc.toString() });
    const r = await saveBytes(`${baseName()}.${out.ext}`, out.base64, out.ext, out.mime);
    if (r) toast(`Exportado: ${r.path}`, platform.mode === 'desktop' ? { action: { label: 'Mostrar', run: () => call('shell.show', { path: r.path }) } } : {});
  } catch (e) { toast(`Erro ao exportar: ${e.message}`, { error: true }); }
}

async function importFDX() {
  if (platform.mode === 'desktop') {
    const r = await call('dialog.open');
    if (!r) return;
    if (r.fdx) return importFDXText(r.fdx, fileName(r.path));
    return openPath(r.path);
  }
  const f = await pickFile('.fdx,.fountain,.txt');
  if (!f) return;
  if (/\.fdx$/i.test(f.name)) return importFDXText(f.text, f.name);
  await flushAll();
  const d = await call('doc.new', { title: f.name.replace(/\.(fountain|txt)$/i, '') });
  await call('doc.save', { path: d.path, text: f.text });
  loadIntoEditor({ ...d, text: f.text });
}

async function importFDXFromPath(p) {
  const { text } = await call('file.readText', { path: p });
  return importFDXText(text, fileName(p));
}

async function importFDXText(xmlText, name) {
  try {
    const fountain = fromFDX(xmlText);
    await flushAll();
    const d = await call('doc.new', { title: name.replace(/\.fdx$/i, '') });
    await call('doc.save', { path: d.path, text: fountain, snapshot: true });
    loadIntoEditor({ ...d, text: fountain });
    toast(`Importado do Final Draft para ${d.name}`);
  } catch (e) { toast(`Falha ao importar FDX: ${e.message}`, { error: true }); }
}

// ---------------------------------------------------------------------------
// Comandos

function fixAllFormatting() {
  const text = app.view.state.doc.toString();
  const { text: fixed, changes } = fixFormatting(text);
  if (fixed === text) { toast('A formatação já está correta.'); return; }
  app.view.dispatch({ changes: { from: 0, to: text.length, insert: fixed }, userEvent: 'input.format' });
  toast(`${changes.length} ajuste${changes.length !== 1 ? 's' : ''} de formatação.`, { action: { label: 'Desfazer', run: () => undo(app.view) } });
}

async function openLibrary() {
  const list = await call('doc.list');
  const fmt = (f) => h('li', {}, h('button', { class: 'file', onclick: () => { m.close(); openPath(f.path); } },
    h('span', {}, f.name.replace(/\.fountain$/i, '')), h('span', { class: 'muted small' }, timeAgo(f.mtime))));
  const recentPaths = new Set(list.looseRecent.map((r) => r.path));
  const projItem = (p) => h('li', {}, h('button', { class: 'file', onclick: async () => {
    m.close();
    const pj = await call('project.open', { dir: p.dir });
    app.project = pj;
    const last = list.recent.find((r) => isInside(r.path, p.dir));
    await openPath(last ? last.path : pj.episodes[0]?.path || pj.bible);
    document.body.classList.add('sidebar-open');
  } }, h('span', {}, '▤ ', p.name), h('span', { class: 'muted small' }, timeAgo(p.mtime))));
  const m = modal('Abrir', h('div', { class: 'library' },
    list.projects.length ? [h('h3', {}, 'Projetos (séries)'), h('ul', {}, list.projects.map(projItem))] : null,
    list.looseRecent.length ? [h('h3', {}, 'Roteiros recentes'), h('ul', {}, list.looseRecent.map(fmt))] : null,
    h('h3', {}, 'Biblioteca'), h('p', { class: 'muted small path' }, list.library),
    h('ul', {}, list.files.filter((f) => !recentPaths.has(f.path)).map(fmt)),
    h('div', { class: 'row end' },
      h('button', { onclick: () => { m.close(); importFDX(); } }, platform.mode === 'desktop' ? 'Outro arquivo…' : 'Enviar arquivo (.fountain / .fdx)…'),
      platform.mode === 'desktop' ? h('button', { onclick: () => { m.close(); adoptFolder(); } }, 'Abrir pasta como projeto…') : null,
      h('button', { onclick: () => { m.close(); newProject('serie'); } }, 'Nova série'),
      h('button', { onclick: () => { m.close(); newProject('romance'); } }, 'Novo romance'),
      h('button', { class: 'primary', onclick: () => { m.close(); newDoc(); } }, 'Novo roteiro'))));
}

const openDialog = () => openLibrary();

async function renameDoc() {
  const ep = app.project?.episodes.find((e) => e.path === app.doc.path);
  if (ep) {
    const t = await prompt('Renomear episódio', ep.title);
    if (!t || t === ep.title) return;
    await flushAll();
    try { const r = await call('project.renameEpisode', { dir: app.project.dir, file: ep.file, title: t }); await reloadProject(); await openPath(r.path, { silent: true }); } catch (e) { toast(e.message, { error: true }); }
    return;
  }
  if (app.project && app.doc.path === app.project.bible) { toast('A bíblia da série mantém o nome do arquivo.'); return; }
  const name = await prompt('Renomear roteiro', baseName());
  if (!name || name === baseName()) return;
  await flushAll();
  try {
    const r = await call('doc.rename', { path: app.doc.path, name });
    app.doc.path = r.path; app.doc.name = r.name;
    $('#docname').textContent = r.name.replace(/\.fountain$/i, '');
    document.title = `${r.name.replace(/\.fountain$/i, '')} — Cena`;
    pushCloud();
  } catch (e) { toast(e.message, { error: true }); }
}

async function saveCopyAs() {
  await flushAll();
  if (platform.mode === 'desktop') {
    const r = await call('dialog.saveFountain', { name: app.doc.name });
    if (!r) return;
    await call('doc.save', { path: r.path, text: app.view.state.doc.toString() });
    loadIntoEditor(await call('doc.read', { path: r.path }));
    toast(`Agora editando ${r.path}`);
  } else exportAs('fountain');
}

async function showHistory() {
  await saveNow({ snapshot: true });
  const versions = await call('history.list', { path: app.doc.path });
  const preview = h('pre', { class: 'preview' }, 'Escolha uma versão.');
  let chosen = null;
  const restore = h('button', { class: 'primary', disabled: true, onclick: async () => {
    m.close();
    await saveNow({ snapshot: true });
    setDoc(app.view, chosen);
    await saveNow({ snapshot: true });
    toast('Versão restaurada. A anterior continua no histórico.');
  } }, 'Restaurar esta versão');
  const m = modal('Histórico de versões', h('div', { class: 'history' },
    h('ul', {}, versions.map((v) => h('li', {}, h('button', { class: 'file', onclick: async (e) => {
      for (const b of e.currentTarget.closest('ul').querySelectorAll('.file')) b.classList.remove('sel');
      e.currentTarget.classList.add('sel');
      chosen = (await call('history.read', { path: app.doc.path, id: v.id })).text;
      preview.textContent = chosen.slice(0, 6000) + (chosen.length > 6000 ? '\n…' : '');
      restore.disabled = false;
    } }, new Date(v.at).toLocaleString('pt-BR'), h('span', { class: 'muted small' }, ` ${Math.round(v.size / 1024 * 10) / 10} KB`))))),
    preview,
    h('div', { class: 'row end full' }, restore)), { wide: true });
}

function goToScene() {
  const scenes = sceneRanges(app.view);
  if (!scenes.length) { toast('Ainda não há cenas.'); return; }
  palette(scenes.map((s, i) => ({ label: `${i + 1}  ${s.text.replace(/^\./, '')}`, run: () => goTo(app.view, s.from) })), 'Ir para cena…');
}

function toggleFocus() {
  app.focusMode = !app.focusMode;
  document.body.classList.toggle('focus-mode', app.focusMode);
  toast(app.focusMode ? 'Modo foco ativado (Ctrl+Shift+F11 para sair)' : 'Modo foco desativado', { ms: 1600 });
}

function togglePanel(tab, force = false) {
  const open = document.body.classList.contains('panel-open');
  if (open && !force && (!tab || app.panelTab === tab)) { document.body.classList.remove('panel-open'); app.view.focus(); return; }
  document.body.classList.add('panel-open');
  if (tab) { app.panelTab = tab; app.panel.setTab(tab); }
}

function showHelp() {
  const rows = [
    ['Tab / Shift+Tab', 'alterna o elemento: ação → personagem → cena → transição'],
    ['Tab numa linha vazia após a fala', 'insere um parentético ( )'],
    ['Enter', 'segue o fluxo do roteiro (personagem → fala → ação)'],
    ['Shift+Enter', 'quebra de linha simples'],
    ['Ctrl+B / Ctrl+I / Ctrl+U', 'negrito / itálico / sublinhado'],
    ['Ctrl+K', 'todos os comandos'],
    ['Ctrl+\\', 'episódios do projeto (barra lateral)'],
    ['Ctrl+G', 'ir para cena'],
    ['Ctrl+J', 'painel do Claude'],
    ['Ctrl+Shift+L', 'conversar com o Claude'],
    ['Ctrl+Shift+E', 'pedir ao Claude para editar a seleção, a cena ou o capítulo'],
    ['Ctrl+Shift+N', 'notas do Claude sobre esta cena ou este capítulo (o Claude só lê quando você pede)'],
    ['Ctrl+Shift+G', 'revisar o português da cena com o Claude'],
    ['Ctrl+Shift+I', 'corrigir formatação do roteiro'],
    ['Ctrl+F', 'buscar e substituir'],
    ['Ctrl+E', 'exportar PDF'],
    ['Ctrl+,', 'configurações'],
    ['F11 / Ctrl+Shift+F11', 'tela cheia / modo foco'],
  ];
  const syntax = [
    ['INT. CASA - DIA', 'cabeçalho de cena (ou .QUALQUER COISA)'],
    ['NOME', 'personagem (linha em maiúsculas com fala logo abaixo); @Nome força'],
    ['(rindo)', 'parentético'],
    ['CORTA PARA:', 'transição (ou > TEXTO)'],
    ['> TEXTO <', 'centralizado'],
    ['NOME ^', 'diálogo duplo (simultâneo)'],
    ['*itálico*  **negrito**  _sublinhado_', 'ênfase'],
    ['[[nota]]  /* trecho */', 'nota e trecho oculto (não impressos)'],
    ['# Ato  /  = sinopse', 'estrutura (não impressa)'],
    ['===', 'quebra de página'],
  ];
  modal('Atalhos e formato', h('div', { class: 'help' },
    h('table', {}, rows.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, v)))),
    h('h3', {}, 'Fountain — o formato aberto do Cena'),
    h('table', {}, syntax.map(([k, v]) => h('tr', {}, h('td', {}, h('code', {}, k)), h('td', {}, v)))),
    h('p', { class: 'muted small' }, `Cena ${app.info.version} · arquivos .fountain são texto puro e abrem em qualquer editor, no Beat, Highland, Slugline, WriterSolo e outros.`)), { wide: true });
}

const COMMANDS = () => [
  { label: 'Novo roteiro', key: 'Ctrl+N', run: () => newDoc() },
  { label: 'Abrir…', key: 'Ctrl+O', run: openDialog },
  { label: 'Novo projeto: série…', run: () => newProject('serie') },
  { label: 'Novo projeto: romance…', run: () => newProject('romance') },
  { label: 'Claude: notas sobre esta cena / este capítulo', key: 'Ctrl+Shift+N', run: () => { togglePanel('notas', true); app.panel.notesNow(); } },
  ...(app.project?.type === 'romance' ? [
    { label: 'Escaleta (ficha dos capítulos)…', run: () => showOutline() },
    { label: 'Novo personagem (ficha)…', run: () => app.sidebar.addCharacter() },
    { label: 'Claude: este capítulo cumpre o planejado?', run: () => { togglePanel('notas', true); app.panel.analyzeChapter(); } },
    { label: 'Claude: analisar o livro inteiro', run: () => { togglePanel('notas', true); app.panel.analyzeBook(); } },
    { label: 'Claude: atualizar resumos dos capítulos', run: updateSummaries },
    { label: 'Exportar manuscrito (.docx)', run: () => exportBook('docx') },
    { label: 'Exportar manuscrito (PDF)', run: () => exportBook('pdf') },
    { label: 'Exportar livro em Markdown', run: () => exportBook('md') },
    { label: `Meta diária de palavras${app.project.goal ? ` (${app.project.goal})` : ''}…`, run: setGoal },
    { label: `Autor do livro${app.project.author ? ` (${app.project.author})` : ''}…`, run: setAuthor },
  ] : []),
  ...(platform.mode === 'desktop' ? [{ label: 'Abrir pasta como projeto…', run: adoptFolder }] : []),
  ...(app.project ? [
    { label: 'Episódios (barra lateral)', key: 'Ctrl+\\', run: toggleSidebar },
    { label: 'Novo episódio…', run: async () => { const t = await prompt('Novo episódio', `Episódio ${app.project.episodes.length + 1}`); if (!t) return; const r = await call('project.addEpisode', { dir: app.project.dir, title: t }); await reloadProject(); openPath(r.path); } },
    { label: 'Bíblia da série', run: () => app.project.bible && openPath(app.project.bible) },
    ...app.project.episodes.map((e) => ({ label: `Ir para o episódio ${e.n}: ${e.title}`, run: () => openPath(e.path) })),
    { label: 'Claude: analisar a temporada (continuidade e arcos)', run: () => { togglePanel('notas', true); app.panel.analyzeSeries(); } },
    { label: 'Salvar tratamento do projeto…', run: saveProjectDraft },
    { label: 'Tratamentos (comparar e restaurar)…', run: showDrafts },
    { label: 'Exportar PDF da temporada', run: exportSeason },
  ] : []),
  { label: 'Renomear', run: renameDoc },
  { label: 'Salvar cópia como…', key: 'Ctrl+Shift+S', run: saveCopyAs },
  { label: 'Exportar PDF', key: 'Ctrl+E', run: () => exportAs('pdf') },
  { label: 'Exportar Final Draft (.fdx)', run: () => exportAs('fdx') },
  { label: 'Exportar Fountain (.fountain)', run: () => exportAs('fountain') },
  { label: 'Importar Final Draft (.fdx)…', run: importFDX },
  { label: 'Ir para cena…', key: 'Ctrl+G', run: goToScene },
  { label: 'Corrigir formatação do roteiro', key: 'Ctrl+Shift+I', run: fixAllFormatting },
  { label: 'Claude: editar o texto (seleção ou cena)…', key: 'Ctrl+Shift+E', run: () => app.panel.editPrompt('auto') },
  { label: 'Claude: editar o roteiro inteiro…', run: () => app.panel.editPrompt('all') },
  { label: 'Claude: aceitar todas as alterações', run: () => acceptAll(app.view) },
  { label: 'Claude: rejeitar todas as alterações', run: () => rejectAll(app.view) },
  { label: 'Claude: revisar português desta cena', key: 'Ctrl+Shift+G', run: () => app.panel.grammar('scene') },
  { label: 'Claude: revisar português do roteiro inteiro', run: () => app.panel.grammar('all') },
  { label: 'Claude: analisar esta cena', run: () => { togglePanel('notas'); app.panel.analyzeScene(); } },
  { label: 'Claude: análise completa do roteiro', run: () => { togglePanel('notas'); app.panel.analyzeAll(); } },
  { label: 'Claude: listas de produção (decupagem)', run: () => { togglePanel('listas'); app.panel.makeBreakdown(); } },
  { label: 'Claude: plano de filmagem', run: () => togglePanel('plano') },
  { label: 'Claude: conversar sobre o roteiro', key: 'Ctrl+Shift+L', run: () => { document.body.classList.add('panel-open'); app.panel.focusChat(); } },
  { label: 'Painel do Claude', key: 'Ctrl+J', run: () => togglePanel() },
  { label: 'Listas (cenas, personagens, locações)', run: () => togglePanel('listas') },
  { label: 'Buscar e substituir', key: 'Ctrl+F', run: () => openSearchPanel(app.view) },
  { label: 'Histórico de versões', run: showHistory },
  { label: 'Sincronizar com a nuvem agora', run: async () => { await saveNow({ snapshot: true }); await pushCloud(); toast(app.cloud.state === 'synced' ? 'Sincronizado.' : app.cloud.state === 'off' ? 'Nuvem não configurada.' : `Nuvem: ${app.cloud.error}`, { error: app.cloud.state === 'error' }); } },
  { label: 'Modo foco', key: 'Ctrl+Shift+F11', run: toggleFocus },
  ...(platform.mode === 'desktop' ? [{ label: 'Tela cheia', key: 'F11', run: () => call('window.fullscreen') }] : []),
  { label: `Tema: ${{ auto: 'automático', light: 'claro', dark: 'escuro' }[app.settings.theme]} → ${{ auto: 'claro', light: 'escuro', dark: 'automático' }[app.settings.theme]}`, run: () => updateSettings({ theme: { auto: 'light', light: 'dark', dark: 'auto' }[app.settings.theme] }) },
  { label: 'Configurações', key: 'Ctrl+,', run: openSettings },
  { label: 'Atalhos e formato Fountain', key: 'F1', run: showHelp },
];

// Paleta de comandos minimalista
const availableCommands = () => COMMANDS()
  .filter((c) => !(app.noClaude && /^Claude/.test(c.label)))
  .map((c) => (app.noClaude && c.label === 'Painel do Claude' ? { ...c, label: 'Listas (cenas, personagens, locações)' } : c));

function palette(items = availableCommands(), placeholderText = 'Comando…') {
  document.querySelector('.palette-back')?.remove();
  const input = h('input', { type: 'text', placeholder: placeholderText, 'aria-label': 'Comando' });
  const list = h('ul', {});
  const back = h('div', { class: 'palette-back', onmousedown: (e) => { if (e.target === back) close(); } }, h('div', { class: 'palette' }, input, list));
  let sel = 0;
  let filtered = items;
  const norm = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const score = (label, q) => {
    const L = norm(label), Q = norm(q);
    if (!Q) return 1;
    if (L.includes(Q)) return 100 - L.indexOf(Q);
    let i = 0; for (const ch of Q) { i = L.indexOf(ch, i); if (i < 0) return 0; i++; }
    return 1;
  };
  const draw = () => {
    const q = input.value.trim();
    filtered = items.map((c) => ({ c, s: score(c.label, q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.c);
    sel = Math.min(sel, Math.max(0, filtered.length - 1));
    list.replaceChildren(...filtered.map((c, i) => h('li', { class: i === sel ? 'sel' : '', onmousedown: (e) => { e.preventDefault(); pick(c); } }, h('span', {}, c.label), c.key ? h('kbd', {}, c.key) : null)));
    list.children[sel]?.scrollIntoView({ block: 'nearest' });
  };
  const close = () => { back.remove(); app.view.focus(); };
  const pick = (c) => { close(); setTimeout(() => c.run(), 0); };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(filtered.length - 1, sel + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { if (filtered[sel]) pick(filtered[sel]); e.preventDefault(); }
    else if (e.key === 'Escape') { close(); e.preventDefault(); }
  });
  document.body.append(back);
  draw();
  input.focus();
}

// ---------------------------------------------------------------------------
// Configurações

function openSettings() {
  const s = structuredClone(app.settings);
  const sel = (label, path, options) => h('label', { class: 'field' }, h('span', {}, label),
    h('select', { onchange: (e) => set(path, e.target.value) }, options.map(([v, l]) => h('option', { value: v, selected: get(path) === v }, l))));
  const chk = (label, path, hint) => h('label', { class: 'check', title: hint || '' }, h('input', { type: 'checkbox', checked: !!get(path), onchange: (e) => set(path, e.target.checked) }), label);
  const txt = (label, path, attrs = {}) => h('label', { class: 'field' }, h('span', {}, label), h('input', { type: 'text', value: get(path) ?? '', oninput: (e) => set(path, attrs.type === 'number' ? Number(e.target.value) : e.target.value), ...attrs }));
  function get(p) { return p.split('.').reduce((o, k) => o?.[k], s); }
  function set(p, v) { const ks = p.split('.'); let o = s; for (const k of ks.slice(0, -1)) o = o[k]; o[ks.at(-1)] = v; if (p === 'cloud.provider') drawCloud(); if (p === 'claude.provider') drawClaude(); }

  const claudeBox = h('div', {});
  function drawClaude() {
    claudeBox.replaceChildren(...(s.claude.provider === 'api' ? [
      txt('Chave da API da Anthropic', 'claude.apiKey', { type: 'password', placeholder: s.claude.hasApiKey ? '•••••••• (configurada)' : 'sk-ant-…' }),
      h('p', { class: 'muted small' }, 'Crie em console.anthropic.com. Cobrança por uso, separada da assinatura. A chave fica neste computador', platform.mode === 'desktop' ? ', criptografada pelo chaveiro do sistema.' : '.'),
    ] : [
      h('p', { class: 'muted small' }, 'Usa o Claude Code instalado neste computador, com a sua conta Pro ou Max: sem chave e sem cobrança extra, dentro dos limites do seu plano. Para instalar: npm install -g @anthropic-ai/claude-code, depois rode "claude" no terminal e entre com sua conta.'),
      txt('Caminho do Claude Code (opcional)', 'claude.cliPath', { placeholder: 'encontrado automaticamente' }),
    ]));
  }
  drawClaude();
  const cloudBox = h('div', {});
  function drawCloud() {
    const p = s.cloud.provider;
    cloudBox.replaceChildren(...[
      p === 'webdav' ? h('div', {},
        txt('Endereço WebDAV da pasta', 'cloud.webdav.url', { placeholder: 'https://nuvem.exemplo.com/remote.php/dav/files/usuario/Roteiros/' }),
        txt('Usuário', 'cloud.webdav.username'),
        txt('Senha ou senha de aplicativo', 'cloud.webdav.password', { type: 'password', placeholder: s.cloud.webdav.hasPassword ? '•••••••• (guardada)' : '' }),
        h('p', { class: 'muted small' }, 'Funciona com Nextcloud, ownCloud, Box, Koofr, pCloud (WebDAV), 4shared, servidores próprios. Cada salvamento é enviado em segundos; conflitos entre dispositivos nunca apagam texto.')) : null,
      p === 'folder' ? h('div', {},
        h('div', { class: 'row' }, txt('Pasta sincronizada', 'cloud.folder', { placeholder: '~/Dropbox/Roteiros' }),
          platform.mode === 'desktop' ? h('button', { onclick: async () => { const r = await call('dialog.pickFolder'); if (r) { set('cloud.folder', r.path); drawCloud(); } } }, 'Escolher…') : null),
        h('p', { class: 'muted small' }, 'Use a pasta do Dropbox, Google Drive (Insync, rclone mount), OneDrive (onedriver), MEGA ou Syncthing. O Cena grava uma cópia a cada alteração; o cliente da nuvem envia.')) : null,
      p !== 'none' ? h('div', { class: 'row' }, h('button', { onclick: async (e) => {
        e.target.disabled = true;
        try { const r = await call('cloud.test', { cfg: s.cloud }); toast(r.created ? 'Conectado. A pasta remota foi criada.' : 'Conexão funcionando.'); } catch (err) { toast(`Falhou: ${err.message}`, { error: true }); }
        e.target.disabled = false;
      } }, 'Testar conexão')) : null].filter(Boolean));
  }
  drawCloud();

  const body = h('div', { class: 'settings' },
    h('section', {}, h('h3', {}, 'Geral'),
      sel('Idioma do roteiro e do dicionário', 'lang', [['pt-BR', 'Português (Brasil)'], ['en-US', 'English (US)']]),
      sel('Papel', 'paper', [['a4', 'A4'], ['letter', 'Carta (EUA)']]),
      sel('Tema', 'theme', [['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Escuro']]),
      sel('Fonte do PDF', 'font', [['courier-prime', 'Courier Prime'], ['courier', 'Courier']]),
      chk('Numerar cenas no PDF', 'sceneNumbers'), chk('Cabeçalhos de cena em negrito', 'boldScenes')),
    h('section', {}, h('h3', {}, 'Correção'),
      chk('Verificar ortografia', 'spellcheck'),
      chk('Corrigir acentos automaticamente (voce → você)', 'autocorrect.accents'),
      chk('Maiúscula automática no início das frases', 'autocorrect.capitalize'),
      chk('Formatar elementos automaticamente (maiúsculas, cabeçalhos, extensões)', 'autocorrect.elements'),
      chk('Verificação gramatical contínua com LanguageTool', 'languagetool.enabled', 'Envia os parágrafos ao servidor LanguageTool configurado'),
      txt('Servidor LanguageTool', 'languagetool.url', { placeholder: 'http://localhost:8081/v2/check' }),
      h('p', { class: 'muted small' }, 'O servidor público recebe o texto do roteiro. Para manter tudo local: docker run -p 8081:8010 erikvl87/languagetool. Revisões com o Claude estão sempre disponíveis pelo Ctrl+Shift+G.'),
      s.userWords.length ? h('p', { class: 'muted small' }, `Dicionário pessoal: ${s.userWords.length} palavra(s).`) : null),
    app.noClaude ? null : h('section', {}, h('h3', {}, 'Claude'),
      sel('Usar o Claude por', 'claude.provider', [['subscription', 'Minha assinatura (Claude Code)'], ['api', 'Chave da API (cobrança por uso)']]),
      claudeBox,
      sel('Modelo', 'claude.model', DEFAULT_MODEL_LIST),
      chk('Aplicar as edições do Claude direto no texto, sem revisão (Ctrl+Z desfaz)', 'claude.directEdits'),
      h('div', { class: 'row' }, h('button', { onclick: async (e) => {
        e.target.disabled = true; e.target.textContent = 'Testando…';
        try {
          await call('settings.set', { patch: { claude: { provider: s.claude.provider, cliPath: s.claude.cliPath, apiKey: s.claude.apiKey } } });
          const r = await call('claude.check');
          toast(`Claude funcionando (${r.via}).`);
        } catch (err) { toast(err.message, { error: true, ms: 9000 }); }
        e.target.disabled = false; e.target.textContent = 'Testar o Claude';
      } }, 'Testar o Claude'))),
    h('section', {}, h('h3', {}, 'Nuvem'),
      sel('Salvamento automático na nuvem', 'cloud.provider', [['none', 'Desativado (só neste computador)'], ['webdav', 'WebDAV / Nextcloud'], ['folder', 'Pasta sincronizada']]),
      cloudBox),
    h('div', { class: 'row end full' },
      h('button', { onclick: () => m.close() }, 'Cancelar'),
      h('button', { class: 'primary', onclick: async () => {
        const patch = structuredClone(s);
        delete patch.recent; delete patch.userWords;
        await updateSettings(patch);
        m.close();
        if (app.settings.cloud.provider !== 'none') checkCloud(); else { app.cloud.state = 'off'; updateStatus(); }
        toast('Configurações salvas.');
      } }, 'Salvar')));
  const m = modal('Configurações', body, { wide: true });
}

// ---------------------------------------------------------------------------
// Atalhos globais

function claudeOnly(fn) {
  if (app.noClaude) { toast('O Claude fica no computador: os textos chegam lá pela nuvem.'); return; }
  fn();
}

function bindKeys() {
  const map = {
    'ctrl+k': () => palette(), 'ctrl+shift+p': () => palette(),
    'ctrl+n': () => newDoc(), 'ctrl+o': openDialog, 'ctrl+shift+s': saveCopyAs,
    'ctrl+s': async () => { await saveNow({ snapshot: true }); await pushCloud(); toast('Salvo. (O Cena salva sozinho — não precisa de Ctrl+S.)', { ms: 1800 }); },
    'ctrl+e': () => exportAs('pdf'), 'ctrl+g': goToScene, 'ctrl+j': () => togglePanel(),
    'ctrl+shift+l': () => claudeOnly(() => { document.body.classList.add('panel-open'); app.panel.focusChat(); }),
    'ctrl+shift+g': () => claudeOnly(() => app.panel.grammar('scene')), 'ctrl+shift+i': fixAllFormatting,
    'ctrl+shift+e': () => claudeOnly(() => app.panel.editPrompt('auto')),
    'ctrl+shift+n': () => claudeOnly(() => { togglePanel('notas', true); app.panel.notesNow(); }),
    'ctrl+,': openSettings, 'f1': showHelp, 'ctrl+shift+f11': toggleFocus, 'ctrl+\\': toggleSidebar,
    'f11': () => (platform.mode === 'desktop' ? call('window.fullscreen') : document.documentElement.requestFullscreen?.()),
  };
  addEventListener('keydown', (e) => {
    const k = `${e.ctrlKey || e.metaKey ? 'ctrl+' : ''}${e.shiftKey ? 'shift+' : ''}${e.altKey ? 'alt+' : ''}${e.key.toLowerCase()}`;
    const fn = map[k];
    if (fn && !document.querySelector('.modal-back, .palette-back')) { e.preventDefault(); fn(); }
  }, true);
  $('#docname').addEventListener('click', renameDoc);
  $('#hint-k').addEventListener('click', () => palette());
  $('#sidebar-tab').addEventListener('click', toggleSidebar);
  $('#status').addEventListener('click', () => palette());
}

init().catch((e) => { document.body.textContent = `Erro ao iniciar: ${e.message}`; console.error(e); });

// para testes automatizados
window.__cena = app;
