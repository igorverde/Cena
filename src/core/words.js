// Contagem de palavras de prosa (ignora títulos Markdown, notas e marcações).
export function countWords(text) {
  const t = text.replace(/^#{1,6}\s.*$/gm, ' ').replace(/\[\[[\s\S]*?\]\]/g, ' ').replace(/[*_`>#—–-]/g, ' ');
  const m = t.match(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu);
  return m ? m.length : 0;
}
