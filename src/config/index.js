import 'dotenv/config';

const required = ['SESSION_SECRET', 'ENCRYPTION_KEY'];
for (const name of required) {
  if (!process.env[name]) throw new Error(`Не задан параметр ${name} в файле .env`);
}

export default {
  port: Number(process.env.PORT) || 3000,
  env: process.env.NODE_ENV || 'development',
  db: {
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT) || 5432,
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || '',
    database: process.env.PGDATABASE || 'carrental',
  },
  pgBin: process.env.PG_BIN || '',
  sessionSecret: process.env.SESSION_SECRET,
  encryptionKey: process.env.ENCRYPTION_KEY,
  https: { port: Number(process.env.HTTPS_PORT) || 3443, key: process.env.HTTPS_KEY || '', cert: process.env.HTTPS_CERT || '' },
  rules: {
    prepHours: 2,            // технологический интервал между арендами, ч
    lateGraceMinutes: 60,    // допустимое опоздание при возврате, мин
    lateHourPct: 0.10,       // плата за час просрочки, доля суточной ставки
    lateFullDayHours: 6,     // порог оплаты просрочки за полные сутки, ч
    fuelEighthPrice: 18,     // плата за 1/8 бака, BYN
    freeCancelHours: 24,     // бесплатная отмена не позднее чем за 24 ч
    cancelFeePct: 0.10,      // плата за позднюю отмену, доля стоимости
    unconfirmedTtlHours: 24, // срок жизни неподтвержденной брони, ч
    noShowHours: 12,         // неявка клиента после начала аренды, ч
  },
};
