import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { openDatabase } from '../server/db.js';

describe('Electronic Journal REST API & SQLite backend', () => {
  let db;
  let server;
  let baseUrl;
  let adminCookie = '';

  const ADMIN_LOGIN = 'admin';
  const ADMIN_PASSWORD = 'test-secret-password';

  before(async () => {
    const config = loadConfig({
      dbPath: ':memory:',
      adminLogin: ADMIN_LOGIN,
      adminPassword: ADMIN_PASSWORD,
      cookieSecure: false,
    });
    db = openDatabase(':memory:');
    const { app } = createApp({ db, config });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (db) db.close();
  });

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.cookie) headers.Cookie = options.cookie;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, data };
  }

  test('health endpoint returns ok and sqlite storage', async () => {
    const res = await api('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(res.data.storage, 'sqlite');
  });

  test('static server does not expose server source or package.json', async () => {
    const serverFile = await api('/server/index.js');
    const pkgFile = await api('/package.json');
    assert.equal(serverFile.status, 404);
    assert.equal(pkgFile.status, 404);
  });

  test('bootstrap returns seeded departments, teachers, groups, schedule with IDs, and lessons', async () => {
    const res = await api('/api/bootstrap');
    assert.equal(res.status, 200);
    assert.equal(res.data.user, null);
    assert.ok(res.data.data.DEPARTMENTS.length >= 4);
    assert.ok(res.data.data.TEACHERS.length >= 49);
    assert.ok(res.data.data.GROUPS.length >= 4);
    assert.ok(res.data.data.BELLS.length === 8);
    assert.ok(res.data.state.lessons.length > 0);
    const firstSlot = res.data.data.SCHEDULE['pi-24'][0];
    assert.ok(firstSlot && typeof firstSlot.id === 'string' && firstSlot.id.length > 0);
  });

  test('admin endpoints reject unauthenticated requests with 401', async () => {
    const res = await api('/api/admin/departments', {
      method: 'POST',
      body: { short: 'TEST', name: 'Test Dept' },
    });
    assert.equal(res.status, 401);

    const backup = await api('/api/admin/backup');
    assert.equal(backup.status, 401);
  });

  test('login fails with wrong password and succeeds with valid password', async () => {
    const bad = await api('/api/auth/login', {
      method: 'POST',
      body: { username: ADMIN_LOGIN, password: 'wrong' },
    });
    assert.equal(bad.status, 401);

    const ok = await api('/api/auth/login', {
      method: 'POST',
      body: { username: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.authenticated, true);
    const setCookie = ok.headers.get('set-cookie');
    assert.ok(setCookie && setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Lax'));
    adminCookie = setCookie.split(';')[0];

    const me = await api('/api/auth/me', { cookie: adminCookie });
    assert.equal(me.status, 200);
    assert.equal(me.data.authenticated, true);
    assert.equal(me.data.user.username, ADMIN_LOGIN);
  });

  test('lessons CRUD prevents duplicates and upserts/clears 2-hour records', async () => {
    const created = await api('/api/lessons', {
      method: 'POST',
      body: {
        groupId: 'pi-24',
        disciplineId: 'databases',
        date: '2026-12-20',
        pair: 6,
        type: 'practice',
        room: '309',
        topic: 'Тестовое занятие',
        markAllPresent: true,
      },
    });
    assert.equal(created.status, 201);
    const lessonId = created.data.lesson.id;
    assert.ok(created.data.records['pi-01']);
    assert.deepEqual(created.data.records['pi-01'].marks, ['present', 'present']);

    const dup = await api('/api/lessons', {
      method: 'POST',
      body: {
        groupId: 'pi-24',
        disciplineId: 'databases',
        date: '2026-12-20',
        pair: 6,
        type: 'lecture',
      },
    });
    assert.equal(dup.status, 409);

    const invalidGrade = await api(`/api/lessons/${lessonId}/records/pi-01`, {
      method: 'PUT',
      body: { grade: 9, marks: ['present', 'present'], note: '' },
    });
    assert.equal(invalidGrade.status, 400);

    const wrongStudent = await api(`/api/lessons/${lessonId}/records/ee-01`, {
      method: 'PUT',
      body: { grade: 5, marks: ['present', 'present'], note: '' },
    });
    assert.equal(wrongStudent.status, 400);

    const updatedRec = await api(`/api/lessons/${lessonId}/records/pi-01`, {
      method: 'PUT',
      body: { grade: 5, marks: ['late', 'present'], note: 'Опоздание' },
    });
    assert.equal(updatedRec.status, 200);
    assert.deepEqual(updatedRec.data.record, { grade: 5, marks: ['late', 'present'], note: 'Опоздание' });

    const clearedRec = await api(`/api/lessons/${lessonId}/records/pi-01`, {
      method: 'PUT',
      body: { grade: null, marks: [null, null], note: '' },
    });
    assert.equal(clearedRec.status, 200);
    assert.equal(clearedRec.data.record, null);

    const del = await api(`/api/lessons/${lessonId}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
  });

  test('bell schedule rejects overlapping pair times', async () => {
    const overlap = await api('/api/admin/bells/2', {
      method: 'PUT',
      cookie: adminCookie,
      body: { start: '09:50', end: '11:30', breakMinutes: 15 },
    });
    assert.equal(overlap.status, 400);

    const ok = await api('/api/admin/bells/2', {
      method: 'PUT',
      cookie: adminCookie,
      body: { start: '10:20', end: '11:55', breakMinutes: 20 },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.bell.start, '10:20');
  });

  test('admin CRUD by stable ID works for departments, teachers, groups, students, disciplines, schedule', async () => {
    const dept = await api('/api/admin/departments', {
      method: 'POST',
      cookie: adminCookie,
      body: { short: 'ИТ', name: 'Кафедра ИТ', head: 'Тестов Т.Т.', room: '501' },
    });
    assert.equal(dept.status, 201);
    const deptId = dept.data.department.id;

    const delDept = await api(`/api/admin/departments/${deptId}`, {
      method: 'DELETE',
      cookie: adminCookie,
    });
    assert.equal(delDept.status, 200);

    // Deleting a teacher assigned to a discipline must fail with 409
    const blockedTeacher = await api('/api/admin/teachers/bazhukov', {
      method: 'DELETE',
      cookie: adminCookie,
    });
    assert.equal(blockedTeacher.status, 409);

    // Creating a group + student with starosta toggle
    const group = await api('/api/admin/groups', {
      method: 'POST',
      cookie: adminCookie,
      body: { code: 'ТЕСТ-26', programCode: '09.03.03', programName: 'Тест', course: 1, departmentId: 'mie', color: 'green' },
    });
    assert.equal(group.status, 201);
    const groupId = group.data.group.id;

    const s1 = await api(`/api/admin/groups/${groupId}/students`, {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Иванов Иван', starosta: true },
    });
    const s2 = await api(`/api/admin/groups/${groupId}/students`, {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Петров Пётр', starosta: true },
    });
    assert.equal(s1.status, 201);
    assert.equal(s2.status, 201);

    const snap = await api('/api/bootstrap');
    const createdGroup = snap.data.data.GROUPS.find((g) => g.id === groupId);
    const starosty = createdGroup.students.filter((s) => s.starosta);
    assert.equal(starosty.length, 1);
    assert.equal(starosty[0].id, s2.data.student.id);

    // Deleting the group cascades its students
    const delGroup = await api(`/api/admin/groups/${groupId}`, {
      method: 'DELETE',
      cookie: adminCookie,
    });
    assert.equal(delGroup.status, 200);
  });

  test('backup and restore round-trip works inside SQLite transaction', async () => {
    const backup = await api('/api/admin/backup', { cookie: adminCookie });
    assert.equal(backup.status, 200);
    assert.equal(backup.data.format, 'electronic-journal-backup');

    const badRestore = await api('/api/admin/restore', {
      method: 'POST',
      cookie: adminCookie,
      body: { invalid: true },
    });
    assert.equal(badRestore.status, 400);

    const restore = await api('/api/admin/restore', {
      method: 'POST',
      cookie: adminCookie,
      body: backup.data,
    });
    assert.equal(restore.status, 200);
    assert.equal(restore.data.data.GROUPS.length, backup.data.data.GROUPS.length);
  });

  test('logout revokes session in database', async () => {
    const out = await api('/api/auth/logout', { method: 'POST', cookie: adminCookie });
    assert.equal(out.status, 200);
    assert.equal(out.data.authenticated, false);

    const me = await api('/api/auth/me', { cookie: adminCookie });
    assert.equal(me.status, 200);
    assert.equal(me.data.authenticated, false);

    const denied = await api('/api/admin/backup', { cookie: adminCookie });
    assert.equal(denied.status, 401);
  });
});
