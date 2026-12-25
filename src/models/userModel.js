import { pool } from '../db/pool.js';

export const UserModel = {
  findByEmail: (email, db = pool) =>
    db.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email]).then((r) => r.rows[0]),

  findById: (id, db = pool) =>
    db.query(`SELECT u.*, p.birth_date, p.passport_enc, p.license_enc, p.license_issued,
                     p.completed_rentals, p.total_spent
                FROM users u LEFT JOIN client_profiles p ON p.user_id = u.id
               WHERE u.id = $1`, [id]).then((r) => r.rows[0]),

  create: async ({ email, passwordHash, fullName, phone, role = 'client' }, db = pool) => {
    const { rows } = await db.query(
      `INSERT INTO users (email, password_hash, full_name, phone, role)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`, [email, passwordHash, fullName, phone, role]);
    if (role === 'client') await db.query('INSERT INTO client_profiles (user_id) VALUES ($1)', [rows[0].id]);
    return rows[0];
  },

  updateProfile: async (id, { fullName, phone, birthDate, passportEnc, licenseEnc, licenseIssued }, db = pool) => {
    await db.query('UPDATE users SET full_name = $2, phone = $3 WHERE id = $1', [id, fullName, phone]);
    await db.query(
      `INSERT INTO client_profiles (user_id, birth_date, passport_enc, license_enc, license_issued)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET birth_date = EXCLUDED.birth_date,
              passport_enc = COALESCE(EXCLUDED.passport_enc, client_profiles.passport_enc),
              license_enc = COALESCE(EXCLUDED.license_enc, client_profiles.license_enc),
              license_issued = EXCLUDED.license_issued`,
      [id, birthDate || null, passportEnc, licenseEnc, licenseIssued || null]);
  },

  /** Учет неудачных попыток входа: после 5 ошибок учетная запись блокируется */
  registerFailedLogin: (id) =>
    pool.query(`UPDATE users SET failed_logins = failed_logins + 1,
                is_blocked = (failed_logins + 1 >= 5) WHERE id = $1 RETURNING is_blocked`, [id])
      .then((r) => r.rows[0]),

  resetFailedLogins: (id) => pool.query('UPDATE users SET failed_logins = 0 WHERE id = $1', [id]),

  list: () => pool.query(`SELECT u.*, p.completed_rentals, p.total_spent FROM users u
                            LEFT JOIN client_profiles p ON p.user_id = u.id ORDER BY u.role, u.full_name`)
    .then((r) => r.rows),

  setBlocked: (id, blocked) =>
    pool.query('UPDATE users SET is_blocked = $2, failed_logins = 0 WHERE id = $1', [id, blocked]),

  setRole: (id, role) => pool.query('UPDATE users SET role = $2 WHERE id = $1', [id, role]),

  incrementStats: (id, amount, db = pool) =>
    db.query(`UPDATE client_profiles SET completed_rentals = completed_rentals + 1,
              total_spent = total_spent + $2 WHERE user_id = $1`, [id, amount]),
};
