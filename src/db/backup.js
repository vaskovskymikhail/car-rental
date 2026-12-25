import { BackupService, BACKUP_DIR } from '../services/backupService.js';

BackupService.create()
  .then(async (name) => { await BackupService.rotate(10); console.log(`Создана копия ${BACKUP_DIR}\\${name}`); })
  .catch((e) => { console.error('Ошибка резервного копирования:', e.message); process.exit(1); });
