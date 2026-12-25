import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import config from './config/index.js';
import { createApp } from './app.js';
import { BookingService } from './services/bookingService.js';
import { BackupService } from './services/backupService.js';

const app = createApp();

if (config.https.key && config.https.cert) {
  // основной сервер работает по HTTPS, HTTP-порт только перенаправляет на него
  const tls = { key: fs.readFileSync(config.https.key), cert: fs.readFileSync(config.https.cert), minVersion: 'TLSv1.2' };
  https.createServer(tls, app).listen(config.https.port, () => {
    console.log(`АвтоПрокат запущен: https://localhost:${config.https.port}`);
  });
  http.createServer((req, res) => {
    const host = (req.headers.host || 'localhost').replace(/:\d+$/, '');
    res.writeHead(307, { Location: `https://${host}:${config.https.port}${req.url}` }).end();
  }).listen(config.port);
} else {
  http.createServer(app).listen(config.port, () => {
    console.log(`АвтоПрокат запущен: http://localhost:${config.port}`);
  });
}

// аннулирование просроченных броней — каждые 10 минут
const expire = () => BookingService.expireOutdated()
  .then((ids) => ids.length && console.log(`Аннулированы брони: ${ids.join(', ')}`))
  .catch((e) => console.error('Ошибка аннулирования броней:', e.message));
expire();
setInterval(expire, 10 * 60 * 1000);

// автоматическая резервная копия раз в сутки
setInterval(() => BackupService.create().then(() => BackupService.rotate(10))
  .catch((e) => console.error('Ошибка резервного копирования:', e.message)), 24 * 3600 * 1000);
