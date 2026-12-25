import { pool } from '../db/pool.js';

export const RentalModel = {
  byBooking: (bookingId, db = pool) =>
    db.query(`SELECT r.*, i.full_name AS issued_name, rc.full_name AS received_name FROM rentals r
                JOIN users i ON i.id = r.issued_by LEFT JOIN users rc ON rc.id = r.received_by
               WHERE r.booking_id = $1`, [bookingId]).then((x) => x.rows[0]),

  create: ({ bookingId, contractNo, issuedBy, startMileage, fuelOut }, db) => db.query(
    `INSERT INTO rentals (booking_id, contract_no, issued_by, start_mileage, fuel_out)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`, [bookingId, contractNo, issuedBy, startMileage, fuelOut])
    .then((r) => r.rows[0]),

  close: (id, f, db) => db.query(
    `UPDATE rentals SET returned_at = $8, received_by = $2, end_mileage = $3, fuel_in = $4,
            damage_note = $5, penalties_total = $6, final_cost = $7 WHERE id = $1 RETURNING *`,
    [id, f.receivedBy, f.endMileage, f.fuelIn, f.damageNote || null, f.penaltiesTotal, f.finalCost, f.returnedAt])
    .then((r) => r.rows[0]),

  addPenalty: (rentalId, type, amount, description, db) =>
    db.query('INSERT INTO penalties (rental_id, type, amount, description) VALUES ($1,$2,$3,$4)',
      [rentalId, type, amount, description]),

  penalties: (rentalId) => pool.query('SELECT * FROM penalties WHERE rental_id = $1 ORDER BY id', [rentalId])
    .then((r) => r.rows),

  nextContractNo: (db) => db.query(
    `SELECT 'ДП-' || to_char(now(), 'YYYY') || '-' || lpad((count(*) + 1)::text, 5, '0') AS no
       FROM rentals WHERE date_trunc('year', issued_at) = date_trunc('year', now())`).then((r) => r.rows[0].no),
};

export const PaymentModel = {
  create: ({ bookingId, amount, kind, method, userId }, db = pool) => db.query(
    'INSERT INTO payments (booking_id, amount, kind, method, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [bookingId, amount, kind, method, userId]).then((r) => r.rows[0]),
  byBooking: (bookingId) => pool.query(`SELECT p.*, u.full_name AS cashier FROM payments p
                                          LEFT JOIN users u ON u.id = p.created_by
                                         WHERE booking_id = $1 ORDER BY p.id`, [bookingId]).then((r) => r.rows),
};

export const MaintenanceModel = {
  open: (carId, reason, mileage, db = pool) => db.query(
    'INSERT INTO maintenance (car_id, reason, mileage) VALUES ($1,$2,$3) RETURNING *', [carId, reason, mileage])
    .then((r) => r.rows[0]),
  findById: (id, db = pool) => db.query('SELECT * FROM maintenance WHERE id = $1 FOR UPDATE', [id]).then((r) => r.rows[0]),
  finish: (id, cost, db) => db.query(
    'UPDATE maintenance SET finished_at = now(), cost = $2 WHERE id = $1 RETURNING *', [id, cost]).then((r) => r.rows[0]),
  list: () => pool.query(`SELECT m.*, c.brand, c.model, c.plate FROM maintenance m JOIN cars c ON c.id = m.car_id
                           ORDER BY m.finished_at IS NOT NULL, m.started_at DESC LIMIT 100`).then((r) => r.rows),
};

export const AuditModel = {
  log: (userId, action, entity, entityId, details, ip, db = pool) => db.query(
    'INSERT INTO audit_log (user_id, action, entity, entity_id, details, ip) VALUES ($1,$2,$3,$4,$5,$6)',
    [userId || null, action, entity || null, entityId || null, details ? JSON.stringify(details) : null, ip || null]),
  list: (limit = 200) => pool.query(`SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
                                      ORDER BY a.id DESC LIMIT $1`, [limit]).then((r) => r.rows),
};
