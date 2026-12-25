import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import config from '../config/index.js';
import { encrypt } from '../services/cryptoService.js';
import { calculateQuote, settleReturn } from '../services/pricingService.js';

const dir = path.dirname(fileURLToPath(import.meta.url));

async function ensureDatabase() {
  const admin = new pg.Client({ ...config.db, database: 'postgres' });
  await admin.connect();
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [config.db.database]);
  if (!rowCount) {
    await admin.query(`CREATE DATABASE "${config.db.database}" ENCODING 'UTF8' TEMPLATE template0`);
    console.log(`База данных ${config.db.database} создана`);
  }
  await admin.end();
}

function carSvg(color, body) {
  const roof = { sedan: 'M95 92 L135 58 L245 58 L290 92 Z', suv: 'M85 92 L110 48 L270 48 L300 92 Z',
    hatch: 'M95 92 L130 55 L265 55 L285 92 Z', van: 'M70 92 L80 40 L300 40 L315 92 Z' }[body];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eef3f8"/><stop offset="1" stop-color="#d5dee8"/></linearGradient></defs>
  <rect width="400" height="200" fill="url(#g)"/><ellipse cx="200" cy="158" rx="165" ry="12" fill="#00000022"/>
  <path d="${roof}" fill="${color}" stroke="#1d2733" stroke-width="3"/>
  <path d="M40 140 L40 108 Q45 92 80 90 L320 90 Q355 92 362 112 L362 140 Z" fill="${color}" stroke="#1d2733" stroke-width="3"/>
  <path d="${roof}" transform="translate(12 6) scale(0.94 0.88)" fill="#bfe0f5" opacity="0.85"/>
  <rect x="330" y="104" width="24" height="10" rx="3" fill="#ffe08a"/><rect x="44" y="106" width="18" height="9" rx="3" fill="#e0574f"/>
  <circle cx="110" cy="142" r="24" fill="#1d2733"/><circle cx="110" cy="142" r="11" fill="#c9d1da"/>
  <circle cx="292" cy="142" r="24" fill="#1d2733"/><circle cx="292" cy="142" r="11" fill="#c9d1da"/>
</svg>`;
}

const day = 86400000;
const at = (offsetDays, hour = 10) => {
  const d = new Date(Date.now() + offsetDays * day);
  d.setHours(hour, 0, 0, 0);
  return d;
};

async function seed(db) {
  const hash = (pw) => bcrypt.hashSync(pw, 10);
  const users = [
    ['admin@autoprokat.by', 'Admin2026', 'Кравченко Ольга Сергеевна', '+375 29 111-22-33', 'admin'],
    ['manager@autoprokat.by', 'Manager2026', 'Петров Андрей Николаевич', '+375 29 222-33-44', 'manager'],
    ['manager2@autoprokat.by', 'Manager2026', 'Ковалева Анна Игоревна', '+375 33 222-55-66', 'manager'],
    ['client@mail.by', 'Client2026', 'Иванов Сергей Петрович', '+375 44 333-44-55', 'client'],
    ['sidorova@mail.by', 'Client2026', 'Сидорова Мария Александровна', '+375 29 444-55-66', 'client'],
    ['novik@mail.by', 'Client2026', 'Новик Дмитрий Олегович', '+375 25 555-66-77', 'client'],
    ['zhuk@mail.by', 'Client2026', 'Жук Екатерина Викторовна', '+375 33 666-77-88', 'client'],
    ['belov@mail.by', 'Client2026', 'Белов Артем Михайлович', '+375 29 777-88-99', 'client'],
    ['young@mail.by', 'Client2026', 'Лис Никита Андреевич', '+375 44 888-99-00', 'client'],
  ];
  const ids = {};
  for (const [email, pw, name, phone, role] of users) {
    const { rows } = await db.query('INSERT INTO users (email, password_hash, full_name, phone, role) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [email, hash(pw), name, phone, role]);
    ids[email] = rows[0].id;
  }
  const profiles = [
    ['client@mail.by', '1988-04-12', 'MP2345678', '5AA 123456', '2008-06-01'],
    ['sidorova@mail.by', '1993-09-30', 'MP3456789', '7AB 234567', '2014-03-15'],
    ['novik@mail.by', '1979-01-05', 'KH4567890', '3AC 345678', '1999-11-20'],
    ['zhuk@mail.by', '1996-12-18', 'MP5678901', '5AD 456789', '2017-07-07'],
    ['belov@mail.by', '1990-07-22', 'HB6789012', '1AE 567890', '2011-02-10'],
    ['young@mail.by', '2005-05-10', 'MP7890123', '5AF 678901', '2024-08-01'],
  ];
  for (const [email, birth, passport, license, issued] of profiles) {
    await db.query(`INSERT INTO client_profiles (user_id, birth_date, passport_enc, license_enc, license_issued)
                    VALUES ($1,$2,$3,$4,$5)`, [ids[email], birth, encrypt(passport), encrypt(license), issued]);
  }

  const branches = [
    ['Центральный офис', 'г. Минск, пр-т Независимости, 58', '+375 17 300-10-10'],
    ['Пункт «Каменная Горка»', 'г. Минск, ул. Притыцкого, 156', '+375 17 300-20-20'],
    ['Национальный аэропорт «Минск»', 'Минский р-н, аэропорт Минск, терминал 1', '+375 17 300-30-30'],
  ];
  for (const b of branches) await db.query('INSERT INTO branches (name, address, phone) VALUES ($1,$2,$3)', b);

  const classes = [
    ['Эконом', 'Компактные городские автомобили с небольшим расходом топлива', 300, 300, 0.25, 21, 2, [70, 63, 56, 49]],
    ['Комфорт', 'Седаны среднего класса для поездок по городу и трассе', 500, 300, 0.30, 21, 2, [100, 90, 80, 70]],
    ['Бизнес', 'Автомобили бизнес-класса с расширенной комплектацией', 900, 250, 0.50, 25, 3, [190, 171, 152, 133]],
    ['Внедорожник', 'Полноприводные кроссоверы и внедорожники', 800, 300, 0.45, 23, 3, [160, 144, 128, 112]],
    ['Минивэн', 'Вместительные автомобили на 7–8 мест', 700, 300, 0.40, 23, 3, [150, 135, 120, 105]],
  ];
  const bands = [[1, 3], [4, 7], [8, 14], [15, null]];
  for (const [i, c] of classes.entries()) {
    await db.query(`INSERT INTO car_classes (name, description, deposit, daily_km_limit, overmileage_fee, min_driver_age, min_experience)
                    VALUES ($1,$2,$3,$4,$5,$6,$7)`, c.slice(0, 7));
    for (const [j, [min, max]] of bands.entries()) {
      await db.query('INSERT INTO tariffs (class_id, min_days, max_days, daily_rate) VALUES ($1,$2,$3,$4)', [i + 1, min, max, c[7][j]]);
    }
  }

  const services = [['Детское кресло', 8, true], ['GPS-навигатор', 6, true], ['Дополнительный водитель', 10, true],
    ['Полная страховка (КАСКО без франшизы)', 25, true], ['Доставка автомобиля по Минску', 30, false], ['Мойка при возврате', 15, false]];
  for (const s of services) await db.query('INSERT INTO extra_services (name, price, per_day) VALUES ($1,$2,$3)', s);

  // class, branch, brand, model, year, plate, vin, color, hex, trans, fuel, seats, mileage, body
  const cars = [
    [1, 1, 'Renault', 'Logan', 2022, '1234 AB-7', 'VF1LS2A0123456789', 'Белый', '#f4f6f8', 'МКПП', 'Бензин', 5, 48200, 'sedan'],
    [1, 2, 'Volkswagen', 'Polo', 2023, '2345 AC-7', 'WVWZZZ6RZPY123456', 'Серебристый', '#b8c2cc', 'АКПП', 'Бензин', 5, 31500, 'sedan'],
    [1, 3, 'Kia', 'Rio', 2023, '3456 AE-7', 'Z94C251BBPR123456', 'Красный', '#c8362f', 'АКПП', 'Бензин', 5, 27800, 'hatch'],
    [1, 1, 'Geely', 'Emgrand', 2024, '4567 AH-7', 'Y4K8752S5RB123456', 'Синий', '#2f5fa8', 'АКПП', 'Бензин', 5, 9400, 'sedan'],
    [2, 1, 'Toyota', 'Corolla', 2023, '5678 AI-7', 'NMTBA3BE10R123456', 'Черный', '#2b2f36', 'АКПП', 'Гибрид', 5, 22100, 'sedan'],
    [2, 2, 'Skoda', 'Octavia', 2022, '6789 AK-7', 'TMBJJ7NX5NY123456', 'Серый', '#7b858f', 'АКПП', 'Бензин', 5, 54300, 'sedan'],
    [2, 3, 'Hyundai', 'Elantra', 2024, '7890 AM-7', 'KMHLS41BBRU123456', 'Белый', '#eef1f4', 'АКПП', 'Бензин', 5, 12600, 'sedan'],
    [3, 1, 'BMW', '520d', 2023, '1122 AO-7', 'WBA11FJ0X0CP12345', 'Черный', '#1f2329', 'АКПП', 'Дизель', 5, 35200, 'sedan'],
    [3, 3, 'Mercedes-Benz', 'E 200', 2024, '2233 AP-7', 'W1K2130421A123456', 'Серебристый', '#aeb6bf', 'АКПП', 'Бензин', 5, 14800, 'sedan'],
    [4, 2, 'Toyota', 'RAV4', 2023, '3344 AT-7', 'JTMW43FV40D123456', 'Зеленый', '#3f6b4f', 'АКПП', 'Гибрид', 5, 29700, 'suv'],
    [4, 1, 'Geely', 'Monjaro', 2024, '4455 AX-7', 'Y4K2L4B47RB123456', 'Синий', '#24477a', 'АКПП', 'Бензин', 5, 9850, 'suv'],
    [5, 1, 'Volkswagen', 'Multivan', 2022, '5566 BA-7', 'WV2ZZZ7HZNH123456', 'Серый', '#6d7680', 'АКПП', 'Дизель', 7, 61200, 'van'],
  ];
  for (const c of cars) {
    const img = await db.query("INSERT INTO images (mime_type, data) VALUES ('image/svg+xml', $1) RETURNING id",
      [Buffer.from(carSvg(c[8], c[13]))]);
    const lastService = Math.floor(c[12] / 10000) * 10000;
    await db.query(`INSERT INTO cars (class_id, branch_id, brand, model, year, plate, vin, color, transmission, fuel, seats,
                    mileage, last_service_km, image_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], c[9], c[10], c[11], c[12], lastService, img.rows[0].id]);
  }

  // История аренд за три месяца для отчётов
  const classRows = (await db.query('SELECT * FROM car_classes ORDER BY id')).rows;
  const tariffRows = (await db.query('SELECT * FROM tariffs')).rows;
  const carRows = (await db.query('SELECT * FROM cars ORDER BY id')).rows;
  const clientIds = profiles.slice(0, 5).map((p) => ids[p[0]]);
  const managers = [ids['manager@autoprokat.by'], ids['manager2@autoprokat.by']];
  const rules = config.rules;
  let seedState = 20261118;
  // генератор псевдослучайных чисел mulberry32 (воспроизводимые демо-данные)
  const rand = (n) => {
    seedState = (seedState + 0x6D2B79F5) | 0;
    let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
  let contract = 0;
  const year = new Date().getFullYear();

  for (const car of carRows) {
    let cursor = -95 + rand(6);
    let mileage = car.mileage;
    while (cursor < -6) {
      const days = 1 + rand(6);
      const start = at(cursor, 9 + rand(4));
      const end = new Date(start.getTime() + days * day);
      if (end > at(-2)) break;
      const k = classRows[car.class_id - 1];
      const t = tariffRows.filter((x) => x.class_id === car.class_id);
      const client = clientIds[rand(clientIds.length)];
      const q = calculateQuote({ start, end, tariffs: t, carClass: k, services: [], completedRentals: rand(8) });
      const bk = await db.query(`INSERT INTO bookings (client_id, car_id, pickup_branch_id, return_branch_id, start_at, end_at, days,
                                 base_cost, services_cost, discount_pct, total_cost, deposit, status, manager_id, created_at)
                                 VALUES ($1,$2,$3,$3,$4,$5,$6,$7,0,$8,$9,$10,'closed',$11,$12) RETURNING id`,
      [client, car.id, car.branch_id, start, end, q.days, q.baseCost, q.discountPct, q.totalCost, q.deposit,
        managers[rand(2)], new Date(start.getTime() - 3 * day)]);
      const kmDriven = rand(12) === 0 ? 320 * days + rand(150) : 90 * days + rand(180 * days);
      const late = rand(10) === 0 ? 3 : 0;
      const returnedAt = new Date(end.getTime() + late * 3600000);
      const fuelOut = 8; const fuelIn = rand(5) === 0 ? 6 : 8;
      const booking = { end_at: end, days: q.days, deposit: q.deposit, total_cost: q.totalCost };
      const s = settleReturn({ booking, rental: { start_mileage: mileage, fuel_out: fuelOut }, carClass: k,
        dailyRate: q.dailyRate, returnedAt, endMileage: mileage + kmDriven, fuelIn, damageAmount: 0 }, rules);
      contract += 1;
      const rental = await db.query(`INSERT INTO rentals (booking_id, contract_no, issued_at, issued_by, start_mileage, fuel_out,
                                     returned_at, received_by, end_mileage, fuel_in, penalties_total, final_cost)
                                     VALUES ($1,$2,$3,$4,$5,$6,$7,$4,$8,$9,$10,$11) RETURNING id`,
      [bk.rows[0].id, `ДП-${year}-${String(contract).padStart(5, '0')}`, start, managers[rand(2)], mileage, fuelOut,
        returnedAt, mileage + kmDriven, fuelIn, s.penaltiesTotal, s.finalCost]);
      for (const p of s.penalties) {
        await db.query('INSERT INTO penalties (rental_id, type, amount, description) VALUES ($1,$2,$3,$4)', [rental.rows[0].id, p.type, p.amount, p.description]);
      }
      const pay = (amount, kind, when) => db.query('INSERT INTO payments (booking_id, amount, kind, method, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [bk.rows[0].id, amount, kind, rand(2) ? 'card' : 'cash', managers[0], when]);
      await pay(q.totalCost, 'rent', start);
      await pay(q.deposit, 'deposit', start);
      if (s.penaltiesTotal > 0) await pay(s.penaltiesTotal, 'penalty', returnedAt);
      if (s.depositRefund > 0) await pay(-s.depositRefund, 'refund', returnedAt);
      await db.query('UPDATE client_profiles SET completed_rentals = completed_rentals + 1, total_spent = total_spent + $2 WHERE user_id = $1', [client, s.finalCost]);
      mileage += kmDriven;
      cursor += days + 1 + rand(5);
    }
    // итоговый пробег и последнее ТО после истории аренд
    await db.query('UPDATE cars SET mileage = $2, last_service_km = $3 WHERE id = $1',
      [car.id, mileage, Math.max(car.last_service_km, mileage - 9000 + rand(4000))]);
  }
  carRows.splice(0, carRows.length, ...(await db.query('SELECT * FROM cars ORDER BY id')).rows);

  // Активные договоры и бронирования
  const mk = async (carId, clientEmail, startOffset, days, status, hour = 10) => {
    const car = carRows[carId - 1];
    const k = classRows[car.class_id - 1];
    const start = at(startOffset, hour); const end = new Date(start.getTime() + days * day);
    const q = calculateQuote({ start, end, tariffs: tariffRows.filter((x) => x.class_id === car.class_id), carClass: k, services: [] });
    const { rows } = await db.query(`INSERT INTO bookings (client_id, car_id, pickup_branch_id, return_branch_id, start_at, end_at, days,
                                     base_cost, services_cost, discount_pct, total_cost, deposit, status, manager_id)
                                     VALUES ($1,$2,$3,$3,$4,$5,$6,$7,0,0,$8,$9,$10,$11) RETURNING id`,
    [ids[clientEmail], car.id, car.branch_id, start, end, q.days, q.baseCost, q.totalCost, q.deposit, status,
      status === 'new' ? null : managers[0]]);
    if (status === 'issued') {
      contract += 1;
      await db.query(`INSERT INTO rentals (booking_id, contract_no, issued_at, issued_by, start_mileage, fuel_out)
                      VALUES ($1,$2,$3,$4,$5,8)`, [rows[0].id, `ДП-${year}-${String(contract).padStart(5, '0')}`, start, managers[0], car.mileage]);
      await db.query("INSERT INTO payments (booking_id, amount, kind, method, created_by, created_at) VALUES ($1,$2,'rent','card',$3,$4), ($1,$5,'deposit','card',$3,$4)",
        [rows[0].id, q.totalCost, managers[0], start, q.deposit]);
      await db.query("UPDATE cars SET status = 'rented' WHERE id = $1", [car.id]);
    }
  };
  await mk(5, 'client@mail.by', -2, 4, 'issued');
  await mk(10, 'sidorova@mail.by', -1, 3, 'issued');
  await mk(8, 'novik@mail.by', -3, 2, 'issued', 9); // просроченный возврат
  await mk(2, 'zhuk@mail.by', 0, 3, 'confirmed', new Date().getHours() + 1);
  await mk(9, 'belov@mail.by', 3, 5, 'confirmed');
  await mk(1, 'client@mail.by', 5, 2, 'new');
  await mk(12, 'sidorova@mail.by', 7, 7, 'new');
  await db.query("UPDATE cars SET status = 'maintenance' WHERE id = 6");
  await db.query("INSERT INTO maintenance (car_id, reason, mileage, started_at) VALUES (6, 'Плановое ТО по пробегу', (SELECT mileage FROM cars WHERE id = 6), now() - interval '1 day')");
  await db.query("INSERT INTO maintenance (car_id, reason, mileage, started_at, finished_at, cost) VALUES (1, 'Плановое ТО (пробег 40000 км)', 40100, now() - interval '40 days', now() - interval '39 days', 420)");
  await db.query("INSERT INTO audit_log (user_id, action, details) VALUES ($1, 'system.init', '{\"seed\": true}')", [ids['admin@autoprokat.by']]);
}

async function main() {
  await ensureDatabase();
  const db = new pg.Client(config.db);
  await db.connect();
  try {
    await db.query(await fs.readFile(path.join(dir, 'schema.sql'), 'utf8'));
    console.log('Схема базы данных создана');
    if (!process.argv.includes('--no-seed')) {
      await db.query('BEGIN');
      await seed(db);
      await db.query('COMMIT');
      console.log('Демонстрационные данные загружены');
    }
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await db.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
