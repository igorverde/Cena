// No tablet o Cena roda sem o Claude: os recursos do Claude ficam no computador.
export const DEFAULT_MODEL = 'claude-opus-5-5';
export class ClaudeError extends Error { constructor(m, c) { super(m); this.code = c; } }
const off = async () => { throw new ClaudeError('O Claude não está disponível no tablet. Use os recursos do Claude no computador; os textos chegam lá pela nuvem.', 'unavailable'); };
export const check = off, analyze = off, grammar = off, breakdown = off, schedule = off, chat = off, edit = off, compare = off, chapterCheck = off, summarize = off;
