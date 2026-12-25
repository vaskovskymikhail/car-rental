import { pool } from '../db/pool.js';

const SELECT = `SELECT bk.*, c.brand, c.model, c.plate, c.image_id, c.class_id, c.mileage AS car_mileage,
                       k.name AS class_name, k.daily_km_limit, k.overmileage_fee,
                       u.full_name AS client_name, u.email AS client_email, u.phone AS client_phone,
                       pb.name AS pickup_branch, rb.name AS return_branch, m.full_name AS manager_name
                  FROM bookings bk
                  JOIN cars c ON c.id = bk.car_id JOIN car_classes k ON k.id = c.class_id
                  JOIN users u ON u.id = bk.client_id
                  JOIN branches pb ON pb.id = bk.pickup_branch_id JOIN branches rb ON rb.id = bk.return_branch_id
                  LEFT JOIN users m ON m.id = bk.manager_id`;

const ACTIVE = "('new','confirmed','issued')";

export const BookingModel = {
  findById: (id, db = pool) => db.query(`${SELECT} WHERE bk.id = $1`, [id]).then((r) => r.rows[0]),

  lock: (id, db) => db.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]).then((r) => r.rows[0]),

  list: ({ status, clientId, branchId } = {}) => {
    const where = []; const p = [];
    if (status) { p.push(status); where.push(`bk.status = $${p.length}`); }
    if (clientId) { p.push(clientId); where.push(`bk.client_id = $${p.length}`); }
    if (branchId) { p.push(branchId); where.push(`bk.pickup_branch_id = $${p.length}`); }
    return pool.query(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                       ORDER BY bk.start_at DESC LIMIT 300`, p).then((r) => r.rows);
  },

  /** Активные брони автомобиля, пересекающиеся с периодом (с учетом интервала подготовки) */
  overlapping: (carId, start, end, prepHours, excludeId = 0, db = pool) => db.query(
    `SELECT id, start_at, end_at FROM bookings
      WHERE car_id = $1 AND status IN ${ACTIVE} AND id <> $5
        AND start_at < $3::timestamptz + make_interval(hours => $4)
        AND end_at + make_interval(hours => $4) > $2::timestamptz`,
    [carId, start, end, prepHours, excludeId]).then((r) => r.rows),

  /** Ближайшие занятые периоды автомобиля (для календаря на странице автомобиля) */
  busyPeriods: (carId) => pool.query(
    `SELECT start_at, end_at FROM bookings WHERE car_id = $1 AND status IN ${ACTIVE}
        AND end_at > now() ORDER BY start_at LIMIT 10`, [carId]).then((r) => r.rows),

  /** Автомобили, свободные на период */
  freeCars: ({ start, end, prepHours, classId, branchId, transmission }) => {
    const p = [start, end, prepHours]; const where = ["c.status IN ('available','rented')"];
    if (classId) { p.push(classId); where.push(`c.class_id = $${p.length}`); }
    if (branchId) { p.push(branchId); where.push(`c.branch_id = $${p.length}`); }
    if (transmission) { p.push(transmission); where.push(`c.transmission = $${p.length}`); }
    return pool.query(
      `SELECT c.*, k.name AS class_name, k.deposit, b.name AS branch_name,
              (SELECT min(daily_rate) FROM tariffs t WHERE t.class_id = c.class_id) AS rate_from
         FROM cars c JOIN car_classes k ON k.id = c.class_id JOIN branches b ON b.id = c.branch_id
        WHERE ${where.join(' AND ')}
          AND NOT EXISTS (SELECT 1 FROM bookings bk WHERE bk.car_id = c.id
                AND bk.status IN ${ACTIVE}
                AND bk.start_at < $2::timestamptz + make_interval(hours => $3)
                AND bk.end_at + make_interval(hours => $3) > $1::timestamptz)
        ORDER BY k.deposit, c.brand`, p).then((r) => r.rows);
  },

  create: async (b, db) => {
    const { rows } = await db.query(
      `INSERT INTO bookings (client_id, car_id, pickup_branch_id, return_branch_id, start_at, end_at, days,
                             base_cost, services_cost, discount_pct, total_cost, deposit, comment)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [b.clientId, b.carId, b.pickupBranchId, b.returnBranchId, b.start, b.end, b.days, b.baseCost,
        b.servicesCost, b.discountPct, b.totalCost, b.deposit, b.comment || null]);
    for (const s of b.services) {
      await db.query('INSERT INTO booking_services (booking_id, service_id, price, amount) VALUES ($1,$2,$3,$4)',
        [rows[0].id, s.id, s.price, s.amount]);
    }
    return rows[0];
  },

  services: (id) => pool.query(`SELECT bs.*, s.name, s.per_day FROM booking_services bs
                                  JOIN extra_services s ON s.id = bs.service_id WHERE bs.booking_id = $1`, [id])
    .then((r) => r.rows),

  setStatus: (id, status, managerId, db = pool, cancelFee = 0) => db.query(
    'UPDATE bookings SET status = $2, manager_id = COALESCE($3, manager_id), cancel_fee = $4 WHERE id = $1',
    [id, status, managerId, cancelFee]),

  /** Массовая отмена просроченных броней. Возвращает их идентификаторы. */
  expire: (ttlHours, noShowHours) => pool.query(
    `UPDATE bookings SET status = 'expired'
      WHERE (status = 'new' AND created_at < now() - make_interval(hours => $1))
         OR (status IN ('new','confirmed') AND start_at < now() - make_interval(hours => $2))
      RETURNING id`, [ttlHours, noShowHours]).then((r) => r.rows.map((x) => x.id)),

  counts: () => pool.query('SELECT status, count(*)::int AS n FROM bookings GROUP BY status').then((r) => r.rows),
};
