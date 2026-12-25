-- При повторном запуске таблицы приложения будут пересозданы.

CREATE EXTENSION IF NOT EXISTS btree_gist;

DROP TABLE IF EXISTS audit_log, payments, penalties, rentals, booking_services,
  bookings, maintenance, cars, images, tariffs, extra_services, car_classes,
  branches, client_profiles, users, "session" CASCADE;

-- Пользователи системы (все роли)
CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  email         VARCHAR(120) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  full_name     VARCHAR(150) NOT NULL,
  phone         VARCHAR(30),
  role          VARCHAR(10)  NOT NULL DEFAULT 'client'
                CHECK (role IN ('admin', 'manager', 'client')),
  is_blocked    BOOLEAN      NOT NULL DEFAULT FALSE,
  failed_logins INTEGER      NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- В анкете шифруются номера паспорта и водительского удостоверения
CREATE TABLE client_profiles (
  user_id         INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  birth_date      DATE,
  passport_enc    TEXT,            -- AES-256-GCM
  license_enc     TEXT,            -- AES-256-GCM
  license_issued  DATE,
  completed_rentals INTEGER NOT NULL DEFAULT 0 CHECK (completed_rentals >= 0),
  total_spent     NUMERIC(12,2) NOT NULL DEFAULT 0
);

-- Пункты проката
CREATE TABLE branches (
  id        SERIAL PRIMARY KEY,
  name      VARCHAR(100) NOT NULL UNIQUE,
  address   VARCHAR(200) NOT NULL,
  phone     VARCHAR(30),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- Классы автомобилей и условия аренды
CREATE TABLE car_classes (
  id                SERIAL PRIMARY KEY,
  name              VARCHAR(50) NOT NULL UNIQUE,
  description       TEXT,
  deposit           NUMERIC(10,2) NOT NULL CHECK (deposit >= 0),
  daily_km_limit    INTEGER NOT NULL DEFAULT 300 CHECK (daily_km_limit > 0),
  overmileage_fee   NUMERIC(8,2) NOT NULL DEFAULT 0.30 CHECK (overmileage_fee >= 0),
  min_driver_age    INTEGER NOT NULL DEFAULT 21,
  min_experience    INTEGER NOT NULL DEFAULT 2
);

-- Тарифная сетка: суточная ставка зависит от длительности аренды
CREATE TABLE tariffs (
  id         SERIAL PRIMARY KEY,
  class_id   INTEGER NOT NULL REFERENCES car_classes(id) ON DELETE CASCADE,
  min_days   INTEGER NOT NULL CHECK (min_days >= 1),
  max_days   INTEGER CHECK (max_days IS NULL OR max_days >= min_days),
  daily_rate NUMERIC(10,2) NOT NULL CHECK (daily_rate > 0),
  UNIQUE (class_id, min_days)
);

-- Дополнительные услуги (детское кресло, навигатор, страховка ...)
CREATE TABLE extra_services (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(100) NOT NULL UNIQUE,
  price       NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  per_day     BOOLEAN NOT NULL DEFAULT TRUE,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE
);

-- Ресурсные данные (изображения автомобилей)
CREATE TABLE images (
  id         SERIAL PRIMARY KEY,
  mime_type  VARCHAR(50) NOT NULL,
  data       BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Автопарк
CREATE TABLE cars (
  id                  SERIAL PRIMARY KEY,
  class_id            INTEGER NOT NULL REFERENCES car_classes(id) ON DELETE RESTRICT,
  branch_id           INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  image_id            INTEGER REFERENCES images(id) ON DELETE SET NULL,
  brand               VARCHAR(50) NOT NULL,
  model               VARCHAR(50) NOT NULL,
  year                INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  plate               VARCHAR(15) NOT NULL UNIQUE,
  vin                 CHAR(17) UNIQUE,
  color               VARCHAR(30),
  transmission        VARCHAR(10) NOT NULL CHECK (transmission IN ('АКПП', 'МКПП')),
  fuel                VARCHAR(15) NOT NULL,
  seats               INTEGER NOT NULL DEFAULT 5 CHECK (seats BETWEEN 2 AND 9),
  mileage             INTEGER NOT NULL DEFAULT 0 CHECK (mileage >= 0),
  last_service_km     INTEGER NOT NULL DEFAULT 0 CHECK (last_service_km >= 0),
  service_interval_km INTEGER NOT NULL DEFAULT 10000 CHECK (service_interval_km > 0),
  status              VARCHAR(15) NOT NULL DEFAULT 'available'
                      CHECK (status IN ('available', 'rented', 'maintenance', 'decommissioned'))
);

-- Бронирования
CREATE TABLE bookings (
  id               SERIAL PRIMARY KEY,
  client_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  car_id           INTEGER NOT NULL REFERENCES cars(id) ON DELETE RESTRICT,
  pickup_branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  return_branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  start_at         TIMESTAMPTZ NOT NULL,
  end_at           TIMESTAMPTZ NOT NULL,
  days             INTEGER NOT NULL CHECK (days >= 1),
  base_cost        NUMERIC(10,2) NOT NULL,
  services_cost    NUMERIC(10,2) NOT NULL DEFAULT 0,
  discount_pct     NUMERIC(5,2)  NOT NULL DEFAULT 0,
  total_cost       NUMERIC(10,2) NOT NULL,
  deposit          NUMERIC(10,2) NOT NULL,
  status           VARCHAR(10) NOT NULL DEFAULT 'new'
                   CHECK (status IN ('new', 'confirmed', 'issued', 'closed', 'cancelled', 'expired')),
  cancel_fee       NUMERIC(10,2) NOT NULL DEFAULT 0,
  comment          TEXT,
  manager_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_at > start_at),
  -- один автомобиль не может быть забронирован на пересекающиеся периоды
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    car_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&
  ) WHERE (status IN ('new', 'confirmed', 'issued'))
);

