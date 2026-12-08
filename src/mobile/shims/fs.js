// node:fs → só o que o Cena usa de síncrono
import { promises, existsSync, readFileSync } from '../vfs.js';
export default { promises, existsSync, readFileSync };
export { promises, existsSync, readFileSync };
