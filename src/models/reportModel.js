import { pool } from '../db/pool.js';

export const ReportModel = {
  /** Поступления по дням и видам платежей за период */
  revenueByDay: (from, to) => pool.query(
    `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
            sum(amount) FILTER (WHERE kind = 'rent')                      AS rent,
            sum(amount) FILTER (WHERE kind IN ('penalty', 'cancel_fee'))  AS penalties
       FROM payments
      WHERE created_at >= $1::date AND created_at < $2::date + 1 AND kind IN ('rent','penalty','cancel_fee')
      GROUP BY 1 ORDER BY 1`, [from, to]).then((r) => r.rows),

  /** Выручка по пунктам выдачи */
  revenueByBranch: (from, to) => pool.query(
    `SELECT b.name, count(DISTINCT p.booking_id)::int AS bookings, coalesce(sum(p.amount), 0) AS revenue
       FROM branches b
       LEFT JOIN bookings bk ON bk.pickup_branch_id = b.id
       LEFT JOIN payments p ON p.booking_id = bk.id AND p.kind IN ('rent','penalty','cancel_fee')
            AND p.created_at >= $1::date AND p.created_at < $2::date + 1
      GROUP BY b.id ORDER BY revenue DESC`, [from, to]).then((r) => r.rows),

  /** Арендованные часы по каждому автомобилю, пересекающиеся с периодом */
  rentedHours: (from, to) => pool.query(
    `SELECT c.id, c.brand, c.model, c.plate, k.name AS class_name,
            coalesce(sum(extract(epoch FROM (
              least(coalesce(r.returned_at, now()), $2::date + 1) - greatest(r.issued_at, $1::date)
            )) / 3600) FILTER (WHERE r.id IS NOT NULL), 0) AS hours,
            count(r.id)::int AS rentals
       FROM cars c JOIN car_classes k ON k.id = c.class_id
       LEFT JOIN bookings bk ON bk.car_id = c.id
       LEFT JOIN rentals r ON r.booking_id = bk.id AND r.issued_at < $2::date + 1
            AND coalesce(r.returned_at, now()) > $1::date
      WHERE c.status <> 'decommissioned'
      GROUP BY c.id, k.name ORDER BY hours DESC`, [from, to]).then((r) => r.rows),

  dashboard: () => pool.query(
    `SELECT (SELECT count(*) FROM cars WHERE status = 'available')::int   AS cars_free,
            (SELECT count(*) FROM cars WHERE status = 'rented')::int      AS cars_rented,
            (SELECT count(*) FROM cars WHERE status = 'maintenance')::int AS cars_service,
            (SELECT count(*) FROM bookings WHERE status = 'new')::int     AS bookings_new,
            (SELECT count(*) FROM bookings bk WHERE status = 'issued' AND end_at < now())::int AS overdue,
            (SELECT coalesce(sum(amount),0) FROM payments WHERE kind IN ('rent','penalty','cancel_fee')
                AND created_at >= date_trunc('month', now())) AS month_revenue`).then((r) => r.rows[0]),
};
