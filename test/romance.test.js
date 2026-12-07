import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackend } from '../src/server/backend.js';
import * as proj from '../src/server/project.js';
import { countWords } from '../src/core/words.js';
import { paragraphs } from '../src/core/manuscript.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cena-rom-'));
const be = createBackend({ dirs: { config: path.join(tmp, 'cfg'), data: path.join(tmp, 'data'), library: path.join(tmp, 'Roteiros') } });
const call = (n, a) => be.call(n, a);

test('romance: estrutura, capítulos, fichas e escaleta', async () => {
  const p = await call('project.create', { name: 'A Casa das Marés', type: 'romance', author: 'Fulana de Tal' });
  assert.equal(p.type, 'romance');
  assert.equal(path.basename(p.bible), 'Planejamento.md');
  assert.equal(p.episodes[0].file, '01 - Capítulo 1.md');
  assert.equal(fs.readFileSync(p.episodes[0].path, 'utf8'), '# Capítulo 1\n\n');
  assert.ok(fs.existsSync(path.join(p.dir, 'Personagens')));
  const manifest = JSON.parse(fs.readFileSync(path.join(p.dir, 'cena.json'), 'utf8'));
  assert.equal(manifest.tipo, 'romance');
  assert.equal(manifest.capitulos[0].status, 'planejado');
  assert.equal(manifest.autor, 'Fulana de Tal');

  const c = await call('project.addCharacter', { dir: p.dir, name: 'Marta Silva' });
  assert.match(fs.readFileSync(c.path, 'utf8'), /O que quer/);
  await assert.rejects(call('project.addCharacter', { dir: p.dir, name: 'Marta Silva' }), /Já existe/);

  await call('project.updateItem', { dir: p.dir, file: '01 - Capítulo 1.md', fields: { synopsis: 'Marta volta à casa.', pov: 'Marta', status: 'rascunho' } });
  const e2 = await call('project.addEpisode', { dir: p.dir, title: 'A Carta' });
  fs.writeFileSync(p.episodes[0].path, '# Capítulo 1\n\nMarta entrou na casa. Marta Silva tinha 58 anos.\n\n— Quem está aí? — perguntou.\n');
  fs.writeFileSync(e2.path, '# A Carta\n\nA carta estava no forno.\n');
  const r = await call('project.renameEpisode', { dir: p.dir, file: e2.file, title: 'O Forno' });
  assert.equal(r.file, '02 - O Forno.md');
  assert.match(fs.readFileSync(r.path, 'utf8'), /^# O Forno\n/);

  const pj = await call('project.open', { dir: p.dir });
  assert.deepEqual(pj.episodes.map((e) => [e.file, e.status, e.synopsis]), [['01 - Capítulo 1.md', 'rascunho', 'Marta volta à casa.'], ['02 - O Forno.md', 'planejado', '']]);
  assert.equal(pj.characters[0].name, 'Marta Silva');
  assert.equal(pj.episodes[0].words, 13);
  assert.equal(pj.words, 18);

  const m = await call('project.mentions', { dir: p.dir });
  assert.equal(m.chapters[0].mentions['Marta Silva'], 2);
  assert.equal(m.chapters[1].mentions['Marta Silva'], 0);

  // o planejamento e as fichas não viram capítulos
  assert.equal(pj.episodes.length, 2);

  const ctx = await proj.seriesContext(p.dir, { skipPath: pj.episodes[0].path });
  assert.match(ctx, /<projeto tipo="romance" nome="A Casa das Marés" capitulos="2" capitulo_atual="1">/);
  assert.match(ctx, /<planejamento>/);
  assert.match(ctx, /<ficha nome="Marta Silva">/);
  assert.match(ctx, /Capítulo 1 — Capítulo 1 \| situação: rascunho \| ponto de vista: Marta \| sinopse: Marta volta à casa\./);
  assert.match(ctx, /<capitulo numero="2" titulo="O Forno">\n# O Forno\n\nA carta estava no forno/);

  const d = await call('project.saveDraft', { dir: p.dir, label: 'Primeira versão' });
  assert.ok(d.files.includes('Personagens/Marta Silva.md'));
  const drafts = await call('project.drafts', { dir: p.dir });
  assert.ok(drafts[0].files.includes('Personagens/Marta Silva.md'));
  assert.match((await call('project.readDraft', { dir: p.dir, draft: d.name, file: 'Personagens/Marta Silva.md' })).text, /# Marta Silva/);
  await assert.rejects(call('project.readDraft', { dir: p.dir, draft: d.name, file: 'Personagens/../cena.json' }));

  for (const f of ['docx', 'pdf', 'md']) {
    const out = await call('project.exportBook', { dir: p.dir, format: f });
    const buf = Buffer.from(out.base64, 'base64');
    if (f === 'docx') assert.equal(buf.subarray(0, 2).toString(), 'PK');
    if (f === 'pdf') assert.equal(buf.subarray(0, 4).toString(), '%PDF');
    if (f === 'md') assert.match(buf.toString(), /## Capítulo 2 — O Forno\n\nA carta estava no forno\./);
  }
  const w = await call('project.words', { dir: p.dir });
  assert.equal(w.words, 18);
  assert.equal(w.today, 18); // escritas desde que o projeto foi criado hoje
});

test('palavras e parágrafos do manuscrito', () => {
  assert.equal(countWords('# Título\n\n— Vai fechar? — perguntou ela. [[nota interna]] *Nunca* d’ela.'), 6);
  const ps = paragraphs('Primeiro *itálico*.\n\n* * *\n\nSegundo\ncontinua na mesma.\n\n[[só nota]]');
  assert.equal(ps.length, 3);
  assert.equal(ps[0].runs[1].italics, true);
  assert.ok(ps[1].scene);
  assert.equal(ps[2].runs[0].text, 'Segundo continua na mesma.');
});

test('Claude no romance: conferência do capítulo recebe planejamento, fichas e escaleta', async () => {
  const fake = path.join(tmp, 'claude');
  const log = path.join(tmp, 'stdin.txt');
  fs.writeFileSync(fake, `#!/usr/bin/env node
let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{ require('fs').writeFileSync(${JSON.stringify(log)}, s);
const data={summary:'ok',notes:[]}; process.stdout.write(JSON.stringify({type:'result',subtype:'success',is_error:false,result:JSON.stringify(data),structured_output:data})+'\\n'); });`, { mode: 0o755 });
  await call('settings.set', { patch: { claude: { provider: 'subscription', cliPath: fake } } });
  const p = await call('project.create', { name: 'Livro B', type: 'romance' });
  await call('project.addCharacter', { dir: p.dir, name: 'Lucas' });
  await call('project.updateItem', { dir: p.dir, file: p.episodes[0].file, fields: { synopsis: 'Lucas acha a carta.' } });
  await call('claude.chapterCheck', { path: p.episodes[0].path, text: '# Capítulo 1\n\nLucas abriu o forno.\n' });
  const sent = fs.readFileSync(log, 'utf8');
  assert.match(sent, /<roteiro episodio_atual="sim">\n# Capítulo 1/);
  assert.match(sent, /<ficha nome="Lucas">/);
  assert.match(sent, /sinopse: Lucas acha a carta\./);
  assert.match(sent, /marcado como atual na escaleta/);
});
