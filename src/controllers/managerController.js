import { BookingModel } from '../models/bookingModel.js';
import { CarModel, ImageModel } from '../models/carModel.js';
import { RefModel } from '../models/refModel.js';
import { MaintenanceModel, AuditModel } from '../models/rentalModel.js';
import { ReportModel } from '../models/reportModel.js';
import { BookingService } from '../services/bookingService.js';
import { RentalService } from '../services/rentalService.js';
import { BusinessError } from '../services/errors.js';

const PLATE_RE = /^\d{4} [A-ZА-Я]{2}-\d$/i;

export const ManagerController = {
  async dashboard(req, res) {
    const status = req.query.status || '';
    const [stats, bookings, counts] = await Promise.all([
      ReportModel.dashboard(), BookingModel.list({ status: status || undefined }), BookingModel.counts(),
    ]);
    res.render('manager/dashboard', { title: 'Рабочее место менеджера', stats, bookings, status,
      counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) });
  },

  async confirm(req, res) {
    await BookingService.confirm(Number(req.params.id), req.session.user, req.ip);
    req.flash('ok', 'Бронирование подтверждено');
    res.redirect(`/bookings/${req.params.id}`);
  },

  async cancel(req, res) {
    await BookingService.cancel(Number(req.params.id), req.session.user, req.ip);
    req.flash('ok', 'Бронирование отменено');
    res.redirect(`/bookings/${req.params.id}`);
  },

  async issue(req, res) {
    const r = await RentalService.issue(Number(req.params.id), req.body, req.session.user, req.ip);
    req.flash('ok', `Автомобиль выдан. Оформлен договор ${r.contract_no}`);
    res.redirect(`/bookings/${req.params.id}`);
  },

  async previewReturn(req, res) {
    res.json(await RentalService.previewReturn(Number(req.params.id), req.body));
  },

  async acceptReturn(req, res) {
    const { settlement: s, service } = await RentalService.acceptReturn(Number(req.params.id), req.body, req.session.user, req.ip);
    let msg = `Автомобиль принят. Штрафы: ${s.penaltiesTotal.toFixed(2)} BYN, возврат залога: ${s.depositRefund.toFixed(2)} BYN`;
    if (s.extraToPay > 0) msg += `, доплата клиента: ${s.extraToPay.toFixed(2)} BYN`;
    if (service) msg += '. Автомобиль направлен на техническое обслуживание';
    req.flash('ok', msg);
    res.redirect(`/bookings/${req.params.id}`);
  },

  async cars(req, res) {
    const f = { classId: req.query.classId || '', branchId: req.query.branchId || '', status: req.query.status || '' };
    const [cars, classes, branches] = await Promise.all([CarModel.list(f), RefModel.classes(), RefModel.branches()]);
    res.render('manager/cars', { title: 'Автопарк', cars, classes, branches, f });
  },

  async carForm(req, res) {
    const car = req.params.id ? await CarModel.findById(Number(req.params.id)) : null;
    if (req.params.id && !car) throw new BusinessError('Автомобиль не найден', 404);
    const [classes, branches] = await Promise.all([RefModel.classes(), RefModel.branches(true)]);
    res.render('manager/car-form', { title: car ? 'Редактирование автомобиля' : 'Новый автомобиль', car, classes, branches });
  },

  async saveCar(req, res) {
    const b = req.body;
    const c = {
      id: Number(req.params.id) || null, classId: Number(b.classId), branchId: Number(b.branchId),
      brand: (b.brand || '').trim(), model: (b.model || '').trim(), year: Number(b.year),
      plate: (b.plate || '').trim().toUpperCase(), vin: (b.vin || '').trim().toUpperCase(), color: b.color,
      transmission: b.transmission, fuel: b.fuel, seats: Number(b.seats), mileage: Number(b.mileage),
      serviceIntervalKm: Number(b.serviceIntervalKm) || 10000,
    };
    if (!c.brand || !c.model) throw new BusinessError('Укажите марку и модель');
    if (!PLATE_RE.test(c.plate)) throw new BusinessError('Госномер в формате 1234 AB-7');
    if (c.vin && !/^[A-HJ-NPR-Z0-9]{17}$/.test(c.vin)) throw new BusinessError('VIN должен содержать 17 символов (без I, O, Q)');
    if (c.year < 2000 || c.year > new Date().getFullYear() + 1) throw new BusinessError('Некорректный год выпуска');
    const saved = await CarModel.save(c);
    if (req.file) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(req.file.mimetype)) throw new BusinessError('Допустимы изображения JPEG, PNG, WEBP');
      const imageId = await ImageModel.create(req.file.mimetype, req.file.buffer);
      await CarModel.setImage(saved.id, imageId);
    }
    await AuditModel.log(req.session.user.id, c.id ? 'car.update' : 'car.create', 'car', saved.id, { plate: c.plate }, req.ip);
    req.flash('ok', 'Данные автомобиля сохранены');
    res.redirect('/manage/cars');
  },

  async decommission(req, res) {
    const car = await CarModel.findById(Number(req.params.id));
    if (!car || car.status !== 'available') throw new BusinessError('Списать можно только свободный автомобиль');
    const busy = await BookingModel.overlapping(car.id, new Date(), new Date('2100-01-01'), 0);
    if (busy.length) throw new BusinessError('У автомобиля есть активные бронирования');
    await CarModel.setStatus(car.id, 'decommissioned');
    await AuditModel.log(req.session.user.id, 'car.decommission', 'car', car.id, null, req.ip);
    req.flash('ok', 'Автомобиль списан');
    res.redirect('/manage/cars');
  },

  async sendToService(req, res) {
    await RentalService.sendToService(Number(req.params.id), req.body.reason, req.session.user, req.ip);
    req.flash('ok', 'Автомобиль направлен на обслуживание');
    res.redirect('/manage/maintenance');
  },

  async maintenance(req, res) {
    res.render('manager/maintenance', { title: 'Техническое обслуживание', items: await MaintenanceModel.list() });
  },

  async finishService(req, res) {
    await RentalService.finishService(Number(req.params.id), req.body.cost, req.session.user, req.ip);
    req.flash('ok', 'Обслуживание завершено, автомобиль возвращен в парк');
    res.redirect('/manage/maintenance');
  },
};
