import { pool } from '../db/pool.js';

const SELECT = `SELECT c.*, k.name AS class_name, k.deposit, k.daily_km_limit, k.overmileage_fee,
                       k.min_driver_age, k.min_experience, b.name AS branch_name,
                       (SELECT min(daily_rate) FROM tariffs t WHERE t.class_id = c.class_id) AS rate_from
                  FROM cars c JOIN car_classes k ON k.id = c.class_id JOIN branches b ON b.id = c.branch_id`;

export const CarModel = {
  findById: (id, db = pool) => db.query(`${SELECT} WHERE c.id = $1`, [id]).then((r) => r.rows[0]),

  /** Блокирует строку автомобиля до конца транзакции */
  lock: (id, db) => db.query('SELECT * FROM cars WHERE id = $1 FOR UPDATE', [id]).then((r) => r.rows[0]),

  list: ({ classId, branchId, status, transmission } = {}) => {
    const where = []; const p = [];
    if (classId) { p.push(classId); where.push(`c.class_id = $${p.length}`); }
    if (branchId) { p.push(branchId); where.push(`c.branch_id = $${p.length}`); }
    if (status) { p.push(status); where.push(`c.status = $${p.length}`); }
    if (transmission) { p.push(transmission); where.push(`c.transmission = $${p.length}`); }
    return pool.query(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                       ORDER BY k.deposit, c.brand, c.model`, p).then((r) => r.rows);
  },

  save: (c) => {
    const v = [c.classId, c.branchId, c.brand, c.model, c.year, c.plate, c.vin || null, c.color,
      c.transmission, c.fuel, c.seats, c.mileage, c.serviceIntervalKm];
    return c.id
      ? pool.query(`UPDATE cars SET class_id=$1, branch_id=$2, brand=$3, model=$4, year=$5, plate=$6, vin=$7,
                    color=$8, transmission=$9, fuel=$10, seats=$11, mileage=$12, service_interval_km=$13
                    WHERE id=$14 RETURNING id`, [...v, c.id]).then((r) => r.rows[0])
      : pool.query(`INSERT INTO cars (class_id, branch_id, brand, model, year, plate, vin, color, transmission,
                    fuel, seats, mileage, service_interval_km, last_service_km)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$12) RETURNING id`, v).then((r) => r.rows[0]);
  },

  setStatus: (id, status, db = pool) => db.query('UPDATE cars SET status = $2 WHERE id = $1', [id, status]),

  afterReturn: (id, { mileage, branchId }, db) =>
    db.query('UPDATE cars SET mileage = $2, branch_id = $3 WHERE id = $1 RETURNING *', [id, mileage, branchId])
      .then((r) => r.rows[0]),

  serviceDone: (id, db) =>
    db.query("UPDATE cars SET last_service_km = mileage, status = 'available' WHERE id = $1", [id]),

  setImage: (id, imageId) => pool.query('UPDATE cars SET image_id = $2 WHERE id = $1', [id, imageId]),
};

export const ImageModel = {
  create: (mime, data) => pool.query('INSERT INTO images (mime_type, data) VALUES ($1, $2) RETURNING id', [mime, data])
    .then((r) => r.rows[0].id),
  findById: (id) => pool.query('SELECT mime_type, data FROM images WHERE id = $1', [id]).then((r) => r.rows[0]),
};
