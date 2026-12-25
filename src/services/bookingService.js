import config from '../config/index.js';
import { transaction } from '../db/pool.js';
import { BookingModel } from '../models/bookingModel.js';
import { CarModel } from '../models/carModel.js';
import { RefModel } from '../models/refModel.js';
import { UserModel } from '../models/userModel.js';
import { AuditModel, PaymentModel } from '../models/rentalModel.js';
import { BusinessError } from './errors.js';
import { calculateQuote, checkDriver, cancellationFee } from './pricingService.js';

const { rules } = config;

function parsePeriod(start, end) {
  const s = new Date(start); const e = new Date(end);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) throw new BusinessError('Укажите даты получения и возврата');
  if (e <= s) throw new BusinessError('Дата возврата должна быть позже даты получения');
  if (s < new Date(Date.now() - 15 * 60000)) throw new BusinessError('Дата получения не может быть в прошлом');
  if ((e - s) / 86400000 > 60) throw new BusinessError('Максимальный срок аренды — 60 суток');
  return { start: s, end: e };
}

export const BookingService = {
  async searchFree({ start, end, classId, branchId, transmission }) {
    const p = parsePeriod(start, end);
    return BookingModel.freeCars({ ...p, prepHours: rules.prepHours, classId, branchId, transmission });
  },

  async quote({ carId, start, end, serviceIds = [], clientId }, db) {
    const car = await CarModel.findById(carId, db);
    if (!car) throw new BusinessError('Автомобиль не найден', 404);
    // При создании брони все запросы идут через одно соединение транзакции.
    const tariffs = await RefModel.tariffs(car.class_id, db);
    const carClass = await RefModel.classById(car.class_id, db);
    const services = serviceIds.length ? await RefModel.servicesByIds(serviceIds.map(Number), db) : [];
    const client = clientId ? await UserModel.findById(clientId, db) : null;
    const q = calculateQuote({ start, end, tariffs, carClass, services, completedRentals: client?.completed_rentals || 0 });
    return { car, carClass, client, quote: q };
  },

  async create({ clientId, carId, start, end, serviceIds, returnBranchId, comment }, ip) {
    const p = parsePeriod(start, end);
    return transaction(async (db) => {
      // Сначала блокируем автомобиль, чтобы параллельная заявка не прошла проверку тех же дат.
      const locked = await CarModel.lock(carId, db);
      if (!locked) throw new BusinessError('Автомобиль не найден', 404);
      if (!['available', 'rented'].includes(locked.status)) throw new BusinessError('Автомобиль недоступен для бронирования');

      const busy = await BookingModel.overlapping(carId, p.start, p.end, rules.prepHours, 0, db);
      if (busy.length) throw new BusinessError('Автомобиль уже забронирован на выбранный период. Выберите другие даты');

      const { car, carClass, client, quote } = await BookingService.quote({ carId, ...p, serviceIds, clientId }, db);
      const errors = checkDriver({
        birthDate: client.birth_date, licenseIssued: client.license_issued, hasLicense: !!client.license_enc,
      }, carClass, p.start);
      if (errors.length) throw new BusinessError(errors.join('. '));

      const active = await db.query(
        "SELECT count(*)::int AS n FROM bookings WHERE client_id = $1 AND status IN ('new','confirmed','issued')", [clientId]);
      if (active.rows[0].n >= 3) throw new BusinessError('Одновременно можно иметь не более трех активных бронирований');

      const booking = await BookingModel.create({
        clientId, carId, pickupBranchId: car.branch_id, returnBranchId: returnBranchId || car.branch_id,
        start: p.start, end: p.end, days: quote.days, baseCost: quote.baseCost, servicesCost: quote.servicesCost,
        discountPct: quote.discountPct, totalCost: quote.totalCost, deposit: quote.deposit,
        services: quote.services, comment,
      }, db);
      await AuditModel.log(clientId, 'booking.create', 'booking', booking.id, { total: quote.totalCost }, ip, db);
      return booking;
    });
  },

  async confirm(bookingId, manager, ip) {
    return transaction(async (db) => {
      const b = await BookingModel.lock(bookingId, db);
      if (!b) throw new BusinessError('Бронирование не найдено', 404);
      if (b.status !== 'new') throw new BusinessError('Подтвердить можно только новое бронирование');
      await BookingModel.setStatus(b.id, 'confirmed', manager.id, db);
      await AuditModel.log(manager.id, 'booking.confirm', 'booking', b.id, null, ip, db);
    });
  },

  /** Отмена бронирования с расчетом платы за позднюю отмену */
  async cancel(bookingId, user, ip, method = 'card') {
    return transaction(async (db) => {
      const b = await BookingModel.lock(bookingId, db);
      if (!b) throw new BusinessError('Бронирование не найдено', 404);
      if (user.role === 'client' && b.client_id !== user.id) throw new BusinessError('Нет доступа к бронированию', 403);
      if (!['new', 'confirmed'].includes(b.status)) throw new BusinessError('Это бронирование нельзя отменить');
      const fee = user.role === 'client' ? cancellationFee(b, new Date(), rules) : 0;
      await BookingModel.setStatus(b.id, 'cancelled', user.role === 'client' ? null : user.id, db, fee);
      if (fee > 0) await PaymentModel.create({ bookingId: b.id, amount: fee, kind: 'cancel_fee', method, userId: user.id }, db);
      await AuditModel.log(user.id, 'booking.cancel', 'booking', b.id, { fee }, ip, db);
      return { fee };
    });
  },

  /** Автоматическое аннулирование неподтвержденных броней и броней с неявкой клиента */
  async expireOutdated() {
    const ids = await BookingModel.expire(rules.unconfirmedTtlHours, rules.noShowHours);
    if (ids.length) await AuditModel.log(null, 'booking.expire', 'booking', null, { ids });
    return ids;
  },
};
