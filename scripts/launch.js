import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const fail = (text) => { console.error(`\n[ОШИБКА] ${text}`); process.exit(1); };
const openBrowser = (url) => spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();

if (!fs.existsSync('node_modules/express') || !fs.existsSync('node_modules/pg')) {
  console.log('Установка пакетов npm...');
  if (spawnSync('npm install', { stdio: 'inherit', shell: true }).status !== 0) fail('Не удалось выполнить npm install.');
}

if (!fs.existsSync('.env')) {
  const text = fs.readFileSync('.env.example', 'utf8')
    .replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${crypto.randomBytes(32).toString('hex')}`)
    .replace(/^ENCRYPTION_KEY=.*$/m, `ENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}`);
  fs.writeFileSync('.env', text);
  spawn('notepad', ['.env'], { stdio: 'ignore', detached: true }).unref();
  fail('Создан файл .env. Укажите в нем пароль PostgreSQL (PGPASSWORD), сохраните и запустите start.bat снова.');
}

const { default: config } = await import('../src/config/index.js');
const { default: pg } = await import('pg');
let ready = false;
const db = new pg.Client(config.db);
try {
  await db.connect();
  ready = (await db.query("SELECT to_regclass('public.users') IS NOT NULL AS ok")).rows[0].ok;
} catch (e) {
  if (e.code === '28P01') fail('Неверный пароль PostgreSQL. Исправьте PGPASSWORD в файле .env.');
  if (e.code === 'ECONNREFUSED') fail('PostgreSQL не запущен. Откройте «Службы» (services.msc) и запустите службу postgresql.');
  if (e.code !== '3D000') fail(`Нет подключения к PostgreSQL: ${e.message}`); // 3D000 — БД еще не создана
} finally {
  await db.end().catch(() => {});
}
if (!ready) {
  console.log('Первый запуск: создание базы данных...');
  if (spawnSync(process.execPath, ['src/db/init.js'], { stdio: 'inherit' }).status !== 0) fail('Не удалось создать базу данных.');
}

const secure = config.https.key && config.https.cert;
if (secure) {
  if (!fs.existsSync(config.https.key) || !fs.existsSync(config.https.cert)) {
    fail('Не найден сертификат HTTPS. Создайте его командой из README.md или очистите HTTPS_KEY и HTTPS_CERT в .env.');
  }
  tls.setDefaultCACertificates([...tls.getCACertificates(), fs.readFileSync(config.https.cert, 'utf8')]);
}
const port = secure ? config.https.port : config.port;
const url = `${secure ? 'https' : 'http'}://localhost:${port}`;
const probe = () => fetch(url).then((r) => r.text()).catch(() => null);
const running = await probe();
// В Windows перед выходом нужно дождаться закрытия соединения.
if (running !== null) await new Promise((r) => setTimeout(r, 500));
if (running?.includes('АвтоПрокат')) {
  console.log(`Приложение уже запущено: ${url}`);
  openBrowser(url);
  process.exit(0);
}
if (running !== null) fail(`Порт ${port} занят другой программой. Измените ${secure ? 'HTTPS_PORT' : 'PORT'} в файле .env.`);

const server = spawn(process.execPath, ['src/server.js'], { stdio: ['inherit', 'pipe', 'inherit'] });
let opened = false;
server.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  if (!opened && chunk.toString().includes('запущен')) {
    opened = true;
    console.log('Для остановки закройте это окно или нажмите Ctrl+C.');
    openBrowser(url);
  }
});
server.on('exit', (code) => process.exit(code ?? 0));
