import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import config from '../config/index.js';
import { BusinessError } from './errors.js';

const run = promisify(execFile);
export const BACKUP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../backups');
const NAME_RE = /^carrental_\d{8}_\d{6}\.dump$/;

const bin = (name) => (config.pgBin ? path.join(config.pgBin, name) : name);
const env = () => ({ ...process.env, PGPASSWORD: config.db.password });
const connArgs = () => ['-h', config.db.host, '-p', String(config.db.port), '-U', config.db.user];

function safePath(name) {
  if (!NAME_RE.test(name)) throw new BusinessError('Недопустимое имя файла резервной копии');
  return path.join(BACKUP_DIR, name);
}

export const BackupService = {
  async create() {
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    const name = `carrental_${ts}.dump`;
    await run(bin('pg_dump'), [...connArgs(), '-F', 'c', '-f', path.join(BACKUP_DIR, name), config.db.database], { env: env() });
    return name;
  },

  async list() {
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    const files = (await fs.readdir(BACKUP_DIR)).filter((f) => NAME_RE.test(f));
    const items = await Promise.all(files.map(async (f) => {
      const st = await fs.stat(path.join(BACKUP_DIR, f));
      return { name: f, size: st.size, created: st.mtime };
    }));
    return items.sort((a, b) => b.created - a.created);
  },

  filePath: safePath,

  async restore(name) {
    const file = safePath(name);
    await fs.access(file);
    await run(bin('pg_restore'), [...connArgs(), '--clean', '--if-exists', '--single-transaction', '-d', config.db.database, file], { env: env() });
  },

  async remove(name) { await fs.unlink(safePath(name)); },

  /** Удаляет старые копии, оставляя последние keep штук */
  async rotate(keep = 10) {
    const items = await this.list();
    for (const it of items.slice(keep)) await fs.unlink(path.join(BACKUP_DIR, it.name));
  },
};
