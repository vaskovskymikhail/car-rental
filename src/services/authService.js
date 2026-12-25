import bcrypt from 'bcryptjs';
import { UserModel } from '../models/userModel.js';
import { AuditModel } from '../models/rentalModel.js';
import { BusinessError } from './errors.js';
import { encrypt } from './cryptoService.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

/** Требования к паролю: не менее 8 символов, буквы и цифры */
export function validatePassword(pw) {
  if (!pw || pw.length < 8) return 'Пароль должен содержать не менее 8 символов';
  if (!/[A-Za-zА-Яа-я]/.test(pw) || !/\d/.test(pw)) return 'Пароль должен содержать буквы и цифры';
  return null;
}

export const AuthService = {
  async register({ email, password, password2, fullName, phone }, ip) {
    email = (email || '').trim().toLowerCase();
    fullName = (fullName || '').trim();
    if (!EMAIL_RE.test(email)) throw new BusinessError('Некорректный адрес электронной почты');
    if (fullName.length < 5) throw new BusinessError('Укажите фамилию, имя и отчество');
    if (phone && !PHONE_RE.test(phone)) throw new BusinessError('Некорректный номер телефона');
    const pwErr = validatePassword(password);
    if (pwErr) throw new BusinessError(pwErr);
    if (password !== password2) throw new BusinessError('Пароли не совпадают');
    if (await UserModel.findByEmail(email)) throw new BusinessError('Пользователь с такой почтой уже зарегистрирован');
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await UserModel.create({ email, passwordHash, fullName, phone });
    await AuditModel.log(user.id, 'user.register', 'user', user.id, null, ip);
    return user;
  },

  async login(email, password, ip) {
    const user = await UserModel.findByEmail((email || '').trim());
    if (!user) throw new BusinessError('Неверная почта или пароль', 401);
    if (user.is_blocked) throw new BusinessError('Учетная запись заблокирована. Обратитесь к администратору', 403);
    const ok = await bcrypt.compare(password || '', user.password_hash);
    if (!ok) {
      const r = await UserModel.registerFailedLogin(user.id);
      await AuditModel.log(user.id, 'auth.fail', 'user', user.id, null, ip);
      throw new BusinessError(r.is_blocked ? 'Превышено число попыток входа. Учетная запись заблокирована'
        : 'Неверная почта или пароль', 401);
    }
    await UserModel.resetFailedLogins(user.id);
    await AuditModel.log(user.id, 'auth.login', 'user', user.id, null, ip);
    return { id: user.id, email: user.email, fullName: user.full_name, role: user.role };
  },

  async updateProfile(userId, f) {
    const fullName = (f.fullName || '').trim();
    if (fullName.length < 5) throw new BusinessError('Укажите фамилию, имя и отчество');
    if (f.phone && !PHONE_RE.test(f.phone)) throw new BusinessError('Некорректный номер телефона');
    if (f.passport && !/^[A-ZА-Я]{2}\d{7}$/i.test(f.passport.trim())) throw new BusinessError('Номер паспорта: две буквы и семь цифр, например MP1234567');
    if (f.license && !/^[0-9A-ZА-Я]{2,3}\s?\d{6,7}$/i.test(f.license.trim())) throw new BusinessError('Некорректный номер водительского удостоверения');
    if (f.birthDate && f.licenseIssued && f.licenseIssued < f.birthDate) throw new BusinessError('Дата выдачи удостоверения раньше даты рождения');
    await UserModel.updateProfile(userId, {
      fullName, phone: f.phone, birthDate: f.birthDate, licenseIssued: f.licenseIssued,
      passportEnc: f.passport ? encrypt(f.passport.trim().toUpperCase()) : null,
      licenseEnc: f.license ? encrypt(f.license.trim().toUpperCase()) : null,
    });
  },

  async changePassword(userId, oldPw, newPw) {
    const user = await UserModel.findById(userId);
    if (!(await bcrypt.compare(oldPw || '', user.password_hash))) throw new BusinessError('Текущий пароль указан неверно');
    const err = validatePassword(newPw);
    if (err) throw new BusinessError(err);
    const { pool } = await import('../db/pool.js');
    await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, await bcrypt.hash(newPw, 12)]);
  },
};
