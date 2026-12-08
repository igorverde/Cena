// Globais do Node que o código compartilhado espera encontrar
import { Buffer } from 'buffer';
export { Buffer };
export const process = globalThis.process || { env: {}, pid: 1, platform: 'android', cwd: () => '/', versions: {}, nextTick: (f, ...a) => Promise.resolve().then(() => f(...a)) };
