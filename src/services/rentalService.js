import config from '../config/index.js';
import { transaction } from '../db/pool.js';
import { BookingModel } from '../models/bookingModel.js';
import { CarModel } from '../models/carModel.js';
import { RefModel } from '../models/refModel.js';
import { UserModel } from '../models/userModel.js';
import { AuditModel, MaintenanceModel, PaymentModel, RentalModel } from '../models/rentalModel.js';
import { BusinessError } from './errors.js';
import { isServiceDue, pickDailyRate, settleReturn } from './pricingService.js';

const { rules } = config;

/** Загружает данные, необходимые для расчета при возврате */
async function loadForReturn(bookingId, db) {
  const booking = await BookingModel.lock(bookingId, db);
  if (!booking) throw new BusinessError('Бронирование не найдено', 404);
  if (booking.status !== 'issued') throw new BusinessError('Автомобиль по этому бронированию не выдан');
  const rental = await RentalModel.byBooking(bookingId, db);
  const car = await CarModel.lock(booking.car_id, db);
  const carClass = await RefModel.classById(car.class_id, db);
  const tariffs = await RefModel.tariffs(car.class_id, db);
  return { booking, rental, car, carClass, dailyRate: pickDailyRate(tariffs, booking.days) };
}

export const RentalService = {
  /** Выдача автомобиля: оформление договора, прием оплаты аренды и залога */
  async issue(bookingId, { fuelOut, method }, manager, ip) {
    return transaction(async (db) => {
      const b = await BookingModel.lock(bookingId, db);
      if (!b) throw new BusinessError('Бронирование не найдено', 404);
      if (b.status !== 'confirmed') throw new BusinessError('Выдать можно только подтвержденное бронирование');
      const hoursToStart = (new Date(b.start_at) - Date.now()) / 3600000;
      if (hoursToStart > 3) throw new BusinessError('Выдача возможна не ранее чем за 3 часа до начала аренды');
      const car = await CarModel.lock(b.car_id, db);
      if (car.status !== 'available') throw new BusinessError('Автомобиль еще не возвращен или находится на обслуживании');
      const fuel = Number(fuelOut);
      if (!(fuel >= 0 && fuel <= 8)) throw new BusinessError('Уровень топлива указывается в восьмых долях бака (0–8)');

      const contractNo = await RentalModel.nextContractNo(db);
      const rental = await RentalModel.create({
        bookingId: b.id, contractNo, issuedBy: manager.id, startMileage: car.mileage, fuelOut: fuel,
      }, db);
      await PaymentModel.create({ bookingId: b.id, amount: b.total_cost, kind: 'rent', method, userId: manager.id }, db);
      await PaymentModel.create({ bookingId: b.id, amount: b.deposit, kind: 'deposit', method, userId: manager.id }, db);
      await BookingModel.setStatus(b.id, 'issued', manager.id, db);
      await CarModel.setStatus(car.id, 'rented', db);
      await AuditModel.log(manager.id, 'rental.issue', 'rental', rental.id, { contractNo }, ip, db);
      return rental;
    });
  },

  /** Предварительный расчет при возврате (без сохранения) */
  async previewReturn(bookingId, input) {
    return transaction(async (db) => {
      const data = await loadForReturn(bookingId, db);
      return settleReturn({ ...data, ...normalize(input) }, rules);
    });
  },

  // Возврат, платежи и направление на ТО должны сохраниться в одной транзакции.
  async acceptReturn(bookingId, input, manager, ip) {
    return transaction(async (db) => {
      const data = await loadForReturn(bookingId, db);
      const params = normalize(input);
      const s = settleReturn({ ...data, ...params }, rules);
      const { booking, rental, car } = data;

      for (const p of s.penalties) await RentalModel.addPenalty(rental.id, p.type, p.amount, p.description, db);
      if (s.penaltiesTotal > 0) {
        await PaymentModel.create({ bookingId: booking.id, amount: s.penaltiesTotal, kind: 'penalty', method: params.method, userId: manager.id }, db);
      }
      if (s.depositRefund > 0) {
        await PaymentModel.create({ bookingId: booking.id, amount: -s.depositRefund, kind: 'refund', method: params.method, userId: manager.id }, db);
      }

      const closed = await RentalModel.close(rental.id, {
        receivedBy: manager.id, endMileage: params.endMileage, fuelIn: params.fuelIn, damageNote: params.damageNote,
        penaltiesTotal: s.penaltiesTotal, finalCost: s.finalCost, returnedAt: params.returnedAt,
      }, db);
      await BookingModel.setStatus(booking.id, 'closed', manager.id, db);
      const updatedCar = await CarModel.afterReturn(car.id, { mileage: params.endMileage, branchId: booking.return_branch_id }, db);
      await UserModel.incrementStats(booking.client_id, s.finalCost, db);

      let service = null;
      if (isServiceDue(updatedCar) || params.damageAmount > 0) {
        const reason = params.damageAmount > 0 ? `Ремонт после аренды: ${params.damageNote || 'повреждения'}`
          : `Плановое ТО (пробег ${updatedCar.mileage} км)`;
        service = await MaintenanceModel.open(car.id, reason, updatedCar.mileage, db);
        await CarModel.setStatus(car.id, 'maintenance', db);
      } else {
        await CarModel.setStatus(car.id, 'available', db);
      }
      await AuditModel.log(manager.id, 'rental.return', 'rental', rental.id, { penalties: s.penaltiesTotal, service: !!service }, ip, db);
      return { settlement: s, rental: closed, service };
    });
  },

  async sendToService(carId, reason, user, ip) {
    return transaction(async (db) => {
      const car = await CarModel.lock(carId, db);
      if (!car) throw new BusinessError('Автомобиль не найден', 404);
      if (car.status !== 'available') throw new BusinessError('На обслуживание можно направить только свободный автомобиль');
      const m = await MaintenanceModel.open(car.id, reason || 'Внеплановое обслуживание', car.mileage, db);
      await CarModel.setStatus(car.id, 'maintenance', db);
      await AuditModel.log(user.id, 'service.open', 'car', car.id, { reason }, ip, db);
      return m;
    });
  },

  /** Завершение обслуживания: сброс счетчика ТО и возврат в парк */
  async finishService(maintenanceId, cost, user, ip) {
    return transaction(async (db) => {
      const m = await MaintenanceModel.findById(maintenanceId, db);
      if (!m || m.finished_at) throw new BusinessError('Открытая заявка на обслуживание не найдена', 404);
      await MaintenanceModel.finish(m.id, Number(cost) || 0, db);
      await CarModel.serviceDone(m.car_id, db);
      await AuditModel.log(user.id, 'service.finish', 'car', m.car_id, { cost }, ip, db);
    });
  },
};

function normalize(input) {
  const endMileage = Number(input.endMileage);
  if (!Number.isInteger(endMileage)) throw new BusinessError('Укажите пробег при возврате (целое число)');
  return {
    endMileage,
    fuelIn: Number(input.fuelIn),
    damageAmount: Number(input.damageAmount) || 0,
    damageNote: (input.damageNote || '').trim().slice(0, 500),
    returnedAt: input.returnedAt ? new Date(input.returnedAt) : new Date(),
    method: input.method === 'cash' ? 'cash' : 'card',
  };
}
