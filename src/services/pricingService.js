import { BusinessError, round2 } from './errors.js';

const HOUR = 3600 * 1000;

/** Количество суток аренды: каждые начатые 24 часа считаются сутками */
export function rentalDays(start, end) {
  const ms = new Date(end) - new Date(start);
  if (!(ms > 0)) throw new BusinessError('Дата возврата должна быть позже даты получения');
  return Math.max(1, Math.ceil(ms / (24 * HOUR)));
}

/** Выбор суточной ставки по тарифной сетке класса в зависимости от длительности */
export function pickDailyRate(tariffs, days) {
  const t = tariffs
    .filter((x) => days >= x.min_days && (x.max_days === null || days <= x.max_days))
    .sort((a, b) => b.min_days - a.min_days)[0];
  if (!t) throw new BusinessError('Для выбранного класса не задан тариф на такую длительность');
  return Number(t.daily_rate);
}

/** Уровни программы лояльности по числу завершенных аренд */
export const LOYALTY_LEVELS = [
  { min: 0, name: 'Базовый', discountPct: 0 },
  { min: 3, name: 'Серебряный', discountPct: 3 },
  { min: 6, name: 'Золотой', discountPct: 5 },
  { min: 10, name: 'Платиновый', discountPct: 7 },
];

export function loyaltyLevel(completedRentals = 0) {
  const n = Number(completedRentals) || 0;
  const level = [...LOYALTY_LEVELS].reverse().find((l) => n >= l.min);
  const next = LOYALTY_LEVELS.find((l) => l.min > n);
  return { ...level, completed: n, toNext: next ? next.min - n : 0, nextName: next ? next.name : null };
}

// Скидка действует только на аренду. Дополнительные услуги оплачиваются полностью.
export function calculateQuote({ start, end, tariffs, carClass, services = [], completedRentals = 0 }) {
  const days = rentalDays(start, end);
  const dailyRate = pickDailyRate(tariffs, days);
  const baseCost = round2(dailyRate * days);
  const lines = services.map((s) => {
    const amount = round2(s.per_day ? Number(s.price) * days : Number(s.price));
    return { id: s.id, name: s.name, price: Number(s.price), perDay: s.per_day, amount };
  });
  const servicesCost = round2(lines.reduce((sum, s) => sum + s.amount, 0));
  const level = loyaltyLevel(completedRentals);
  const discount = round2(baseCost * level.discountPct / 100);
  return {
    days,
    dailyRate,
    baseCost,
    services: lines,
    servicesCost,
    loyalty: level,
    discountPct: level.discountPct,
    discount,
    totalCost: round2(baseCost - discount + servicesCost),
    deposit: Number(carClass.deposit),
    kmLimit: carClass.daily_km_limit * days,
  };
}

export function yearsBetween(from, to) {
  const a = new Date(from); const b = new Date(to);
  let years = b.getFullYear() - a.getFullYear();
  if (b.getMonth() < a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() < a.getDate())) years -= 1;
  return years;
}

// Возраст и стаж считаем на день выдачи автомобиля.
export function checkDriver({ birthDate, licenseIssued, hasLicense }, carClass, at) {
  const errors = [];
  if (!birthDate || !licenseIssued || !hasLicense) {
    errors.push('Заполните в личном кабинете дату рождения, номер и дату выдачи водительского удостоверения');
    return errors;
  }
  const age = yearsBetween(birthDate, at);
  const exp = yearsBetween(licenseIssued, at);
  if (age < carClass.min_driver_age) errors.push(`Для класса «${carClass.name}» возраст водителя должен быть не менее ${carClass.min_driver_age} лет`);
  if (exp < carClass.min_experience) errors.push(`Для класса «${carClass.name}» стаж вождения должен быть не менее ${carClass.min_experience} лет`);
  return errors;
}

/** Плата за отмену: бесплатно не позднее freeCancelHours до начала, иначе доля стоимости */
export function cancellationFee(booking, now, rules) {
  if (booking.status === 'new') return 0;
  const hoursLeft = (new Date(booking.start_at) - new Date(now)) / HOUR;
  return hoursLeft >= rules.freeCancelHours ? 0 : round2(Number(booking.total_cost) * rules.cancelFeePct);
}

// Из залога удерживаем штрафы. Если залога недостаточно, клиент доплачивает разницу.
export function settleReturn({ booking, rental, carClass, dailyRate, returnedAt, endMileage, fuelIn, damageAmount = 0 }, rules) {
  const penalties = [];
  if (endMileage < rental.start_mileage) throw new BusinessError('Пробег при возврате не может быть меньше пробега при выдаче');
  if (fuelIn < 0 || fuelIn > 8) throw new BusinessError('Уровень топлива указывается в восьмых долях бака (0–8)');

  const lateMin = (new Date(returnedAt) - new Date(booking.end_at)) / 60000;
  let lateHours = 0;
  let extraDays = 0; // сутки просрочки, оплаченные полностью
  if (lateMin > rules.lateGraceMinutes) {
    lateHours = Math.ceil(lateMin / 60);
    const fullDays = Math.floor(lateHours / 24);
    const restHours = lateHours % 24;
    const restIsDay = restHours > rules.lateFullDayHours;
    extraDays = fullDays + (restIsDay ? 1 : 0);
    const restCost = restIsDay ? dailyRate : restHours * dailyRate * rules.lateHourPct;
    penalties.push({ type: 'late', amount: round2(fullDays * dailyRate + restCost), description: `Просрочка возврата ${lateHours} ч` });
  }

  // Каждые оплаченные сутки просрочки увеличивают лимит пробега.
  const kmDriven = endMileage - rental.start_mileage;
  const kmAllowed = carClass.daily_km_limit * (booking.days + extraDays);
  const overKm = Math.max(0, kmDriven - kmAllowed);
  if (overKm > 0) {
    penalties.push({ type: 'overmileage', amount: round2(overKm * carClass.overmileage_fee), description: `Перепробег ${overKm} км` });
  }

  const fuelLack = Math.max(0, rental.fuel_out - fuelIn);
  if (fuelLack > 0) {
    penalties.push({ type: 'fuel', amount: round2(fuelLack * rules.fuelEighthPrice), description: `Недолив топлива ${fuelLack}/8 бака` });
  }

  if (Number(damageAmount) > 0) {
    penalties.push({ type: 'damage', amount: round2(damageAmount), description: 'Повреждения по акту осмотра' });
  }

  const penaltiesTotal = round2(penalties.reduce((s, p) => s + p.amount, 0));
  const deposit = Number(booking.deposit);
  return {
    lateHours,
    kmDriven,
    kmAllowed,
    overKm,
    fuelLack,
    penalties,
    penaltiesTotal,
    depositRefund: round2(Math.max(0, deposit - penaltiesTotal)),
    extraToPay: round2(Math.max(0, penaltiesTotal - deposit)),
    finalCost: round2(Number(booking.total_cost) + penaltiesTotal),
  };
}

/** Нужно ли направить автомобиль на ТО по пробегу (за 500 км до регламента) */
export function isServiceDue(car, mileage = car.mileage) {
  return mileage - car.last_service_km >= car.service_interval_km - 500;
}
