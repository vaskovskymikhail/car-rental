import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import connectPg from 'connect-pg-simple';
import helmet from 'helmet';
import config from './config/index.js';
import { pool } from './db/pool.js';
import routes from './routes/index.js';
import { csrf, flash, errorHandler } from './middleware/security.js';
import { helpers } from './views/helpers.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const PgStore = connectPg(session);

export function createApp() {
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(dir, 'views'));
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      directives: { 'default-src': ["'self'"], 'img-src': ["'self'", 'data:'], 'script-src': ["'self'"],
        'style-src': ["'self'"], 'upgrade-insecure-requests': null },
    },
  }));
  app.use('/static', express.static(path.join(dir, '../public'), { maxAge: '1h' }));
  app.use('/static/vendor', express.static(path.join(dir, '../node_modules/chart.js/dist')));
  app.use(express.urlencoded({ extended: true, limit: '100kb' }));
  app.use(express.json({ limit: '100kb' }));

  app.use(session({
    store: new PgStore({ pool, tableName: 'session', pruneSessionInterval: 900 }),
    name: 'carrental.sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: !!config.https.key, maxAge: 2 * 3600 * 1000 },
  }));

  app.use((req, res, next) => { Object.assign(res.locals, helpers); next(); });
  app.use(flash);
  app.use(csrf);
  app.use(routes);
  app.use((req, res) => res.status(404).render('pages/error', { title: 'Не найдено', status: 404, message: 'Страница не найдена' }));
  app.use(errorHandler);
  return app;
}
