import crypto from 'node:crypto';
import { BusinessError } from '../services/errors.js';

/** Разрешает доступ только пользователям с перечисленными ролями */
export const requireRole = (...roles) => (req, res, next) => {
  if (!req.session.user) {
    req.session.returnTo = req.originalUrl;
    return res.redirect('/login');
  }
  if (roles.length && !roles.includes(req.session.user.role)) {
    return next(new BusinessError('Недостаточно прав для выполнения операции', 403));
  }
  return next();
};

/** Синхронизирующий токен CSRF: выдается в сессии и проверяется во всех изменяющих запросах */
export function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrf = req.session.csrf;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const token = req.body?._csrf || req.get('x-csrf-token') || req.query._csrf;
  const a = Buffer.from(String(token || ''));
  const b = Buffer.from(req.session.csrf);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return next(new BusinessError('Сессия устарела. Обновите страницу и повторите действие', 403));
  }
  return next();
}

/** Однократные сообщения пользователю после перенаправления */
export function flash(req, res, next) {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  req.flash = (type, text) => { req.session.flash = { type, text }; };
  res.locals.user = req.session.user || null;
  res.locals.path = req.path;
  next();
}

export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * Ошибка бизнес-логики на форме: возвращаем пользователя на ту же страницу с сообщением.
 * Прочие ошибки показываются на странице ошибки.
 */
export function errorHandler(err, req, res, _next) {
  const isBusiness = err instanceof BusinessError || err.code === '23P01' || err.code === '23505';
  let message = err.message;
  if (err.code === '23P01') message = 'Автомобиль уже забронирован на выбранный период';
  if (err.code === '23505') message = 'Запись с такими данными уже существует';
  if (err.code === 'LIMIT_FILE_SIZE') message = 'Размер файла не должен превышать 2 МБ';
  const status = isBusiness ? (err.status || 400) : 500;
  if (status === 500) console.error(err);
  if (req.path.startsWith('/api/')) return res.status(status).json({ error: status === 500 ? 'Внутренняя ошибка сервера' : message });
  if (isBusiness && req.method === 'POST' && status === 400) {
    req.flash('error', message);
    return res.redirect(req.get('referer') || '/');
  }
  return res.status(status).render('pages/error', { title: 'Ошибка', status, message: status === 500 ? 'Внутренняя ошибка сервера' : message });
}
