import path from 'node:path';
import express from 'express';
import {
  clearSessionCookie,
  createLoginRateLimiter,
  createSession,
  ensureAdminUser,
  getSessionUser,
  requireAdmin,
  revokeSession,
  setSessionCookie,
  verifyPassword,
} from './auth.js';
import { createRepository } from './repo.js';
import { ApiError } from './validators.js';

export function createApp({ db, config }) {
  ensureAdminUser(db, config.adminLogin, config.adminPassword);
  const repo = createRepository(db, config.rootDir);
  repo.seedIfEmpty();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  const checkLoginLimit = createLoginRateLimiter();
  const adminGuard = requireAdmin(db);

  /* --- Health & Bootstrap --- */

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, storage: 'sqlite', timestamp: new Date().toISOString() });
  });

  app.get('/api/bootstrap', (req, res) => {
    const user = getSessionUser(db, req);
    res.json(repo.getBootstrapSnapshot(user));
  });

  /* --- Auth --- */

  app.get('/api/auth/me', (req, res) => {
    const user = getSessionUser(db, req);
    res.json({ authenticated: Boolean(user), user: user ? { username: user.username, role: user.role } : null });
  });

  app.post('/api/auth/login', (req, res, next) => {
    try {
      checkLoginLimit(req.ip);
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      if (!username || !password) {
        throw new ApiError(400, 'Введите логин и пароль.');
      }

      const user = db.prepare('SELECT id, username, password_hash, role FROM users WHERE username = ?').get(username);
      if (!user || !verifyPassword(password, user.password_hash)) {
        throw new ApiError(401, 'Неверный логин или пароль.', 'INVALID_CREDENTIALS');
      }

      const session = createSession(db, user.id, config.sessionTtlHours);
      setSessionCookie(res, session.token, session.expiresAt, config.cookieSecure);
      res.json({ authenticated: true, user: { username: user.username, role: user.role } });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    revokeSession(db, req);
    clearSessionCookie(res, config.cookieSecure);
    res.json({ authenticated: false });
  });

  /* --- Journal Lessons & Records --- */

  app.post('/api/lessons', (req, res) => {
    const result = repo.createLesson(req.body || {});
    res.status(201).json(result);
  });

  app.put('/api/lessons/:id', (req, res) => {
    const lesson = repo.updateLesson(req.params.id, req.body || {});
    res.json({ lesson });
  });

  app.delete('/api/lessons/:id', (req, res) => {
    res.json(repo.deleteLesson(req.params.id));
  });

  app.put('/api/lessons/:lessonId/records/:studentId', (req, res) => {
    res.json(repo.upsertRecord(req.params.lessonId, req.params.studentId, req.body || {}));
  });

  app.post('/api/journal/reset', (req, res) => {
    const state = repo.resetJournalOnly();
    res.json({ state });
  });

  /* --- Admin: Departments --- */

  app.post('/api/admin/departments', adminGuard, (req, res) => {
    res.status(201).json({ department: repo.createDepartment(req.body || {}) });
  });

  app.put('/api/admin/departments/:id', adminGuard, (req, res) => {
    res.json({ department: repo.updateDepartment(req.params.id, req.body || {}) });
  });

  app.delete('/api/admin/departments/:id', adminGuard, (req, res) => {
    res.json(repo.deleteDepartment(req.params.id));
  });

  /* --- Admin: Teachers --- */

  app.post('/api/admin/teachers', adminGuard, (req, res) => {
    res.status(201).json({ teacher: repo.createTeacher(req.body || {}) });
  });

  app.put('/api/admin/teachers/:id', adminGuard, (req, res) => {
    res.json({ teacher: repo.updateTeacher(req.params.id, req.body || {}) });
  });

  app.delete('/api/admin/teachers/:id', adminGuard, (req, res) => {
    res.json(repo.deleteTeacher(req.params.id));
  });

  /* --- Admin: Groups & Students --- */

  app.post('/api/admin/groups', adminGuard, (req, res) => {
    res.status(201).json({ group: repo.createGroup(req.body || {}) });
  });

  app.put('/api/admin/groups/:id', adminGuard, (req, res) => {
    res.json({ group: repo.updateGroup(req.params.id, req.body || {}) });
  });

  app.delete('/api/admin/groups/:id', adminGuard, (req, res) => {
    res.json(repo.deleteGroup(req.params.id));
  });

  app.post('/api/admin/groups/:groupId/students', adminGuard, (req, res) => {
    res.status(201).json({ student: repo.createStudent(req.params.groupId, req.body || {}) });
  });

  app.put('/api/admin/students/:id', adminGuard, (req, res) => {
    res.json({ student: repo.updateStudent(req.params.id, req.body || {}) });
  });

  app.delete('/api/admin/students/:id', adminGuard, (req, res) => {
    res.json(repo.deleteStudent(req.params.id));
  });

  /* --- Admin: Disciplines --- */

  app.post('/api/admin/disciplines', adminGuard, (req, res) => {
    res.status(201).json({ discipline: repo.createDiscipline(req.body || {}) });
  });

  app.put('/api/admin/disciplines/:id', adminGuard, (req, res) => {
    res.json({ discipline: repo.updateDiscipline(req.params.id, req.body || {}) });
  });

  app.delete('/api/admin/disciplines/:id', adminGuard, (req, res) => {
    res.json(repo.deleteDiscipline(req.params.id));
  });

  /* --- Admin: Streams --- */

  app.post('/api/admin/streams', adminGuard, (req, res) => {
    res.status(201).json({ stream: repo.createStream(req.body || {}) });
  });

  app.put('/api/admin/streams/:id', adminGuard, (req, res) => {
    res.json({ stream: repo.updateStream(req.params.id, req.body || {}) });
  });

  app.delete('/api/admin/streams/:id', adminGuard, (req, res) => {
    res.json(repo.deleteStream(req.params.id));
  });

  /* --- Admin: Rooms --- */

  app.post('/api/admin/rooms', adminGuard, (req, res) => {
    res.status(201).json({ room: repo.createRoom(req.body || {}) });
  });

  app.put('/api/admin/rooms/:name', adminGuard, (req, res) => {
    res.json({ room: repo.updateRoom(req.params.name, req.body || {}) });
  });

  app.delete('/api/admin/rooms/:name', adminGuard, (req, res) => {
    res.json(repo.deleteRoom(req.params.name));
  });

  /* --- Admin: Schedule & Bells --- */

  app.post('/api/admin/schedule', adminGuard, (req, res) => {
    res.status(201).json({ slot: repo.createScheduleSlot(req.body || {}) });
  });

  app.put('/api/admin/schedule/:id', adminGuard, (req, res) => {
    res.json({ slot: repo.updateScheduleSlot(req.params.id, req.body || {}) });
  });

  app.delete('/api/admin/schedule/:id', adminGuard, (req, res) => {
    res.json(repo.deleteScheduleSlot(req.params.id));
  });

  app.put('/api/admin/bells/:pair', adminGuard, (req, res) => {
    res.json({ bell: repo.updateBell(req.params.pair, req.body || {}) });
  });

  /* --- Admin: Backup / Restore / Full Reset --- */

  app.get('/api/admin/backup', adminGuard, (req, res) => {
    const snapshot = repo.getBootstrapSnapshot(req.user);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="ejournal-backup-${stamp}.json"`);
    res.json({
      format: 'electronic-journal-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      data: snapshot.data,
      state: snapshot.state,
    });
  });

  app.post('/api/admin/restore', adminGuard, (req, res) => {
    const snapshot = repo.restoreBackupSnapshot(req.body);
    snapshot.user = { username: req.user.username, role: req.user.role };
    res.json(snapshot);
  });

  app.post('/api/admin/reset-all', adminGuard, (req, res) => {
    const snapshot = repo.resetAllToSeed();
    snapshot.user = { username: req.user.username, role: req.user.role };
    res.json(snapshot);
  });

  /* --- Explicit Static Allowlist (never expose server/, data/, .env, tests/) --- */

  app.use('/assets', express.static(path.join(config.rootDir, 'assets')));
  app.use('/css', express.static(path.join(config.rootDir, 'css')));
  app.use('/js', express.static(path.join(config.rootDir, 'js')));

  app.get(['/', '/index.html'], (req, res) => {
    res.sendFile(path.join(config.rootDir, 'index.html'));
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API-метод не найден.', code: 'NOT_FOUND' });
  });

  app.use((req, res) => {
    res.status(404).send('Not found');
  });

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, _next) => {
    if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
      return res.status(400).json({ error: 'Некорректный JSON в теле запроса.', code: 'INVALID_JSON' });
    }
    if (error instanceof ApiError) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    console.error('[server error]', error);
    return res.status(500).json({ error: 'Внутренняя ошибка сервера.', code: 'INTERNAL_ERROR' });
  });

  return { app, repo };
}
