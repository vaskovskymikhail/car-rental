import pg from 'pg';
import config from '../config/index.js';

// NUMERIC -> Number, чтобы не работать со строками в бизнес-логике
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

export const pool = new pg.Pool({ ...config.db, max: 10 });

export const query = (text, params) => pool.query(text, params);

/** Выполняет функцию fn(client) в одной транзакции. */
export async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
