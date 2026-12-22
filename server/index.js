import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { ensureAdminUser } from './auth.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);

if (process.argv.includes('--reset')) {
  ensureAdminUser(db, config.adminLogin, config.adminPassword);
  const { repo } = createApp({ db, config });
  repo.resetAllToSeed();
  console.log(`База данных сброшена к исходным данным: ${config.dbPath}`);
  db.close();
  process.exit(0);
}

const { app } = createApp({ db, config });
const server = app.listen(config.port, config.host, () => {
  console.log(`Электронный журнал запущен: http://${config.host}:${config.port}`);
  console.log(`SQLite база данных: ${config.dbPath}`);
  console.log(`Логин администратора: ${config.adminLogin}`);
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
