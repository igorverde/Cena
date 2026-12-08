// Exportação de romance no formato de manuscrito (o que editoras e agentes pedem):
// página de rosto com autor e contagem de palavras; texto em 12 pt, espaço duplo,
// recuo na primeira linha; cada capítulo começa numa página nova, um terço abaixo;
// cabeçalho com sobrenome / título / página.
import PDFDocument from 'pdfkit';
import {
  Document, Packer, Paragraph, TextRun, Header, PageNumber, AlignmentType, LineRuleType, PageBreak,
} from 'docx';

/** Divide o corpo em parágrafos (separados por linha em branco) com trechos em itálico/negrito. */
export function paragraphs(body) {
  return body.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
    .map((p) => {
      if (/^(\*\s*){3}$|^#$|^\*\*\*$|^---$/.test(p)) return { scene: true }; // quebra de cena
      if (/^#{1,6}\s/.test(p)) return { heading: p.replace(/^#+\s*/, '') };
      return { runs: inlineRuns(p.replace(/\[\[[\s\S]*?\]\]/g, '').replace(/\s*\n\s*/g, ' ')) };
    })
    .filter((p) => !p.runs || p.runs.some((r) => r.text.trim()));
}

function inlineRuns(text) {
  const runs = [];
  const re = /(\*\*\*|\*\*|\*|_)(\S(?:[\s\S]*?\S)?)\1/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index) });
    const k = m[1];
    runs.push({ text: m[2], bold: k === '**' || k === '***', italics: k === '*' || k === '***' || k === '_' });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last) });
  return runs.map((r) => ({ ...r, text: r.text.replace(/\\([*_])/g, '$1') }));
}

const roundWords = (n) => (n < 1000 ? Math.max(100, Math.round(n / 100) * 100) : Math.round(n / 1000) * 1000);
const surname = (author) => (author || '').trim().split(/\s+/).pop() || '';
const chapterLabel = (c) => `Capítulo ${c.n}`;

/** .docx: Times New Roman 12, espaço duplo, margens de 2,5 cm. */
export async function toDOCX(book) {
  const FONT = 'Times New Roman';
  const SIZE = 24; // meio-pontos
  const run = (r) => new TextRun({ text: r.text, bold: r.bold, italics: r.italics, font: FONT, size: SIZE });
  const doubleSpaced = { line: 480, lineRule: LineRuleType.AUTO };
  const children = [];

  // página de rosto
  children.push(
    new Paragraph({ children: [run({ text: book.author || '' })] }),
    new Paragraph({ alignment: AlignmentType.RIGHT, children: [run({ text: `cerca de ${roundWords(book.words).toLocaleString('pt-BR')} palavras` })] }),
    ...Array.from({ length: 14 }, () => new Paragraph({ children: [] })),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [run({ text: book.title.toUpperCase(), bold: true })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [run({ text: book.author ? `de ${book.author}` : '' })] }),
  );

  for (const c of book.chapters) {
    children.push(new Paragraph({ children: [new PageBreak()] }));
    for (let i = 0; i < 8; i++) children.push(new Paragraph({ spacing: doubleSpaced, children: [] }));
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: doubleSpaced, children: [run({ text: chapterLabel(c).toUpperCase() })] }));
    if (c.title && c.title !== chapterLabel(c)) children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: doubleSpaced, children: [run({ text: c.title })] }));
    children.push(new Paragraph({ spacing: doubleSpaced, children: [] }));
    let first = true;
    for (const p of paragraphs(c.body)) {
      if (p.scene) { children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: doubleSpaced, children: [run({ text: '#' })] })); first = true; continue; }
      if (p.heading) { children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: doubleSpaced, children: [run({ text: p.heading, bold: true })] })); first = true; continue; }
      children.push(new Paragraph({ spacing: doubleSpaced, indent: first ? undefined : { firstLine: 720 }, children: p.runs.map(run) }));
      first = false;
    }
  }

  const header = new Header({
    children: [new Paragraph({
      alignment: AlignmentType.RIGHT,
      children: [new TextRun({ font: FONT, size: SIZE, children: [`${surname(book.author)} / ${book.title.toUpperCase()} / `, PageNumber.CURRENT] })],
    })],
  });
  const doc = new Document({
    creator: 'Cena', title: book.title, description: 'Manuscrito exportado pelo Cena',
    styles: { default: { document: { run: { font: FONT, size: SIZE } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1418, bottom: 1418, left: 1418, right: 1418, header: 708 }, pageNumbers: { start: 0 } }, titlePage: true },
      headers: { default: header, first: new Header({ children: [] }) },
      children,
    }],
  });
  if (typeof window !== 'undefined') return Buffer.from(await (await Packer.toBlob(doc)).arrayBuffer());
  return Packer.toBuffer(doc);
}

/** PDF do manuscrito (A4), com as fontes Times embutidas no leitor de PDF. */
export async function toManuscriptPDF(book) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 85, bottom: 85, left: 85, right: 85 }, autoFirstPage: false, bufferPages: true, info: { Title: book.title, Author: book.author || '', Creator: 'Cena' } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((r) => doc.on('end', () => r(Buffer.concat(chunks))));
  const F = { R: 'Times-Roman', B: 'Times-Bold', I: 'Times-Italic', BI: 'Times-BoldItalic' };
  const SIZE = 12;
  const GAP = SIZE; // espaço duplo
  const W = () => doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const L = () => doc.page.margins.left;

  // página de rosto
  doc.addPage();
  doc.font(F.R).fontSize(SIZE).text(book.author || '', L(), 85);
  doc.text(`cerca de ${roundWords(book.words).toLocaleString('pt-BR')} palavras`, L(), 85, { width: W(), align: 'right' });
  doc.font(F.B).text(book.title.toUpperCase(), L(), doc.page.height * 0.42, { width: W(), align: 'center' });
  if (book.author) doc.font(F.R).text(`de ${book.author}`, { width: W(), align: 'center' });

  const writeRuns = (runs, opts) => {
    runs.forEach((r, i) => {
      doc.font(r.bold && r.italics ? F.BI : r.bold ? F.B : r.italics ? F.I : F.R);
      doc.text(r.text, { ...opts, continued: i < runs.length - 1 });
    });
  };

  for (const c of book.chapters) {
    doc.addPage();
    doc.y = doc.page.height / 3;
    doc.font(F.R).fontSize(SIZE).text(chapterLabel(c).toUpperCase(), L(), doc.y, { width: W(), align: 'center', lineGap: GAP });
    if (c.title && c.title !== chapterLabel(c)) doc.text(c.title, { width: W(), align: 'center', lineGap: GAP });
    doc.moveDown(1);
    let first = true;
    for (const p of paragraphs(c.body)) {
      if (p.scene) { doc.font(F.R).text('#', L(), doc.y, { width: W(), align: 'center', lineGap: GAP }); first = true; continue; }
      if (p.heading) { doc.font(F.B).text(p.heading, L(), doc.y, { width: W(), align: 'center', lineGap: GAP }); first = true; continue; }
      doc.x = L();
      writeRuns(p.runs, { width: W(), lineGap: GAP, indent: first ? 0 : 36, align: 'left' });
      first = false;
    }
  }

  // cabeçalho com sobrenome / título / página (a partir da primeira página do texto)
  const range = doc.bufferedPageRange();
  for (let i = 1; i < range.count; i++) {
    doc.switchToPage(i);
    const t = `${surname(book.author)} / ${book.title.toUpperCase()} / ${i}`;
    doc.font(F.R).fontSize(SIZE).text(t, L(), 45, { width: W(), align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}