-- Услуги, выбранные в бронировании (связь многие-ко-многим)
CREATE TABLE booking_services (
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES extra_services(id) ON DELETE RESTRICT,
  price      NUMERIC(10,2) NOT NULL,
  amount     NUMERIC(10,2) NOT NULL,
  PRIMARY KEY (booking_id, service_id)
);

-- Договор проката (факт выдачи и возврата автомобиля)
CREATE TABLE rentals (
  id             SERIAL PRIMARY KEY,
  booking_id     INTEGER NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE RESTRICT,
  contract_no    VARCHAR(20) NOT NULL UNIQUE,
  issued_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  issued_by      INTEGER NOT NULL REFERENCES users(id),
  start_mileage  INTEGER NOT NULL CHECK (start_mileage >= 0),
  fuel_out       INTEGER NOT NULL CHECK (fuel_out BETWEEN 0 AND 8),
  returned_at    TIMESTAMPTZ,
  received_by    INTEGER REFERENCES users(id),
  end_mileage    INTEGER,
  fuel_in        INTEGER CHECK (fuel_in BETWEEN 0 AND 8),
  damage_note    TEXT,
  penalties_total NUMERIC(10,2) NOT NULL DEFAULT 0,
  final_cost     NUMERIC(10,2),
  CHECK (end_mileage IS NULL OR end_mileage >= start_mileage)
);

-- Штрафы и доплаты
CREATE TABLE penalties (
  id          SERIAL PRIMARY KEY,
  rental_id   INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
  type        VARCHAR(15) NOT NULL CHECK (type IN ('late', 'overmileage', 'fuel', 'damage', 'cancel')),
  amount      NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
  description VARCHAR(200)
);

-- Платежи
CREATE TABLE payments (
  id          SERIAL PRIMARY KEY,
  booking_id  INTEGER NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
  amount      NUMERIC(10,2) NOT NULL,
  kind        VARCHAR(12) NOT NULL CHECK (kind IN ('rent', 'deposit', 'penalty', 'refund', 'cancel_fee')),
  method      VARCHAR(6)  NOT NULL CHECK (method IN ('cash', 'card')),
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Техническое обслуживание
CREATE TABLE maintenance (
  id          SERIAL PRIMARY KEY,
  car_id      INTEGER NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
  reason      VARCHAR(200) NOT NULL,
  mileage     INTEGER NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  cost        NUMERIC(10,2),
  CHECK (finished_at IS NULL OR finished_at >= started_at)
);

-- Журнал действий пользователей
CREATE TABLE audit_log (
  id         BIGSERIAL PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     VARCHAR(50) NOT NULL,
  entity     VARCHAR(30),
  entity_id  INTEGER,
  details    JSONB,
  ip         VARCHAR(45),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Хранилище сессий (connect-pg-simple)
CREATE TABLE "session" (
  sid    VARCHAR NOT NULL PRIMARY KEY,
  sess   JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);

CREATE INDEX idx_session_expire  ON "session"(expire);
CREATE INDEX idx_cars_status     ON cars(status);
CREATE INDEX idx_bookings_client ON bookings(client_id);
CREATE INDEX idx_bookings_status ON bookings(status);
CREATE INDEX idx_payments_date   ON payments(created_at);
CREATE INDEX idx_audit_date      ON audit_log(created_at);
