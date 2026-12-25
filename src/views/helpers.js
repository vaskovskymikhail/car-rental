export const STATUS = {
  booking: {
    new: ['Новое', 'info'], confirmed: ['Подтверждено', 'ok'], issued: ['Выдано', 'warn'],
    closed: ['Завершено', 'muted'], cancelled: ['Отменено', 'danger'], expired: ['Аннулировано', 'danger'],
  },
  car: {
    available: ['Свободен', 'ok'], rented: ['В аренде', 'warn'], maintenance: ['На ТО', 'danger'],
    decommissioned: ['Списан', 'muted'],
  },
  role: { admin: 'Администратор', manager: 'Менеджер', client: 'Клиент' },
  payment: {
    rent: 'Оплата аренды', deposit: 'Залог', penalty: 'Штраф (удержание)', refund: 'Возврат залога',
    cancel_fee: 'Плата за отмену',
  },
  method: { cash: 'Наличные', card: 'Карта' },
  penalty: { late: 'Просрочка', overmileage: 'Перепробег', fuel: 'Топливо', damage: 'Повреждения', cancel: 'Отмена' },
};

export const helpers = {
  STATUS,
  money: (v) => `${Number(v || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BYN`,
  date: (d) => (d ? new Date(d).toLocaleDateString('ru-RU') : '—'),
  dateTime: (d) => (d ? new Date(d).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—'),
  // значение для <input type="datetime-local">
  inputDT: (d) => {
    if (!d) return '';
    const x = new Date(d);
    return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  },
  inputDate: (d) => {
    if (!d) return '';
    const x = new Date(d);
    return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  },
  badge: (group, key) => {
    const [label, cls] = STATUS[group][key] || [key, 'muted'];
    return `<span class="badge badge-${cls}">${label}</span>`;
  },
  fuel: (n) => `${n}/8`,
};
