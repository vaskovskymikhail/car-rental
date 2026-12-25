import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rentalDays, pickDailyRate, loyaltyLevel, calculateQuote, checkDriver, cancellationFee, settleReturn, isServiceDue,
} from '../src/services/pricingService.js';

const rules = { lateGraceMinutes: 60, lateHourPct: 0.1, lateFullDayHours: 6, fuelEighthPrice: 18, freeCancelHours: 24, cancelFeePct: 0.1 };
const tariffs = [
  { min_days: 1, max_days: 3, daily_rate: 100 }, { min_days: 4, max_days: 7, daily_rate: 90 },
  { min_days: 8, max_days: 14, daily_rate: 80 }, { min_days: 15, max_days: null, daily_rate: 70 },
];
const carClass = { name: 'Комфорт', deposit: 500, daily_km_limit: 300, overmileage_fee: 0.3, min_driver_age: 21, min_experience: 2 };
const T = (s) => new Date(s);

test('Каждые начатые сутки считаются полными', () => {
  assert.equal(rentalDays(T('2026-12-01T10:00'), T('2026-12-02T10:00')), 1);
  assert.equal(rentalDays(T('2026-12-01T10:00'), T('2026-12-02T11:00')), 2);
  assert.equal(rentalDays(T('2026-12-01T10:00'), T('2026-12-01T12:00')), 1);
});

test('Дата возврата раньше даты получения отклоняется', () => {
  assert.throws(() => rentalDays(T('2026-12-05'), T('2026-12-01')), /позже/);
});

test('Выбор ставки по тарифной сетке на границах диапазонов', () => {
  assert.equal(pickDailyRate(tariffs, 3), 100);
  assert.equal(pickDailyRate(tariffs, 4), 90);
  assert.equal(pickDailyRate(tariffs, 14), 80);
  assert.equal(pickDailyRate(tariffs, 30), 70);
});

test('Уровни программы лояльности', () => {
  assert.equal(loyaltyLevel(0).discountPct, 0);
  assert.equal(loyaltyLevel(3).name, 'Серебряный');
  assert.equal(loyaltyLevel(9).discountPct, 5);
  assert.equal(loyaltyLevel(25).name, 'Платиновый');
  assert.equal(loyaltyLevel(4).toNext, 2);
});

test('Расчет стоимости с услугами и скидкой', () => {
  const services = [{ id: 1, name: 'Кресло', price: 8, per_day: true }, { id: 2, name: 'Доставка', price: 30, per_day: false }];
  const q = calculateQuote({ start: T('2026-12-01T10:00'), end: T('2026-12-06T10:00'), tariffs, carClass, services, completedRentals: 6 });
  assert.equal(q.days, 5);
  assert.equal(q.dailyRate, 90);
  assert.equal(q.baseCost, 450);
  assert.equal(q.servicesCost, 70);          // 8*5 + 30
  assert.equal(q.discount, 22.5);            // 5 % от 450
  assert.equal(q.totalCost, 497.5);
  assert.equal(q.kmLimit, 1500);
});

test('Проверка возраста и стажа водителя', () => {
  const at = T('2026-12-01');
  assert.deepEqual(checkDriver({ birthDate: '1990-01-01', licenseIssued: '2010-01-01', hasLicense: true }, carClass, at), []);
  const young = checkDriver({ birthDate: '2006-05-01', licenseIssued: '2025-01-01', hasLicense: true }, carClass, at);
  assert.equal(young.length, 2);
  assert.equal(checkDriver({ hasLicense: false }, carClass, at).length, 1);
});

test('Плата за отмену подтвержденной брони', () => {
  const b = { status: 'confirmed', start_at: T('2026-12-02T10:00'), total_cost: 300 };
  assert.equal(cancellationFee(b, T('2026-11-30T10:00'), rules), 0);
  assert.equal(cancellationFee(b, T('2026-12-01T20:00'), rules), 30);
  assert.equal(cancellationFee({ ...b, status: 'new' }, T('2026-12-02T09:00'), rules), 0);
});

const booking = { end_at: T('2026-12-04T10:00'), days: 3, deposit: 500, total_cost: 300 };
const rental = { start_mileage: 10000, fuel_out: 8 };

test('Возврат без нарушений: залог возвращается полностью', () => {
  const s = settleReturn({ booking, rental, carClass, dailyRate: 100, returnedAt: T('2026-12-04T10:40'), endMileage: 10800, fuelIn: 8 }, rules);
  assert.equal(s.penaltiesTotal, 0);
  assert.equal(s.depositRefund, 500);
  assert.equal(s.finalCost, 300);
});

test('Просрочка, перепробег и недолив удерживаются из залога', () => {
  const s = settleReturn({ booking, rental, carClass, dailyRate: 100, returnedAt: T('2026-12-04T13:00'), endMileage: 11100, fuelIn: 6 }, rules);
  assert.deepEqual(s.penalties.map((p) => [p.type, p.amount]), [['late', 30], ['overmileage', 60], ['fuel', 36]]);
  assert.equal(s.penaltiesTotal, 126);
  assert.equal(s.depositRefund, 374);
  assert.equal(s.finalCost, 426);
});

test('Просрочка более 6 часов оплачивается как сутки, ущерб сверх залога — доплата', () => {
  const s = settleReturn({ booking, rental, carClass, dailyRate: 100, returnedAt: T('2026-12-04T18:00'), endMileage: 10500, fuelIn: 8, damageAmount: 700 }, rules);
  assert.equal(s.penalties[0].amount, 100);
  assert.equal(s.penaltiesTotal, 800);
  assert.equal(s.depositRefund, 0);
  assert.equal(s.extraToPay, 300);
});

test('Пробег при возврате меньше начального отклоняется', () => {
  assert.throws(() => settleReturn({ booking, rental, carClass, dailyRate: 100, returnedAt: T('2026-12-04T10:00'), endMileage: 9000, fuelIn: 8 }, rules), /меньше/);
});

test('Контроль регламента ТО по пробегу', () => {
  assert.equal(isServiceDue({ mileage: 19400, last_service_km: 10000, service_interval_km: 10000 }), false);
  assert.equal(isServiceDue({ mileage: 19600, last_service_km: 10000, service_interval_km: 10000 }), true);
});
