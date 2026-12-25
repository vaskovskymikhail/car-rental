import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, Client } from './http-client.js';

const NOW = Math.ceil(Date.now() / 60000) * 60000; // единая точка отсчета, округленная до минуты
const iso = (hoursFromNow) => new Date(NOW + hoursFromNow * 3600000).toISOString();
const client = new Client();
const manager = new Client();
const guest = new Client();
// Сценарий выдачи и возврата использует одну бронь. Порядок тестов важен.
let bookingId;

test('Неверный пароль не дает войти в систему', async () => {
  await guest.get('/login');
  const r = await guest.post('/login', { email: 'client@mail.by', password: 'wrong-pass1' });
  assert.equal(r.status, 401);
  assert.match(r.text, /Неверная почта или пароль/);
});

test('Запрос без CSRF-токена отклоняется', async () => {
  const r = await fetch(`${BASE}/login`, { method: 'POST', body: 'email=a&password=b',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.equal(r.status, 403);
});

test('Гость не имеет доступа к рабочему месту менеджера', async () => {
  const r = await guest.get('/manage');
  assert.equal(r.status, 302);
  assert.equal(r.location, '/login');
});

test('Регистрация отклоняет слабый пароль', async () => {
  await guest.get('/register');
  const r = await guest.post('/register', { fullName: 'Тестов Тест Тестович', email: `t${Date.now()}@mail.by`, password: 'abc', password2: 'abc' });
  assert.equal(r.status, 400);
  assert.match(r.text, /не менее 8 символов/);
});

test('Клиент оформляет бронирование', async () => {
  await client.login('client@mail.by', 'Client2026');
  const q = await client.get(`/api/quote?carId=7&start=${encodeURIComponent(iso(1))}&end=${encodeURIComponent(iso(49))}&services=1`);
  assert.equal(q.status, 200);
  assert.equal(q.json().days, 2);
  const r = await client.post('/bookings', { carId: 7, start: iso(1), end: iso(49), services: 1, returnBranchId: 3 });
  assert.equal(r.status, 302);
  bookingId = Number(r.location.split('/').pop());
  const { message } = await client.follow(r);
  assert.match(message, /оформлено/);
});

test('Повторная бронь того же автомобиля на пересекающийся период отклоняется', async () => {
  const c2 = new Client();
  await c2.login('zhuk@mail.by', 'Client2026');
  const r = await c2.post('/bookings', { carId: 7, start: iso(24), end: iso(72) });
  const { type, message } = await c2.follow(r);
  assert.equal(type, 'error');
  assert.match(message, /уже забронирован/);
});

test('Водитель младше требуемого возраста не может взять бизнес-класс', async () => {
  const c3 = new Client();
  await c3.login('young@mail.by', 'Client2026');
  const r = await c3.post('/bookings', { carId: 9, start: iso(200), end: iso(250) });
  const { message } = await c3.follow(r);
  assert.match(message, /не менее 25 лет/);
});

test('Клиент не может открыть чужое бронирование', async () => {
  const c2 = new Client();
  await c2.login('belov@mail.by', 'Client2026');
  const r = await c2.get(`/bookings/${bookingId}`);
  assert.equal(r.status, 404);
});

test('Менеджер подтверждает бронь и выдает автомобиль', async () => {
  await manager.login('manager@autoprokat.by', 'Manager2026');
  let r = await manager.post(`/manage/bookings/${bookingId}/confirm`);
  assert.match((await manager.follow(r)).message, /подтверждено/);
  r = await manager.post(`/manage/bookings/${bookingId}/issue`, { fuelOut: 8, method: 'card' });
  const { message, page } = await manager.follow(r);
  assert.match(message, /Оформлен договор ДП-/);
  assert.match(page.text, /Выдано/);
});

test('Предварительный расчет возврата с перепробегом и недоливом', async () => {
  const page = await manager.get(`/bookings/${bookingId}`);
  const start = Number(page.text.match(/name="endMileage" min="(\d+)"/)[1]);
  const r = await manager.post(`/api/bookings/${bookingId}/return-preview`,
    { endMileage: start + 700, fuelIn: 6, returnedAt: iso(49), damageAmount: 0 }, { json: true });
  const s = r.json();
  assert.equal(s.overKm, 100);
  assert.equal(s.penalties.length, 2);
});

test('Прием автомобиля закрывает договор и возвращает остаток залога', async () => {
  const page = await manager.get(`/bookings/${bookingId}`);
  const start = Number(page.text.match(/name="endMileage" min="(\d+)"/)[1]);
  const r = await manager.post(`/manage/bookings/${bookingId}/return`,
    { endMileage: start + 400, fuelIn: 8, returnedAt: iso(49), damageAmount: 0, method: 'card' });
  const { message, page: after } = await manager.follow(r);
  assert.match(message, /Автомобиль принят/);
  assert.match(after.text, /Завершено/);
});

test('Клиент отменяет новую бронь бесплатно', async () => {
  const r = await client.post('/bookings', { carId: 4, start: iso(300), end: iso(340) });
  const id = Number(r.location.split('/').pop());
  const c = await client.post(`/bookings/${id}/cancel`);
  assert.equal((await client.follow(c)).message, 'Бронирование отменено');
});

test('Отчет и экспорт CSV доступны менеджеру', async () => {
  const r = await manager.get('/reports.csv');
  assert.equal(r.status, 200);
  assert.match(r.text, /Загрузка, %/);
});
