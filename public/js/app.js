const csrf = document.querySelector('meta[name="csrf-token"]')?.content;
const money = (v) => `${Number(v).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BYN`;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

$$('[data-toggle="nav"]').forEach((b) => b.addEventListener('click', () => $('#nav').classList.toggle('open')));

$$('[data-min-now]').forEach((el) => {
  const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  el.min = d.toISOString().slice(0, 16);
});

$$('form[data-confirm]').forEach((f) => f.addEventListener('submit', (e) => {
  if (!window.confirm(f.dataset.confirm)) e.preventDefault();
}));
$$('[data-confirm-btn]').forEach((b) => b.addEventListener('click', (e) => {
  if (!window.confirm(b.dataset.confirmBtn)) e.preventDefault();
}));
$$('form[data-prompt]').forEach((f) => f.addEventListener('submit', (e) => {
  const v = window.prompt(f.dataset.prompt, 'Внеплановое обслуживание');
  if (!v) { e.preventDefault(); return; }
  f.elements[f.dataset.promptField].value = v;
}));
$$('form[data-autosubmit]').forEach((f) => f.addEventListener('change', () => f.submit()));

$$('[data-filter]').forEach((input) => input.addEventListener('input', () => {
  const q = input.value.trim().toLowerCase();
  $$(`${input.dataset.filter} tbody tr`).forEach((tr) => { tr.hidden = q && !tr.textContent.toLowerCase().includes(q); });
}));

// индикатор надежности пароля и проверка совпадения
$$('[data-strength]').forEach((pw) => pw.addEventListener('input', () => {
  const v = pw.value; let s = 0;
  if (v.length >= 8) s += 1;
  if (/\d/.test(v) && /[A-Za-zА-Яа-я]/.test(v)) s += 1;
  if (v.length >= 12 || /[^A-Za-zА-Яа-я0-9]/.test(v)) s += 1;
  $('#strength').className = `strength s${s}`;
}));
$$('[data-match]').forEach((el) => el.addEventListener('input', () => {
  const other = el.form.elements[el.dataset.match];
  el.setCustomValidity(el.value === other.value ? '' : 'Пароли не совпадают');
}));

$$('[data-preview]').forEach((input) => input.addEventListener('change', () => {
  const file = input.files[0]; const box = $(input.dataset.preview);
  if (!file) return;
  const img = document.createElement('img'); img.src = URL.createObjectURL(file); box.replaceChildren(img);
}));

// Пересчёт стоимости при изменении дат и услуг
const bookingForm = $('#booking-form');
if (bookingForm) {
  const box = $('#quote');
  const update = debounce(async () => {
    const start = bookingForm.elements.start.value; const end = bookingForm.elements.end.value;
    if (!start || !end) return;
    const services = $$('input[name="services"]:checked', bookingForm).map((c) => c.value).join(',');
    const url = `/api/quote?carId=${bookingForm.dataset.car}&start=${encodeURIComponent(new Date(start).toISOString())}`
      + `&end=${encodeURIComponent(new Date(end).toISOString())}&services=${services}`;
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' } });
      const q = await r.json();
      if (!r.ok) { box.innerHTML = `<span class="warn">${q.error}</span>`; return; }
      const rows = [`<tr><td>${q.days} сут. × ${money(q.dailyRate)}</td><td>${money(q.baseCost)}</td></tr>`];
      q.services.forEach((s) => rows.push(`<tr><td>${s.name}</td><td>${money(s.amount)}</td></tr>`));
      if (q.discount > 0) rows.push(`<tr><td>Скидка «${q.loyalty.name}» ${q.discountPct} %</td><td>−${money(q.discount)}</td></tr>`);
      rows.push(`<tr class="total"><td>Итого</td><td>${money(q.totalCost)}</td></tr>`);
      rows.push(`<tr><td class="muted">Залог при получении</td><td class="muted">${money(q.deposit)}</td></tr>`);
      rows.push(`<tr><td class="muted">Лимит пробега</td><td class="muted">${q.kmLimit} км</td></tr>`);
      box.innerHTML = `<table>${rows.join('')}</table>${q.available ? '' : '<p class="warn">Автомобиль занят на выбранный период</p>'}`;
    } catch { box.textContent = 'Не удалось рассчитать стоимость'; }
  });
  bookingForm.addEventListener('input', update);
  bookingForm.addEventListener('submit', () => {
    // datetime-local не содержит часовой пояс. Серверу передаём время в UTC.
    ['start', 'end'].forEach((n) => {
      const el = bookingForm.elements[n];
      const hidden = document.createElement('input'); hidden.type = 'hidden'; hidden.name = n;
      hidden.value = new Date(el.value).toISOString(); el.removeAttribute('name'); bookingForm.append(hidden);
    });
  });
  update();
}

// Предварительный расчёт при возврате
const returnForm = $('#return-form');
if (returnForm) {
  const box = $('#return-preview');
  const preview = debounce(async () => {
    const data = Object.fromEntries(new FormData(returnForm));
    data.returnedAt = new Date(data.returnedAt).toISOString();
    const r = await fetch(`/api/bookings/${returnForm.dataset.booking}/return-preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(data),
    });
    const s = await r.json();
    if (!r.ok) { box.innerHTML = `<p class="neg">${s.error}</p>`; return; }
    const rows = [`<tr><td>Пробег за аренду</td><td>${s.kmDriven} км из ${s.kmAllowed} км</td></tr>`];
    s.penalties.forEach((p) => rows.push(`<tr><td>${p.description}</td><td class="neg">${money(p.amount)}</td></tr>`));
    rows.push(`<tr><td><b>Итого штрафов</b></td><td><b>${money(s.penaltiesTotal)}</b></td></tr>`);
    rows.push(`<tr><td>Вернуть клиенту из залога</td><td><b>${money(s.depositRefund)}</b></td></tr>`);
    if (s.extraToPay > 0) rows.push(`<tr><td class="neg">Доплата клиента сверх залога</td><td class="neg">${money(s.extraToPay)}</td></tr>`);
    rows.push(`<tr><td>Итоговая стоимость аренды</td><td><b>${money(s.finalCost)}</b></td></tr>`);
    box.innerHTML = `<table>${rows.join('')}</table>`;
  });
  returnForm.addEventListener('input', preview);
  returnForm.addEventListener('submit', () => {
    const el = returnForm.elements.returnedAt;
    const hidden = document.createElement('input'); hidden.type = 'hidden'; hidden.name = 'returnedAt';
    hidden.value = new Date(el.value).toISOString(); el.removeAttribute('name'); returnForm.append(hidden);
  });
  preview();
}

// полосы загрузки и график выручки
$$('.bar span[data-width]').forEach((s) => { requestAnimationFrame(() => { s.style.width = `${s.dataset.width}%`; }); });
const chartData = $('#revenue-data');
if (chartData && window.Chart) {
  const days = JSON.parse(chartData.textContent);
  new window.Chart($('#revenue-chart'), {
    type: 'bar',
    data: {
      labels: days.map((d) => new Date(d.day).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })),
      datasets: [
        { label: 'Аренда, BYN', data: days.map((d) => d.rent || 0), backgroundColor: '#2563b0', stack: 's' },
        { label: 'Штрафы, BYN', data: days.map((d) => d.penalties || 0), backgroundColor: '#f28c28', stack: 's' },
      ],
    },
    options: { responsive: true, animation: false, plugins: { legend: { position: 'bottom' } }, scales: { x: { stacked: true }, y: { stacked: true } } },
  });
}
