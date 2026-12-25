import { UserModel } from '../models/userModel.js';
import { BookingModel } from '../models/bookingModel.js';
import { RentalModel, PaymentModel } from '../models/rentalModel.js';
import { BookingService } from '../services/bookingService.js';
import { AuthService } from '../services/authService.js';
import { BusinessError } from '../services/errors.js';
import { decrypt, mask } from '../services/cryptoService.js';
import { loyaltyLevel, cancellationFee } from '../services/pricingService.js';
import config from '../config/index.js';

const toIds = (v) => [].concat(v || []).map(Number).filter(Boolean);

export const ClientController = {
  async profile(req, res) {
    const u = await UserModel.findById(req.session.user.id);
    const bookings = await BookingModel.list({ clientId: u.id });
    res.render('pages/profile', {
      title: 'Личный кабинет', u, bookings, loyalty: loyaltyLevel(u.completed_rentals),
      passport: mask(decrypt(u.passport_enc)), license: mask(decrypt(u.license_enc)),
    });
  },

  async saveProfile(req, res) {
    await AuthService.updateProfile(req.session.user.id, req.body);
    req.session.user.fullName = req.body.fullName.trim();
    req.flash('ok', 'Данные профиля сохранены');
    res.redirect('/profile');
  },

  async changePassword(req, res) {
    await AuthService.changePassword(req.session.user.id, req.body.oldPassword, req.body.newPassword);
    req.flash('ok', 'Пароль изменен');
    res.redirect('/profile');
  },

  async createBooking(req, res) {
    const b = await BookingService.create({
      clientId: req.session.user.id, carId: Number(req.body.carId), start: req.body.start, end: req.body.end,
      serviceIds: toIds(req.body.services), returnBranchId: Number(req.body.returnBranchId) || null, comment: req.body.comment,
    }, req.ip);
    req.flash('ok', `Бронирование №${b.id} оформлено и ожидает подтверждения менеджером`);
    res.redirect(`/bookings/${b.id}`);
  },

  /** Карточка бронирования (клиент видит только свои, сотрудники — все) */
  async booking(req, res) {
    const b = await BookingModel.findById(Number(req.params.id));
    const user = req.session.user;
    if (!b || (user.role === 'client' && b.client_id !== user.id)) throw new BusinessError('Бронирование не найдено', 404);
    const [services, rental, payments] = await Promise.all([
      BookingModel.services(b.id), RentalModel.byBooking(b.id), PaymentModel.byBooking(b.id),
    ]);
    const penalties = rental ? await RentalModel.penalties(rental.id) : [];
    const fee = cancellationFee(b, new Date(), config.rules);
    res.render('pages/booking', { title: `Бронирование №${b.id}`, b, services, rental, payments, penalties, cancelFee: fee });
  },

  async cancel(req, res) {
    const { fee } = await BookingService.cancel(Number(req.params.id), req.session.user, req.ip);
    req.flash('ok', fee > 0 ? `Бронирование отменено. Удержана плата за позднюю отмену: ${fee.toFixed(2)} BYN` : 'Бронирование отменено');
    res.redirect(`/bookings/${req.params.id}`);
  },

  async apiQuote(req, res) {
    const { quote } = await BookingService.quote({
      carId: Number(req.query.carId), start: req.query.start, end: req.query.end,
      serviceIds: toIds(String(req.query.services || '').split(',')), clientId: req.session.user?.id,
    });
    const free = await BookingModel.overlapping(Number(req.query.carId), req.query.start, req.query.end, config.rules.prepHours);
    res.json({ ...quote, available: free.length === 0 });
  },
};
