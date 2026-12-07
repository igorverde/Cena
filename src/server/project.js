// Projetos: uma pasta com vários textos da mesma obra, em formatos abertos.
//
// Série (roteiros):                      Romance (prosa):
//   Minha Série/                           Meu Romance/
//     cena.json                              cena.json         ordem e fichas dos capítulos
//     Bíblia da série.md                     Planejamento.md   premissa, mundo, estrutura
//     01 - Piloto.fountain                   Personagens/      uma ficha .md por personagem
//     Tratamentos/  Arquivados/              01 - Título.md    capítulos em Markdown
//                                            Tratamentos/  Arquivados/
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { countWords } from '../core/words.js';

export const MANIFEST = 'cena.json';
export const BIBLE = 'Bíblia da série.md';
export const PLAN = 'Planejamento.md';
export const CHARS = 'Personagens';
const DRAFTS = 'Tratamentos';
const ARCHIVE = 'Arquivados';
export const STATUS = ['planejado', 'rascunho', 'revisado'];

const clean = (s) => String(s || '').replace(/[\\/:*?"<>|\n\r\t]/g, '').replace(/\s+/g, ' ').trim();
const pad = (n) => String(n).padStart(2, '0');
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const today = () => new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

const BIBLE_TEMPLATE = (name) => `# ${name}

Bíblia da série. O Claude lê este documento em toda conversa, análise e edição
do projeto: quanto mais claro, melhores as notas sobre continuidade e arcos.

## Logline

## Tom e regras do mundo

## Personagens

### NOME
Idade, quem é, o que quer, o que esconde. Como fala.

## Arco da temporada

## Episódios
- Ep. 1:
`;

const PLAN_TEMPLATE = (name) => `# ${name}

Planejamento do romance. O Claude lê este documento, as fichas de personagem e a
ficha de cada capítulo para conferir se o texto cumpre o que foi planejado.

## Premissa
Em uma ou duas frases: quem quer o quê, o que impede, o que está em jogo.

## Tema

## Narrador e ponto de vista
Primeira ou terceira pessoa? Um ou vários pontos de vista? Tempo verbal?

## Mundo e época

## Estrutura
- Começo:
- Meio:
- Fim:

## Linha do tempo
`;

const CHARACTER_TEMPLATE = (name) => `# ${name}

- **Idade:**
- **Papel na história:**
- **O que quer:**
- **O que precisa (e não sabe):**
- **O que esconde:**
- **Arco:** como começa → como termina
- **Aparência:**
- **Voz:** como fala, palavras e cacoetes
- **Relações:**

## Notas
`;

const KINDS = {
  serie: {
    key: 'episodios', ext: '.fountain', bible: BIBLE, item: 'Episódio', first: 'Piloto',
    bibleTemplate: BIBLE_TEMPLATE,
    itemTemplate: (project, n, title) => `Title: ${title}\nCredit: ${project} — Episódio ${n}\nAuthor:\nDraft date: ${today()}\n\n`,
  },
  romance: {
    key: 'capitulos', ext: '.md', bible: PLAN, item: 'Capítulo', first: 'Capítulo 1',
    bibleTemplate: PLAN_TEMPLATE,
    itemTemplate: (_project, _n, title) => `# ${title}\n\n`,
  },
};
const kindOf = (m) => KINDS[m.tipo] || KINDS.serie;
export const extOf = (type) => (KINDS[type] || KINDS.serie).ext;

export function isProject(dir) { return fss.existsSync(path.join(dir, MANIFEST)); }

/** Pasta do projeto que contém este arquivo (ou null). */
export function projectOf(file) {
  let dir = path.dirname(path.resolve(file));
  for (let i = 0; i < 4; i++) {
    // a cópia do cena.json dentro de Tratamentos/<rótulo>/ não é um projeto
    if (isProject(dir) && path.basename(path.dirname(dir)) !== DRAFTS) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

async function writeJSON(p, data) {
  const tmp = `${p}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n');
  await fs.rename(tmp, p);
}
async function readManifest(dir) { return JSON.parse(await fs.readFile(path.join(dir, MANIFEST), 'utf8')); }
async function updateManifest(dir, fn) {
  const m = await readManifest(dir);
  fn(m, kindOf(m));
  await writeJSON(path.join(dir, MANIFEST), m);
  return m;
}
const itemsOf = (m) => (m[kindOf(m).key] ||= []);

/** Cria um projeto novo dentro de `parent`. type: 'serie' ou 'romance'. */
export async function createProject(parent, name, { type = 'serie', episodes = 1, author = '' } = {}) {
  const kind = KINDS[type] || KINDS.serie;
  const pname = clean(name) || (type === 'romance' ? 'Novo romance' : 'Nova série');
  let dir = path.join(parent, pname);
  for (let n = 2; fss.existsSync(dir); n++) dir = path.join(parent, `${pname} ${n}`);
  await fs.mkdir(dir, { recursive: true });
  const manifest = { formato: 'cena-projeto', versao: 2, nome: path.basename(dir), tipo: type, biblia: kind.bible, [kind.key]: [], criado: new Date().toISOString() };
  if (type === 'romance') Object.assign(manifest, { autor: author, meta_diaria: 0 });
  await fs.writeFile(path.join(dir, kind.bible), kind.bibleTemplate(manifest.nome));
  await writeJSON(path.join(dir, MANIFEST), manifest);
  if (type === 'romance') await fs.mkdir(path.join(dir, CHARS), { recursive: true });
  for (let i = 1; i <= episodes; i++) await addEpisode(dir, i === 1 ? kind.first : `${kind.item} ${i}`);
  return readProject(dir);
}

/** Transforma uma pasta existente em projeto (não move nem renomeia nada). */
export async function adoptFolder(dir, type) {
  if (isProject(dir)) return readProject(dir);
  const all = await fs.readdir(dir);
  const t = type || (all.some((f) => /\.fountain$/i.test(f)) ? 'serie' : 'romance');
  const kind = KINDS[t];
  const files = all.filter((f) => f.toLowerCase().endsWith(kind.ext) && f !== kind.bible).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  const manifest = { formato: 'cena-projeto', versao: 2, nome: path.basename(dir), tipo: t, biblia: kind.bible, [kind.key]: files.map((f) => ({ arquivo: f, titulo: titleFromFile(f) })), criado: new Date().toISOString() };
  if (!fss.existsSync(path.join(dir, kind.bible))) await fs.writeFile(path.join(dir, kind.bible), kind.bibleTemplate(manifest.nome));
  await writeJSON(path.join(dir, MANIFEST), manifest);
  return readProject(dir);
}

const titleFromFile = (f) => f.replace(/\.(fountain|md)$/i, '').replace(/^\d+\s*[-–.]\s*/, '');

/** Lê o projeto e reconcilia com os arquivos da pasta (arquivos novos entram no fim). */
export async function readProject(dir) {
  const m = await readManifest(dir);
  const kind = kindOf(m);
  const items = itemsOf(m);
  const onDisk = new Set((await fs.readdir(dir)).filter((f) => f.toLowerCase().endsWith(kind.ext) && f !== (m.biblia || kind.bible) && !f.startsWith('.')));
  let changed = false;
  const kept = items.filter((e) => onDisk.has(e.arquivo));
  if (kept.length !== items.length) changed = true;
  for (const f of [...onDisk].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }))) {
    if (!kept.some((e) => e.arquivo === f)) { kept.push({ arquivo: f, titulo: titleFromFile(f) }); changed = true; }
  }
  m[kind.key] = kept;
  if (!m.biblia) { m.biblia = kind.bible; changed = true; }
  if (changed) await writeJSON(path.join(dir, MANIFEST), m);
  const episodes = [];
  for (const [i, e] of kept.entries()) {
    const p = path.join(dir, e.arquivo);
    const st = await fs.stat(p);
    episodes.push({
      n: i + 1, file: e.arquivo, title: e.titulo || titleFromFile(e.arquivo), path: p, mtime: st.mtimeMs,
      synopsis: e.sinopse || '', pov: e.pov || '', status: e.status || '', summary: e.resumo || '', summaryHash: e.resumo_hash || '',
    });
  }
  const characters = [];
  if (m.tipo === 'romance') {
    try {
      for (const f of (await fs.readdir(path.join(dir, CHARS))).filter((x) => /\.md$/i.test(x)).sort((a, b) => a.localeCompare(b, 'pt-BR'))) {
        characters.push({ name: f.replace(/\.md$/i, ''), file: `${CHARS}/${f}`, path: path.join(dir, CHARS, f) });
      }
    } catch { /* sem pasta de personagens */ }
  }
  const biblePath = path.join(dir, m.biblia);
  return {
    dir, name: m.nome || path.basename(dir), type: m.tipo || 'serie',
    author: m.autor || '', goal: Number(m.meta_diaria) || 0,
    bible: fss.existsSync(biblePath) ? biblePath : null,
    episodes, characters,
  };
}

/** Adiciona um episódio/capítulo ao fim do projeto. */
export async function addEpisode(dir, title, fields = {}) {
  const m = await readManifest(dir);
  const kind = kindOf(m);
  const n = itemsOf(m).length + 1;
  const t = clean(title) || `${kind.item} ${n}`;
  let file = `${pad(n)} - ${t}${kind.ext}`;
  for (let k = 2; fss.existsSync(path.join(dir, file)); k++) file = `${pad(n)} - ${t} ${k}${kind.ext}`;
  await fs.writeFile(path.join(dir, file), kind.itemTemplate(m.nome || path.basename(dir), n, t));
  await updateManifest(dir, (mm, kk) => {
    const item = { arquivo: file, titulo: t };
    if (mm.tipo === 'romance') Object.assign(item, { sinopse: fields.synopsis || '', pov: fields.pov || '', status: fields.status || 'planejado' });
    mm[kk.key] = [...(mm[kk.key] || []), item];
  });
  return { file, path: path.join(dir, file), title: t };
}

/** Renomeia o episódio/capítulo (título e arquivo, mantendo o número). */
export async function renameEpisode(dir, file, title) {
  const t = clean(title);
  if (!t) throw new Error('Título inválido.');
  const m = await readManifest(dir);
  const kind = kindOf(m);
  const prefix = (file.match(/^(\d+\s*-\s*)/) || [])[1] || '';
  let next = `${prefix}${t}${kind.ext}`;
  if (next !== file) {
    for (let k = 2; fss.existsSync(path.join(dir, next)); k++) next = `${prefix}${t} ${k}${kind.ext}`;
    await fs.rename(path.join(dir, file), path.join(dir, next));
  }
  if (m.tipo === 'romance') {
    // o título do capítulo também é a primeira linha do arquivo ("# Título")
    const p = path.join(dir, next);
    const txt = await fs.readFile(p, 'utf8');
    if (/^# /.test(txt)) await fs.writeFile(p, txt.replace(/^# .*$/m, `# ${t}`));
  }
  await updateManifest(dir, (mm, kk) => { for (const e of mm[kk.key]) if (e.arquivo === file) { e.arquivo = next; e.titulo = t; } });
  return { file: next, path: path.join(dir, next) };
}

/** Atualiza a ficha do capítulo (sinopse, ponto de vista, situação, resumo). */
export async function updateItem(dir, file, fields) {
  const map = { synopsis: 'sinopse', pov: 'pov', status: 'status', summary: 'resumo', summaryHash: 'resumo_hash' };
  await updateManifest(dir, (m, k) => {
    const e = m[k.key].find((x) => x.arquivo === file);
    if (!e) throw new Error('Capítulo não encontrado.');
    for (const [a, b] of Object.entries(map)) if (fields[a] !== undefined) e[b] = String(fields[a]);
  });
}

/** Dados do projeto: autor e meta diária de palavras. */
export async function updateMeta(dir, { author, goal }) {
  await updateManifest(dir, (m) => {
    if (author !== undefined) m.autor = String(author);
    if (goal !== undefined) m.meta_diaria = Math.max(0, Number(goal) || 0);
  });
}

/** Nova ordem (lista de nomes de arquivo). Os números no nome são refeitos. */
export async function reorder(dir, files) {
  const m = await readManifest(dir);
  const kind = kindOf(m);
  const items = itemsOf(m);
  const byFile = new Map(items.map((e) => [e.arquivo, e]));
  const ordered = files.map((f) => byFile.get(f)).filter(Boolean);
  for (const e of items) if (!ordered.includes(e)) ordered.push(e);
  // renomeia em dois passos para não colidir ("02 - A" ↔ "01 - B")
  const renames = [];
  ordered.forEach((e, i) => {
    const want = `${pad(i + 1)} - ${e.titulo || titleFromFile(e.arquivo)}${kind.ext}`;
    if (/^\d+\s*-\s*/.test(e.arquivo) && want !== e.arquivo) renames.push([e, want]);
  });
  for (const [e] of renames) { const tmp = `.renomeando-${e.arquivo}`; await fs.rename(path.join(dir, e.arquivo), path.join(dir, tmp)); e.__tmp = tmp; }
  const moved = {};
  for (const [e, want] of renames) {
    let target = want;
    for (let k = 2; fss.existsSync(path.join(dir, target)); k++) target = want.replace(kind.ext, ` ${k}${kind.ext}`);
    await fs.rename(path.join(dir, e.__tmp), path.join(dir, target));
    moved[e.arquivo] = target; e.arquivo = target; delete e.__tmp;
  }
  m[kind.key] = ordered;
  await writeJSON(path.join(dir, MANIFEST), m);
  if (m.tipo !== 'romance') {
    // atualiza "— Episódio N" na página de rosto, quando ela segue o modelo do Cena
    for (const [i, e] of ordered.entries()) {
      const p = path.join(dir, e.arquivo);
      const t = await fs.readFile(p, 'utf8');
      const fixed = t.replace(/^(Credit:.*[—-]\s*Episódio\s+)\d+/m, `$1${i + 1}`);
      if (fixed !== t) await fs.writeFile(p, fixed);
    }
  }
  return moved; // nome antigo -> novo
}

/** Retira o item do projeto, movendo o arquivo para Arquivados/. */
export async function archiveEpisode(dir, file) {
  await fs.mkdir(path.join(dir, ARCHIVE), { recursive: true });
  const ext = path.extname(file);
  let dest = path.join(dir, ARCHIVE, file);
  for (let k = 2; fss.existsSync(dest); k++) dest = path.join(dir, ARCHIVE, file.replace(ext, ` ${k}${ext}`));
  await fs.rename(path.join(dir, file), dest);
  await updateManifest(dir, (m, k) => { m[k.key] = m[k.key].filter((e) => e.arquivo !== file); });
  return { archived: dest };
}

/** Cria a ficha de um personagem (romance). */
export async function addCharacter(dir, name) {
  const n = clean(name);
  if (!n) throw new Error('Nome inválido.');
  await fs.mkdir(path.join(dir, CHARS), { recursive: true });
  const p = path.join(dir, CHARS, `${n}.md`);
  if (fss.existsSync(p)) throw new Error('Já existe uma ficha com esse nome.');
  await fs.writeFile(p, CHARACTER_TEMPLATE(n));
  return { name: n, path: p };
}

/** Salva um tratamento: cópia congelada de todos os textos, fichas e do cena.json. */
export async function saveDraft(dir, label) {
  const stamp = new Date().toISOString().slice(0, 10);
  const name = clean(`${stamp} ${clean(label) || 'Tratamento'}`);
  let dest = path.join(dir, DRAFTS, name);
  for (let k = 2; fss.existsSync(dest); k++) dest = path.join(dir, DRAFTS, `${name} ${k}`);
  await fs.mkdir(dest, { recursive: true });
  const proj = await readProject(dir);
  const files = [MANIFEST, ...proj.episodes.map((e) => e.file), ...(proj.bible ? [path.basename(proj.bible)] : []), ...proj.characters.map((c) => c.file)];
  if (proj.characters.length) await fs.mkdir(path.join(dest, CHARS), { recursive: true });
  for (const f of files) await fs.copyFile(path.join(dir, f), path.join(dest, f));
  return { name: path.basename(dest), dir: dest, files };
}

export async function listDrafts(dir) {
  const root = path.join(dir, DRAFTS);
  let names = [];
  try { names = (await fs.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name); } catch { /* nenhum */ }
  const out = [];
  for (const n of names.sort().reverse()) {
    const files = (await fs.readdir(path.join(root, n))).filter((f) => /\.(fountain|md)$/i.test(f));
    try { for (const f of await fs.readdir(path.join(root, n, CHARS))) if (/\.md$/i.test(f)) files.push(`${CHARS}/${f}`); } catch { /* sem fichas */ }
    out.push({ name: n, files });
  }
  return out;
}

export async function readDraftFile(dir, draft, file) {
  const okFile = file && !file.includes('..') && (!file.includes('/') || /^Personagens\/[^/]+$/.test(file));
  if (!draft || draft.includes('/') || draft.includes('..') || !okFile) throw new Error('Caminho inválido.');
  return fs.readFile(path.join(dir, DRAFTS, draft, file), 'utf8');
}

// ---------------------------------------------------------------------------
// Texto de romance

/** Separa "# Título" do corpo do capítulo. */
export function splitChapter(text) {
  const m = text.match(/^# (.*)\n?/);
  return m ? { title: m[1].trim(), body: text.slice(m[0].length) } : { title: '', body: text };
}

export { countWords };

/** Conteúdo do livro para exportação. */
export async function bookContent(dir) {
  const proj = await readProject(dir);
  const chapters = [];
  for (const e of proj.episodes) {
    const { title, body } = splitChapter(await fs.readFile(e.path, 'utf8'));
    chapters.push({ n: e.n, title: title || e.title, body: body.trim() });
  }
  const words = chapters.reduce((n, c) => n + countWords(c.body), 0);
  return { title: proj.name, author: proj.author, chapters, words };
}

// ---------------------------------------------------------------------------
// Contexto para o Claude

const LIMIT_FULL = 600_000; // caracteres (~150 mil tokens): acima disso, usa resumos

/**
 * Contexto da obra: série (bíblia + episódios) ou romance (planejamento, fichas,
 * escaleta e capítulos). O texto em `skipPath` vai à parte, com o conteúdo do editor.
 * `full: false` inclui só bíblia/planejamento, fichas e escaleta.
 */
export async function seriesContext(dir, { skipPath = null, full = true } = {}) {
  const proj = await readProject(dir);
  const skip = path.resolve(skipPath || '');
  const parts = [];
  const romance = proj.type === 'romance';
  const bibleTag = romance ? 'planejamento' : 'biblia_da_serie';
  if (proj.bible && path.resolve(proj.bible) !== skip) parts.push(`<${bibleTag}>\n${await fs.readFile(proj.bible, 'utf8')}\n</${bibleTag}>`);
  else if (proj.bible) parts.push(`<${bibleTag}>(é o documento aberto no editor, enviado à parte)</${bibleTag}>`);
  const current = proj.episodes.find((e) => path.resolve(e.path) === skip);

  if (romance) {
    if (proj.characters.length) {
      const fichas = [];
      for (const c of proj.characters) {
        fichas.push(path.resolve(c.path) === skip ? `<ficha nome="${c.name}">(aberta no editor, enviada à parte)</ficha>` : `<ficha nome="${c.name}">\n${await fs.readFile(c.path, 'utf8')}\n</ficha>`);
      }
      parts.push(`<personagens>\n${fichas.join('\n')}\n</personagens>`);
    }
    parts.push(`<escaleta>\n${proj.episodes.map((e) => `Capítulo ${e.n} — ${e.title} | situação: ${e.status || '-'} | ponto de vista: ${e.pov || '-'} | sinopse: ${e.synopsis || '-'}`).join('\n')}\n</escaleta>`);
  }

  if (full) {
    const texts = [];
    for (const e of proj.episodes) texts.push(e === current ? null : await fs.readFile(e.path, 'utf8'));
    const total = texts.reduce((n, t) => n + (t ? t.length : 0), 0);
    const useSummaries = total > LIMIT_FULL;
    const tag = romance ? 'capitulo' : 'episodio';
    proj.episodes.forEach((e, i) => {
      if (e === current) { parts.push(`<${tag} numero="${e.n}" titulo="${e.title}" atual="sim">(é o texto aberto no editor, enviado à parte)</${tag}>`); return; }
      const summaryOk = e.summary && e.summaryHash === hash(texts[i]);
      if (useSummaries && summaryOk) parts.push(`<${tag} numero="${e.n}" titulo="${e.title}" resumo="sim">\n${e.summary}\n</${tag}>`);
      else parts.push(`<${tag} numero="${e.n}" titulo="${e.title}">\n${texts[i]}\n</${tag}>`);
    });
  }
  const unit = romance ? 'capitulos' : 'episodios';
  const header = `<projeto tipo="${romance ? 'romance' : 'serie'}" nome="${proj.name}" ${unit}="${proj.episodes.length}"${current ? ` ${romance ? 'capitulo_atual' : 'episodio_atual'}="${current.n}"` : ''}>`;
  return `${header}\n${parts.join('\n\n')}\n</projeto>`;
}

/** Capítulos cujo resumo está ausente ou desatualizado. */
export async function staleSummaries(dir) {
  const proj = await readProject(dir);
  const out = [];
  for (const e of proj.episodes) {
    const text = await fs.readFile(e.path, 'utf8');
    if (countWords(text) < 30) continue;
    if (!e.summary || e.summaryHash !== hash(text)) out.push({ ...e, text, hash: hash(text) });
  }
  return out;
}

/** Junta a temporada num só Fountain (cada episódio começa numa página nova). */
export async function seasonFountain(dir) {
  const proj = await readProject(dir);
  const out = [`Title: ${proj.name}`, 'Credit: Temporada completa', ''];
  for (const [i, e] of proj.episodes.entries()) {
    let t = await fs.readFile(e.path, 'utf8');
    // remove a página de título do episódio
    const lines = t.split('\n');
    if (/^[A-Za-zÀ-ÿ ]+:/.test(lines[0] || '')) { let k = 0; while (k < lines.length && lines[k].trim() !== '') k++; t = lines.slice(k).join('\n'); }
    if (i) out.push('===', '');
    out.push(`> **EPISÓDIO ${e.n}** <`, `> ${e.title.toUpperCase()} <`, '', t.trim(), '');
  }
  return out.join('\n');
}
