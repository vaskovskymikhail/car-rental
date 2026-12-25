import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { requireRole, wrap } from '../middleware/security.js';
import { PublicController as P } from '../controllers/publicController.js';
import { ClientController as C } from '../controllers/clientController.js';
import { ManagerController as M } from '../controllers/managerController.js';
import { AdminController as A } from '../controllers/adminController.js';

const r = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
  message: 'Слишком много попыток входа. Повторите через 15 минут' });

const staff = requireRole('manager', 'admin');
const admin = requireRole('admin');
const client = requireRole('client');
const any = requireRole();

// гость
r.get('/', wrap(P.home));
r.get('/cars', wrap(P.catalog));
r.get('/cars/:id(\\d+)', wrap(P.car));
r.get('/images/:id(\\d+)', wrap(P.image));
r.get('/terms', P.about);
r.get('/login', P.loginForm);
r.post('/login', loginLimiter, wrap(P.login));
r.get('/register', P.registerForm);
r.post('/register', wrap(P.register));
r.post('/logout', P.logout);
r.get('/api/quote', wrap(C.apiQuote));

// клиент
r.get('/profile', client, wrap(C.profile));
r.post('/profile', client, wrap(C.saveProfile));
r.post('/profile/password', any, wrap(C.changePassword));
r.post('/bookings', client, wrap(C.createBooking));
r.get('/bookings/:id(\\d+)', any, wrap(C.booking));
r.post('/bookings/:id(\\d+)/cancel', client, wrap(C.cancel));

// менеджер (и администратор)
r.get('/manage', staff, wrap(M.dashboard));
r.post('/manage/bookings/:id(\\d+)/confirm', staff, wrap(M.confirm));
r.post('/manage/bookings/:id(\\d+)/cancel', staff, wrap(M.cancel));
r.post('/manage/bookings/:id(\\d+)/issue', staff, wrap(M.issue));
r.post('/api/bookings/:id(\\d+)/return-preview', staff, wrap(M.previewReturn));
r.post('/manage/bookings/:id(\\d+)/return', staff, wrap(M.acceptReturn));
r.get('/manage/cars', staff, wrap(M.cars));
r.get('/manage/cars/new', staff, wrap(M.carForm));
r.get('/manage/cars/:id(\\d+)/edit', staff, wrap(M.carForm));
r.post('/manage/cars', staff, upload.single('image'), wrap(M.saveCar));
r.post('/manage/cars/:id(\\d+)', staff, upload.single('image'), wrap(M.saveCar));
r.post('/manage/cars/:id(\\d+)/decommission', staff, wrap(M.decommission));
r.post('/manage/cars/:id(\\d+)/service', staff, wrap(M.sendToService));
r.get('/manage/maintenance', staff, wrap(M.maintenance));
r.post('/manage/maintenance/:id(\\d+)/finish', staff, wrap(M.finishService));
r.get('/reports', staff, wrap(A.reports));
r.get('/reports.csv', staff, wrap(A.reportsCsv));

// администратор
r.get('/admin/users', admin, wrap(A.users));
r.post('/admin/users/:id(\\d+)/block', admin, wrap(A.setBlocked));
r.post('/admin/users/:id(\\d+)/role', admin, wrap(A.setRole));
r.get('/admin/refs', admin, wrap(A.refs));
r.post('/admin/branches', admin, wrap(A.saveBranch));
r.post('/admin/classes', admin, wrap(A.saveClass));
r.post('/admin/tariffs', admin, wrap(A.saveTariff));
r.post('/admin/tariffs/:id(\\d+)/delete', admin, wrap(A.deleteTariff));
r.post('/admin/services', admin, wrap(A.saveService));
r.get('/admin/backups', admin, wrap(A.backups));
r.post('/admin/backups', admin, wrap(A.createBackup));
r.get('/admin/backups/:name/download', admin, wrap(A.downloadBackup));
r.post('/admin/backups/:name/restore', admin, wrap(A.restoreBackup));
r.post('/admin/backups/:name/delete', admin, wrap(A.deleteBackup));
r.get('/admin/audit', admin, wrap(A.audit));

export default r;
