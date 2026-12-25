import { pool } from '../db/pool.js';

export const RefModel = {
  branches: (onlyActive = false) =>
    pool.query(`SELECT * FROM branches ${onlyActive ? 'WHERE is_active' : ''} ORDER BY id`).then((r) => r.rows),
  saveBranch: ({ id, name, address, phone, isActive }) => (id
    ? pool.query('UPDATE branches SET name=$2, address=$3, phone=$4, is_active=$5 WHERE id=$1',
      [id, name, address, phone, isActive])
    : pool.query('INSERT INTO branches (name, address, phone) VALUES ($1,$2,$3)', [name, address, phone])),

  classes: () => pool.query('SELECT * FROM car_classes ORDER BY deposit').then((r) => r.rows),
  classById: (id, db = pool) => db.query('SELECT * FROM car_classes WHERE id=$1', [id]).then((r) => r.rows[0]),
  saveClass: (c) => {
    const v = [c.name, c.description, c.deposit, c.dailyKmLimit, c.overmileageFee, c.minDriverAge, c.minExperience];
    return c.id
      ? pool.query(`UPDATE car_classes SET name=$1, description=$2, deposit=$3, daily_km_limit=$4,
                    overmileage_fee=$5, min_driver_age=$6, min_experience=$7 WHERE id=$8`, [...v, c.id])
      : pool.query(`INSERT INTO car_classes (name, description, deposit, daily_km_limit, overmileage_fee,
                    min_driver_age, min_experience) VALUES ($1,$2,$3,$4,$5,$6,$7)`, v);
  },

  tariffs: (classId, db = pool) => db.query(
    `SELECT * FROM tariffs ${classId ? 'WHERE class_id = $1' : ''} ORDER BY class_id, min_days`,
    classId ? [classId] : []).then((r) => r.rows),
  saveTariff: ({ id, classId, minDays, maxDays, dailyRate }) => (id
    ? pool.query('UPDATE tariffs SET min_days=$2, max_days=$3, daily_rate=$4 WHERE id=$1',
      [id, minDays, maxDays || null, dailyRate])
    : pool.query('INSERT INTO tariffs (class_id, min_days, max_days, daily_rate) VALUES ($1,$2,$3,$4)',
      [classId, minDays, maxDays || null, dailyRate])),
  deleteTariff: (id) => pool.query('DELETE FROM tariffs WHERE id=$1', [id]),

  services: (onlyActive = false, db = pool) =>
    db.query(`SELECT * FROM extra_services ${onlyActive ? 'WHERE is_active' : ''} ORDER BY id`).then((r) => r.rows),
  servicesByIds: (ids, db = pool) =>
    db.query('SELECT * FROM extra_services WHERE is_active AND id = ANY($1::int[])', [ids]).then((r) => r.rows),
  saveService: ({ id, name, price, perDay, isActive }) => (id
    ? pool.query('UPDATE extra_services SET name=$2, price=$3, per_day=$4, is_active=$5 WHERE id=$1',
      [id, name, price, perDay, isActive])
    : pool.query('INSERT INTO extra_services (name, price, per_day) VALUES ($1,$2,$3)', [name, price, perDay])),
};
