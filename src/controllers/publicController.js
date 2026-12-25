import { CarModel, ImageModel } from '../models/carModel.js';
import { RefModel } from '../models/refModel.js';
import { BookingModel } from '../models/bookingModel.js';
import { BookingService } from '../services/bookingService.js';
import { AuthService } from '../services/authService.js';
import { loyaltyLevel } from '../services/pricingService.js';

const homeFor = (role) => ({ admin: '/reports', manager: '/manage' }[role] || '/cars');

export const PublicController = {
  async home(req, res) {
    const [classes, branches, cars, tariffs] = await Promise.all([
      RefModel.classes(), RefModel.branches(true), CarModel.list({ status: 'available' }), RefModel.tariffs(),
    ]);
    const rateFrom = Object.fromEntries(classes.map((c) => [c.id, Math.min(...tariffs.filter((t) => t.class_id === c.id).map((t) => t.daily_rate))]));
    res.render('pages/home', { title: 'Прокат автомобилей', classes, branches, cars: cars.slice(0, 6), rateFrom });
  },

  async catalog(req, res) {
    const f = { start: req.query.start || '', end: req.query.end || '', classId: req.query.classId || '',
      branchId: req.query.branchId || '', transmission: req.query.transmission || '' };
    const [classes, branches] = await Promise.all([RefModel.classes(), RefModel.branches(true)]);
    let cars; let error = null;
    if (f.start && f.end) {
      try { cars = await BookingService.searchFree(f); } catch (e) { error = e.message; cars = []; }
    } else {
      cars = (await CarModel.list(f)).filter((c) => c.status !== 'decommissioned');
    }
    res.render('pages/catalog', { title: 'Каталог автомобилей', cars, classes, branches, f, error, byDates: !!(f.start && f.end) });
  },

  async car(req, res) {
    const car = await CarModel.findById(Number(req.params.id));
    if (!car || car.status === 'decommissioned') return res.status(404).render('pages/error', { title: 'Не найдено', status: 404, message: 'Автомобиль не найден' });
    const [tariffs, services, busy, branches] = await Promise.all([
      RefModel.tariffs(car.class_id), RefModel.services(true), BookingModel.busyPeriods(car.id), RefModel.branches(true),
    ]);
    return res.render('pages/car', { title: `${car.brand} ${car.model}`, car, tariffs, services, busy, branches,
      start: req.query.start || '', end: req.query.end || '' });
  },

  async image(req, res) {
    const img = await ImageModel.findById(Number(req.params.id));
    if (!img) return res.sendStatus(404);
    res.set('Content-Type', img.mime_type).set('Cache-Control', 'public, max-age=86400');
    return res.send(img.data);
  },

  loginForm: (req, res) => res.render('pages/login', { title: 'Вход' }),

  async login(req, res) {
    try {
      const user = await AuthService.login(req.body.email, req.body.password, req.ip);
      const returnTo = req.session.returnTo;
      // новая сессия после входа (защита от фиксации сессии)
      req.session.regenerate((err) => {
        if (err) throw err;
        req.session.user = user;
        res.redirect(returnTo || homeFor(user.role));
      });
    } catch (e) {
      res.status(e.status || 400).render('pages/login', { title: 'Вход', error: e.message, email: req.body.email });
    }
  },

  registerForm: (req, res) => res.render('pages/register', { title: 'Регистрация', v: {} }),

  async register(req, res) {
    try {
      await AuthService.register(req.body, req.ip);
      req.flash('ok', 'Регистрация выполнена. Войдите, используя почту и пароль');
      res.redirect('/login');
    } catch (e) {
      res.status(400).render('pages/register', { title: 'Регистрация', error: e.message, v: req.body });
    }
  },

  logout(req, res) {
    req.session.destroy(() => res.redirect('/'));
  },

  about: (req, res) => res.render('pages/about', { title: 'Условия аренды', levels: [0, 3, 6, 10].map(loyaltyLevel) }),
};
