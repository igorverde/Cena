// createRequire().resolve → arquivos embutidos no app (dicionários e fontes)
const MAP = {
  'dictionary-pt': '/assets/dict/dictionary-pt/index.js',
  'dictionary-en': '/assets/dict/dictionary-en/index.js',
  '@fontsource/courier-prime/package.json': '/assets/fontsource/package.json',
};
export function createRequire() {
  return { resolve(name) { if (MAP[name]) return MAP[name]; throw new Error(`Módulo indisponível no tablet: ${name}`); } };
}
export default { createRequire };
