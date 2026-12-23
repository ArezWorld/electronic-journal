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

  test('bootstrap returns seeded departments, teachers, groups, schedule with IDs, streams, rooms and lessons', async () => {
    const res = await api('/api/bootstrap');
    assert.equal(res.status, 200);
    assert.equal(res.data.user, null);
    assert.ok(res.data.data.DEPARTMENTS.length >= 4);
    assert.ok(res.data.data.TEACHERS.length >= 49);
    assert.ok(res.data.data.GROUPS.length >= 4);
    assert.ok(res.data.data.BELLS.length === 8);
    assert.ok(res.data.data.ROOMS.length >= 10);
    assert.ok(res.data.data.STREAMS.length >= 15);
    assert.ok(Array.isArray(res.data.data.DISCIPLINES.find((d) => d.id === 'english').teacherIds));
    assert.equal(res.data.data.DISCIPLINES.find((d) => d.id === 'english').teacherIds.length, 2);
    assert.ok(res.data.state.lessons.length > 0);
    assert.ok(Array.isArray(res.data.state.lessons[0].groupIds));
    const firstSlot = res.data.data.SCHEDULE['pi-24'][0];
    assert.ok(firstSlot && typeof firstSlot.id === 'string' && firstSlot.id.length > 0);
    assert.ok(firstSlot.streamId && firstSlot.teacherId && Array.isArray(firstSlot.groupIds));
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
        teacherId: 'bazhukov',
        date: '2026-12-21',
        pair: 7,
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
    assert.ok(created.data.lesson.teacherId === 'bazhukov');
    assert.ok(created.data.lesson.streamId);

    const dup = await api('/api/lessons', {
      method: 'POST',
      body: {
        groupId: 'pi-24',
        disciplineId: 'databases',
        teacherId: 'bazhukov',
        date: '2026-12-21',
        pair: 7,
        type: 'lecture',
        room: '309',
      },
    });
    assert.equal(dup.status, 409);

    const sunday = await api('/api/lessons', {
      method: 'POST',
      body: {
        groupId: 'pi-24',
        disciplineId: 'databases',
        teacherId: 'bazhukov',
        date: '2026-12-20',
        pair: 8,
        type: 'lecture',
        room: '309',
      },
    });
    assert.equal(sunday.status, 400);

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

  test('discipline supports multiple teachers', async () => {
    const snap = await api('/api/bootstrap');
    const english = snap.data.data.DISCIPLINES.find((d) => d.id === 'english');
    const update = await api('/api/admin/disciplines/english', {
      method: 'PUT',
      cookie: adminCookie,
      body: {
        name: english.name,
        shortName: english.shortName,
        teacherIds: ['eliseeva', 'nechetov'],
        departmentId: english.departmentId,
        groups: ['pi-24', 'ee-24', 'mt-24', 'ek-24'],
        color: english.color,
        control: english.control,
        topics: english.topics,
      },
    });
    assert.equal(update.status, 200);
    assert.deepEqual(update.data.discipline.teacherIds, ['eliseeva', 'nechetov']);
    const after = await api('/api/bootstrap');
    const updated = after.data.data.DISCIPLINES.find((d) => d.id === 'english');
    assert.deepEqual(updated.teacherIds, ['eliseeva', 'nechetov']);
  });

  test('streams combine groups and validate teacher, room, group conflicts and capacity', async () => {
    const combined = await api('/api/admin/streams', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        name: 'Английский язык — ПИ-24 + ЭЭ-24',
        disciplineId: 'english',
        teacherId: 'eliseeva',
        groups: ['pi-24', 'ee-24'],
      },
    });
    assert.equal(combined.status, 201);
    const combinedId = combined.data.stream.id;

    const second = await api('/api/admin/streams', {
      method: 'POST',
      cookie: adminCookie,
      body: { disciplineId: 'english', teacherId: 'eliseeva', groups: ['mt-24'] },
    });
    assert.equal(second.status, 201);
    const secondId = second.data.stream.id;

    const third = await api('/api/admin/streams', {
      method: 'POST',
      cookie: adminCookie,
      body: { disciplineId: 'english', teacherId: 'nechetov', groups: ['ek-24'] },
    });
    assert.equal(third.status, 201);
    const thirdId = third.data.stream.id;

    // Вместимость аудитории 402 — 14 мест, в потоке 23 студента.
    const tooMany = await api('/api/admin/schedule', {
      method: 'POST',
      cookie: adminCookie,
      body: { streamId: combinedId, day: 6, pair: 7, type: 'lecture', room: '402' },
    });
    assert.equal(tooMany.status, 409);

    const slot = await api('/api/admin/schedule', {
      method: 'POST',
      cookie: adminCookie,
      body: { streamId: combinedId, day: 6, pair: 7, type: 'lecture', room: '309' },
    });
    assert.equal(slot.status, 201);
    const slotId = slot.data.slot.id;

    // Дублирование пары потока.
    const dupStream = await api('/api/admin/schedule', {
      method: 'POST',
      cookie: adminCookie,
      body: { streamId: combinedId, day: 6, pair: 7, type: 'lecture', room: '214' },
    });
    assert.equal(dupStream.status, 409);

    // Конфликт преподавателя: у eliseeva уже стоит пара в этот день.
    const teacherConflict = await api('/api/admin/schedule', {
      method: 'POST',
      cookie: adminCookie,
      body: { streamId: secondId, day: 6, pair: 7, type: 'practice', room: '214' },
    });
    assert.equal(teacherConflict.status, 409);

    // Конфликт аудитории: 309 занята другим потоком.
    const roomConflict = await api('/api/admin/schedule', {
      method: 'POST',
      cookie: adminCookie,
      body: { streamId: thirdId, day: 6, pair: 7, type: 'practice', room: '309' },
    });
    assert.equal(roomConflict.status, 409);

    // Занятие сразу для объединённого потока: записи создаются для студентов обеих групп.
    const lesson = await api('/api/lessons', {
      method: 'POST',
      body: {
        streamId: combinedId,
        date: '2026-12-26',
        pair: 8,
        type: 'lecture',
        room: '309',
        topic: 'Потоковое занятие',
        markAllPresent: true,
      },
    });
    assert.equal(lesson.status, 201);
    assert.deepEqual(lesson.data.lesson.groupIds.slice().sort(), ['ee-24', 'pi-24']);
    assert.ok(lesson.data.records['pi-01']);
    assert.ok(lesson.data.records['ee-01']);
    const lessonId = lesson.data.lesson.id;

    const lessonTooMany = await api('/api/lessons', {
      method: 'POST',
      body: {
        streamId: combinedId,
        date: '2026-12-26',
        pair: 7,
        type: 'lecture',
        room: '402',
        topic: 'Мало мест',
      },
    });
    assert.equal(lessonTooMany.status, 409);

    // Конфликт аудитории занятия с другим потоком.
    const lessonRoomConflict = await api('/api/lessons', {
      method: 'POST',
      body: {
        groupId: 'ek-24',
        disciplineId: 'economics',
        teacherId: 'izmailova',
        date: '2026-12-26',
        pair: 8,
        type: 'practice',
        room: '309',
      },
    });
    assert.equal(lessonRoomConflict.status, 409);

    // Конфликт преподавателя занятия.
    const lessonTeacherConflict = await api('/api/lessons', {
      method: 'POST',
      body: {
        groupId: 'mt-24',
        disciplineId: 'english',
        teacherId: 'eliseeva',
        date: '2026-12-26',
        pair: 8,
        type: 'practice',
        room: '214',
      },
    });
    assert.equal(lessonTeacherConflict.status, 409);

    // Запись студента из второй группы потока принимается.
    const eeRecord = await api(`/api/lessons/${lessonId}/records/ee-01`, {
      method: 'PUT',
      body: { grade: 4, marks: ['present', 'late'], note: '' },
    });
    assert.equal(eeRecord.status, 200);
    assert.deepEqual(eeRecord.data.record.marks, ['present', 'late']);

    // Обновление потока с уже созданными парой и занятием не должно падать с 500
    // (регрессия на SQL-запрос вместимости аудитории в updateStream).
    const updatedStream = await api(`/api/admin/streams/${combinedId}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: {
        name: 'Английский — объединённый поток (обновлён)',
        disciplineId: 'english',
        teacherId: 'eliseeva',
        groups: ['pi-24', 'ee-24'],
      },
    });
    assert.equal(updatedStream.status, 200);
    assert.equal(updatedStream.data.stream.name, 'Английский — объединённый поток (обновлён)');

    // Удаляем тестовые данные.
    assert.equal((await api(`/api/lessons/${lessonId}`, { method: 'DELETE' })).status, 200);
    assert.equal((await api(`/api/admin/schedule/${slotId}`, { method: 'DELETE', cookie: adminCookie })).status, 200);
    assert.equal((await api(`/api/admin/streams/${combinedId}`, { method: 'DELETE', cookie: adminCookie })).status, 200);
    assert.equal((await api(`/api/admin/streams/${secondId}`, { method: 'DELETE', cookie: adminCookie })).status, 200);
    assert.equal((await api(`/api/admin/streams/${thirdId}`, { method: 'DELETE', cookie: adminCookie })).status, 200);
    const snap = await api('/api/bootstrap');
    const english = snap.data.data.DISCIPLINES.find((d) => d.id === 'english');
    await api('/api/admin/disciplines/english', {
      method: 'PUT',
      cookie: adminCookie,
      body: {
        name: english.name,
        shortName: english.shortName,
        teacherIds: ['eliseeva', 'nechetov'],
        departmentId: english.departmentId,
        groups: ['pi-24', 'ee-24', 'mt-24', 'ek-24'],
        color: english.color,
        control: english.control,
        topics: english.topics,
      },
    });
  });

  test('adding a student respects room capacity of existing streams', async () => {
    // ПИ-24 + ЭК-24 изучают английский в общем потоке: 22 студента, аудитория 404 — 25 мест.
    const created = [];
    for (let i = 1; i <= 3; i++) {
      const res = await api('/api/admin/groups/pi-24/students', {
        method: 'POST',
        cookie: adminCookie,
        body: { name: `Тестовый Студент ${i}` },
      });
      assert.equal(res.status, 201);
      created.push(res.data.student.id);
    }

    const overflow = await api('/api/admin/groups/pi-24/students', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Тестовый Студент Лишний' },
    });
    assert.equal(overflow.status, 409);

    for (const id of created) {
      await api(`/api/admin/students/${id}`, { method: 'DELETE', cookie: adminCookie });
    }
  });

  test('stream auto name follows groups and keeps custom names', async () => {
    const created = await api('/api/admin/streams', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        disciplineId: 'english',
        teacherId: 'eliseeva',
        groups: ['pi-24', 'ee-24', 'mt-24', 'ek-24'],
      },
    });
    assert.equal(created.status, 201);
    const streamId = created.data.stream.id;
    assert.equal(created.data.stream.name, 'Иностранный язык — МТ-24, ПИ-24, ЭК-24, ЭЭ-24');

    const narrowed = await api(`/api/admin/streams/${streamId}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: {
        disciplineId: 'english',
        teacherId: 'eliseeva',
        groups: ['pi-24', 'ee-24'],
        name: created.data.stream.name,
      },
    });
    assert.equal(narrowed.status, 200);
    assert.equal(narrowed.data.stream.name, 'Иностранный язык — ПИ-24, ЭЭ-24');

    const custom = await api(`/api/admin/streams/${streamId}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: {
        disciplineId: 'english',
        teacherId: 'eliseeva',
        groups: ['pi-24'],
        name: 'Мой поток',
      },
    });
    assert.equal(custom.status, 200);
    assert.equal(custom.data.stream.name, 'Мой поток');

    const customKept = await api(`/api/admin/streams/${streamId}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: {
        disciplineId: 'english',
        teacherId: 'eliseeva',
        groups: ['pi-24', 'ee-24'],
        name: 'Мой поток',
      },
    });
    assert.equal(customKept.status, 200);
    assert.equal(customKept.data.stream.name, 'Мой поток');

    const del = await api(`/api/admin/streams/${streamId}`, { method: 'DELETE', cookie: adminCookie });
    assert.equal(del.status, 200);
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
