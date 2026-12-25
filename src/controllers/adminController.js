import { UserModel } from '../models/userModel.js';
import { RefModel } from '../models/refModel.js';
import { AuditModel } from '../models/rentalModel.js';
import { ReportService } from '../services/reportService.js';
import { BackupService } from '../services/backupService.js';
import { BusinessError } from '../services/errors.js';

const num = (v) => Number(String(v).replace(',', '.'));

export const AdminController = {
  async users(req, res) {
    res.render('admin/users', { title: 'Пользователи', users: await UserModel.list() });
  },

  async setBlocked(req, res) {
    const id = Number(req.params.id);
    if (id === req.session.user.id) throw new BusinessError('Нельзя заблокировать собственную учетную запись');
    const blocked = req.body.blocked === '1';
    await UserModel.setBlocked(id, blocked);
    await AuditModel.log(req.session.user.id, blocked ? 'user.block' : 'user.unblock', 'user', id, null, req.ip);
    req.flash('ok', blocked ? 'Пользователь заблокирован' : 'Пользователь разблокирован');
    res.redirect('/admin/users');
  },

  async setRole(req, res) {
    const id = Number(req.params.id);
    if (!['admin', 'manager', 'client'].includes(req.body.role)) throw new BusinessError('Неизвестная роль');
    if (id === req.session.user.id) throw new BusinessError('Нельзя изменить собственную роль');
    await UserModel.setRole(id, req.body.role);
    await AuditModel.log(req.session.user.id, 'user.role', 'user', id, { role: req.body.role }, req.ip);
    req.flash('ok', 'Роль пользователя изменена');
    res.redirect('/admin/users');
  },

  async refs(req, res) {
    const [branches, classes, tariffs, services] = await Promise.all([
      RefModel.branches(), RefModel.classes(), RefModel.tariffs(), RefModel.services(),
    ]);
    res.render('admin/refs', { title: 'Справочники и тарифы', branches, classes, tariffs, services });
  },

  async saveBranch(req, res) {
    const { id, name, address, phone } = req.body;
    if (!name || !address) throw new BusinessError('Укажите название и адрес пункта');
    await RefModel.saveBranch({ id: Number(id) || null, name, address, phone, isActive: req.body.isActive !== '0' });
    req.flash('ok', 'Пункт проката сохранен');
    res.redirect('/admin/refs');
  },

  async saveClass(req, res) {
    const b = req.body;
    const c = { id: Number(b.id) || null, name: b.name, description: b.description, deposit: num(b.deposit),
      dailyKmLimit: Number(b.dailyKmLimit), overmileageFee: num(b.overmileageFee),
      minDriverAge: Number(b.minDriverAge), minExperience: Number(b.minExperience) };
    if (!c.name || !(c.deposit >= 0) || !(c.dailyKmLimit > 0)) throw new BusinessError('Проверьте параметры класса');
    if (c.minDriverAge < 18) throw new BusinessError('Минимальный возраст водителя — 18 лет');
    await RefModel.saveClass(c);
    req.flash('ok', 'Класс автомобилей сохранен');
    res.redirect('/admin/refs');
  },

  async saveTariff(req, res) {
    const t = { id: Number(req.body.id) || null, classId: Number(req.body.classId), minDays: Number(req.body.minDays),
      maxDays: req.body.maxDays ? Number(req.body.maxDays) : null, dailyRate: num(req.body.dailyRate) };
    if (!(t.minDays >= 1) || !(t.dailyRate > 0) || (t.maxDays && t.maxDays < t.minDays)) throw new BusinessError('Проверьте границы и ставку тарифа');
    const same = (await RefModel.tariffs(t.classId)).filter((x) => x.id !== t.id);
    const overlap = same.some((x) => t.minDays <= (x.max_days ?? Infinity) && (t.maxDays ?? Infinity) >= x.min_days);
    if (overlap) throw new BusinessError('Диапазон длительности пересекается с существующим тарифом');
    await RefModel.saveTariff(t);
    await AuditModel.log(req.session.user.id, 'tariff.save', 'tariff', t.id, t, req.ip);
    req.flash('ok', 'Тариф сохранен');
    res.redirect('/admin/refs');
  },

  async deleteTariff(req, res) {
    await RefModel.deleteTariff(Number(req.params.id));
    req.flash('ok', 'Тариф удален');
    res.redirect('/admin/refs');
  },

  async saveService(req, res) {
    const s = { id: Number(req.body.id) || null, name: req.body.name, price: num(req.body.price),
      perDay: req.body.perDay === '1', isActive: req.body.isActive !== '0' };
    if (!s.name || !(s.price >= 0)) throw new BusinessError('Проверьте название и цену услуги');
    await RefModel.saveService(s);
    req.flash('ok', 'Услуга сохранена');
    res.redirect('/admin/refs');
  },

  async reports(req, res) {
    const report = await ReportService.build(req.query.from, req.query.to);
    res.render('admin/reports', { title: 'Отчеты', report });
  },

  async reportsCsv(req, res) {
    const report = await ReportService.build(req.query.from, req.query.to);
    res.set('Content-Type', 'text/csv; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="report_${report.from}_${report.to}.csv"`)
      .send(ReportService.toCsv(report));
  },

  async backups(req, res) {
    res.render('admin/backups', { title: 'Резервное копирование', items: await BackupService.list() });
  },

  async createBackup(req, res) {
    const name = await BackupService.create();
    await BackupService.rotate(10);
    await AuditModel.log(req.session.user.id, 'backup.create', null, null, { name }, req.ip);
    req.flash('ok', `Резервная копия ${name} создана`);
    res.redirect('/admin/backups');
  },

  async downloadBackup(req, res) {
    res.download(BackupService.filePath(req.params.name));
  },

  async restoreBackup(req, res) {
    const userId = req.session.user.id;
    await BackupService.restore(req.params.name);
    await AuditModel.log(userId, 'backup.restore', null, null, { name: req.params.name }, req.ip);
    req.flash('ok', `База данных восстановлена из копии ${req.params.name}`);
    res.redirect('/admin/backups');
  },

  async deleteBackup(req, res) {
    await BackupService.remove(req.params.name);
    req.flash('ok', 'Резервная копия удалена');
    res.redirect('/admin/backups');
  },

  async audit(req, res) {
    res.render('admin/audit', { title: 'Журнал действий', items: await AuditModel.list(300) });
  },
};
