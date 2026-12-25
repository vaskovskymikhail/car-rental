import { ReportModel } from '../models/reportModel.js';
import { BusinessError, round2 } from './errors.js';

function period(from, to) {
  const today = new Date();
  const f = from || new Date(today.getFullYear(), today.getMonth() - 2, 1).toISOString().slice(0, 10);
  const t = to || today.toISOString().slice(0, 10);
  if (f > t) throw new BusinessError('Начало периода позже его окончания');
  return { from: f, to: t };
}

export const ReportService = {
  async build(fromInput, toInput) {
    const { from, to } = period(fromInput, toInput);
    const [days, branches, cars] = await Promise.all([
      ReportModel.revenueByDay(from, to), ReportModel.revenueByBranch(from, to), ReportModel.rentedHours(from, to),
    ]);
    const periodHours = ((new Date(to) - new Date(from)) / 3600000) + 24;
    const utilization = cars.map((c) => ({ ...c, hours: round2(c.hours), pct: round2(Math.min(100, (c.hours / periodHours) * 100)) }));
    const totalRent = round2(days.reduce((s, d) => s + Number(d.rent || 0), 0));
    const totalPenalties = round2(days.reduce((s, d) => s + Number(d.penalties || 0), 0));
    const avgUtil = utilization.length ? round2(utilization.reduce((s, c) => s + c.pct, 0) / utilization.length) : 0;
    return { from, to, days, branches, utilization, totalRent, totalPenalties, total: round2(totalRent + totalPenalties), avgUtil };
  },

  /** Формирует CSV (разделитель «;», BOM для корректного открытия в Excel) */
  toCsv(report) {
    const rows = [['Отчет за период', report.from, report.to], [],
      ['Дата', 'Аренда, BYN', 'Штрафы, BYN'],
      ...report.days.map((d) => [d.day, d.rent || 0, d.penalties || 0]), [],
      ['Автомобиль', 'Гос. номер', 'Класс', 'Аренд', 'Часов в аренде', 'Загрузка, %'],
      ...report.utilization.map((c) => [`${c.brand} ${c.model}`, c.plate, c.class_name, c.rentals, c.hours, c.pct])];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    return '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n');
  },
};
