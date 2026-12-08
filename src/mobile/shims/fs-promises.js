// node:fs/promises → sistema de arquivos do app
import { promises } from '../vfs.js';
export default promises;
export const { readFile, writeFile, mkdir, readdir, stat, rename, copyFile, unlink } = promises;
