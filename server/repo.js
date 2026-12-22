import crypto from 'node:crypto';
import { withTransaction } from './db.js';
import { createSeedJournalState, loadBaseSeedData } from './seed.js';
import {
  ApiError,
  VALID_DAYS,
  VALID_LESSON_TYPES,
  VALID_TONES,
  cleanString,
  isValidIsoDate,
  isValidTime,
  normalizeEmail,
  normalizeGrade,
  normalizeMark,
  requireNonEmptyString,
  slugifyId,
  validateBellSchedule,
} from './validators.js';

export const DAYS = [
  { id: 1, short: 'Пн', full: 'Понедельник' },
  { id: 2, short: 'Вт', full: 'Вторник' },
  { id: 3, short: 'Ср', full: 'Среда' },
  { id: 4, short: 'Чт', full: 'Четверг' },
  { id: 5, short: 'Пт', full: 'Пятница' },
  { id: 6, short: 'Сб', full: 'Суббота' },
];

export const LESSON_TYPES = {
  lecture: { label: 'Лекция', short: 'Лекция', dotClass: 'type-dot--lecture' },
  practice: { label: 'Практическое занятие', short: 'Практика', dotClass: 'type-dot--practice' },
  lab: { label: 'Лабораторная работа', short: 'Лабораторная', dotClass: 'type-dot--lab' },
};

const VALID_CONTROLS = new Set(['Экзамен', 'Зачёт', 'Диф. зачёт', 'Курсовая работа']);

function mapSqliteError(error) {
  const msg = String(error?.message || '');
  if (msg.includes('UNIQUE constraint failed')) {
    return new ApiError(409, 'Запись с такими данными уже существует.', 'CONFLICT');
  }
  if (msg.includes('FOREIGN KEY constraint failed')) {
    return new ApiError(409, 'Операция нарушает связь между таблицами.', 'CONFLICT');
  }
  return error;
}

function makeLessonId() {
  return `l-${crypto.randomUUID().slice(0, 12)}`;
}

function makeSlotId() {
  return `sl-${crypto.randomUUID().slice(0, 12)}`;
}

function insertDataSnapshot(db, data) {
  const insDept = db.prepare(
    'INSERT INTO departments (id, short, name, head, room, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
  );
  data.DEPARTMENTS.forEach((d, idx) => {
    insDept.run(d.id, d.short, d.name, d.head || '', d.room || '', idx);
  });

  const insTeacher = db.prepare(
    'INSERT INTO teachers (id, name, position, degree, title, email, practice) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const insTeacherDept = db.prepare(
    'INSERT INTO teacher_departments (teacher_id, department_id) VALUES (?, ?)'
  );
  for (const t of data.TEACHERS) {
    insTeacher.run(t.id, t.name, t.position || 'преподаватель', t.degree || '', t.title || '', t.email || '', t.practice ? 1 : 0);
    for (const deptId of t.departments || []) {
      insTeacherDept.run(t.id, deptId);
    }
  }

  const insGroup = db.prepare(
    'INSERT INTO groups (id, code, program_code, program_name, course, department_id, color) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const insStudent = db.prepare(
    'INSERT INTO students (id, group_id, name, starosta, sort_order) VALUES (?, ?, ?, ?, ?)'
  );
  for (const g of data.GROUPS) {
    insGroup.run(g.id, g.code, g.programCode || '', g.programName || 'Направление не указано', g.course, g.departmentId, g.color || 'blue');
    (g.students || []).forEach((s, idx) => {
      insStudent.run(s.id, g.id, s.name, s.starosta ? 1 : 0, idx);
    });
  }

  const insDisc = db.prepare(
    'INSERT INTO disciplines (id, name, short_name, teacher_id, department_id, color, control, topics_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insDiscGroup = db.prepare(
    'INSERT INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)'
  );
  for (const d of data.DISCIPLINES) {
    insDisc.run(
      d.id,
      d.name,
      d.shortName || d.name,
      d.teacherId,
      d.departmentId,
      d.color || 'blue',
      d.control || 'Экзамен',
      JSON.stringify(Array.isArray(d.topics) ? d.topics : [])
    );
    for (const groupId of d.groups || []) {
      insDiscGroup.run(d.id, groupId);
    }
  }

  const insBell = db.prepare(
    'INSERT INTO bells (pair, roman, start_time, end_time, break_minutes) VALUES (?, ?, ?, ?, ?)'
  );
  for (const b of data.BELLS) {
    insBell.run(b.pair, b.roman, b.start, b.end, b.breakMinutes ?? 0);
  }

  const insSlot = db.prepare(
    'INSERT INTO schedule_slots (id, group_id, day, pair, discipline_id, type, room) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const [groupId, slots] of Object.entries(data.SCHEDULE || {})) {
    for (const slot of slots || []) {
      insSlot.run(slot.id || makeSlotId(), groupId, slot.day, slot.pair, slot.disciplineId, slot.type || 'lecture', slot.room || '');
    }
  }
}

function insertJournalState(db, state) {
  const insLesson = db.prepare(
    'INSERT INTO lessons (id, group_id, discipline_id, date, pair, type, room, topic) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insRecord = db.prepare(
    `INSERT INTO records (lesson_id, student_id, grade, mark_1, mark_2, note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const now = new Date().toISOString();

  for (const lesson of state.lessons || []) {
    insLesson.run(
      lesson.id,
      lesson.groupId,
      lesson.disciplineId,
      lesson.date,
      lesson.pair,
      lesson.type,
      lesson.room || '',
      lesson.topic || 'Тема не указана'
    );
    const lessonRecords = (state.records && state.records[lesson.id]) || {};
    for (const [studentId, rec] of Object.entries(lessonRecords)) {
      if (!rec || typeof rec !== 'object') continue;
      const marks = Array.isArray(rec.marks) ? rec.marks : [null, null];
      insRecord.run(
        lesson.id,
        studentId,
        rec.grade ?? null,
        marks[0] ?? null,
        marks[1] ?? null,
        rec.note || '',
        now
      );
    }
  }
}

function clearAllData(db) {
  db.exec(`
    DELETE FROM records;
    DELETE FROM lessons;
    DELETE FROM schedule_slots;
    DELETE FROM discipline_groups;
    DELETE FROM disciplines;
    DELETE FROM students;
    DELETE FROM groups;
    DELETE FROM teacher_departments;
    DELETE FROM teachers;
    DELETE FROM departments;
    DELETE FROM bells;
  `);
}

export function createRepository(db, rootDir) {
  function getDataSnapshot() {
    const DEPARTMENTS = db
      .prepare('SELECT id, short, name, head, room FROM departments ORDER BY sort_order, name')
      .all()
      .map((r) => ({ ...r }));

    const teacherRows = db
      .prepare('SELECT id, name, position, degree, title, email, practice FROM teachers ORDER BY name')
      .all();
    const teacherDeptRows = db
      .prepare('SELECT teacher_id, department_id FROM teacher_departments')
      .all();
    const deptsByTeacher = new Map();
    for (const row of teacherDeptRows) {
      if (!deptsByTeacher.has(row.teacher_id)) deptsByTeacher.set(row.teacher_id, []);
      deptsByTeacher.get(row.teacher_id).push(row.department_id);
    }
    const TEACHERS = teacherRows.map((t) => {
      const obj = {
        id: t.id,
        name: t.name,
        departments: deptsByTeacher.get(t.id) || [],
        position: t.position,
        degree: t.degree,
        title: t.title,
        email: t.email,
      };
      if (t.practice) obj.practice = true;
      return obj;
    });

    const groupRows = db
      .prepare('SELECT id, code, program_code, program_name, course, department_id, color FROM groups ORDER BY code')
      .all();
    const studentRows = db
      .prepare('SELECT id, group_id, name, starosta FROM students ORDER BY sort_order, name')
      .all();
    const studentsByGroup = new Map();
    for (const s of studentRows) {
      if (!studentsByGroup.has(s.group_id)) studentsByGroup.set(s.group_id, []);
      studentsByGroup.get(s.group_id).push({
        id: s.id,
        name: s.name,
        ...(s.starosta ? { starosta: true } : {}),
      });
    }
    const GROUPS = groupRows.map((g) => ({
      id: g.id,
      code: g.code,
      programCode: g.program_code,
      programName: g.program_name,
      course: g.course,
      departmentId: g.department_id,
      color: g.color,
      students: studentsByGroup.get(g.id) || [],
    }));

    const discRows = db
      .prepare('SELECT id, name, short_name, teacher_id, department_id, color, control, topics_json FROM disciplines ORDER BY name')
      .all();
    const discGroupRows = db
      .prepare('SELECT discipline_id, group_id FROM discipline_groups')
      .all();
    const groupsByDisc = new Map();
    for (const row of discGroupRows) {
      if (!groupsByDisc.has(row.discipline_id)) groupsByDisc.set(row.discipline_id, []);
      groupsByDisc.get(row.discipline_id).push(row.group_id);
    }
    const DISCIPLINES = discRows.map((d) => {
      let topics = [];
      try {
        const parsed = JSON.parse(d.topics_json || '[]');
        if (Array.isArray(parsed)) topics = parsed;
      } catch {
        topics = [];
      }
      return {
        id: d.id,
        name: d.name,
        shortName: d.short_name,
        teacherId: d.teacher_id,
        departmentId: d.department_id,
        groups: groupsByDisc.get(d.id) || [],
        color: d.color,
        control: d.control,
        topics,
      };
    });

    const BELLS = db
      .prepare('SELECT pair, roman, start_time AS start, end_time AS end, break_minutes AS breakMinutes FROM bells ORDER BY pair')
      .all()
      .map((b) => ({ ...b }));

    const allPairs = BELLS.map((b) => b.pair);
    const DAY_PAIRS = {
      1: allPairs.slice(),
      2: allPairs.slice(),
      3: allPairs.slice(),
      4: allPairs.slice(),
      5: allPairs.slice(),
      6: allPairs.slice(),
    };

    const slotRows = db
      .prepare('SELECT id, group_id, day, pair, discipline_id, type, room FROM schedule_slots ORDER BY group_id, day, pair')
      .all();
    const SCHEDULE = {};
    for (const g of GROUPS) SCHEDULE[g.id] = [];
    for (const s of slotRows) {
      if (!SCHEDULE[s.group_id]) SCHEDULE[s.group_id] = [];
      SCHEDULE[s.group_id].push({
        id: s.id,
        day: s.day,
        pair: s.pair,
        disciplineId: s.discipline_id,
        type: s.type,
        room: s.room,
      });
    }

    return {
      DEPARTMENTS,
      TEACHERS,
      GROUPS,
      DISCIPLINES,
      DAYS,
      LESSON_TYPES,
      BELLS,
      DAY_PAIRS,
      SCHEDULE,
    };
  }

  function getJournalState() {
    const lessons = db
      .prepare(
        `SELECT id, group_id AS groupId, discipline_id AS disciplineId, date, pair, type, room, topic
         FROM lessons
         ORDER BY date, pair, group_id, discipline_id`
      )
      .all()
      .map((l) => ({ ...l }));

    const recRows = db
      .prepare('SELECT lesson_id, student_id, grade, mark_1, mark_2, note FROM records')
      .all();

    const records = {};
    for (const l of lessons) records[l.id] = {};
    for (const r of recRows) {
      if (!records[r.lesson_id]) records[r.lesson_id] = {};
      records[r.lesson_id][r.student_id] = {
        grade: r.grade ?? null,
        marks: [r.mark_1 ?? null, r.mark_2 ?? null],
        note: r.note || '',
      };
    }

    return { version: 1, lessons, records };
  }

  function getBootstrapSnapshot(user = null) {
    return {
      data: getDataSnapshot(),
      state: getJournalState(),
      user: user ? { username: user.username, role: user.role } : null,
      meta: {
        storage: 'sqlite',
        generatedAt: new Date().toISOString(),
      },
    };
  }

  function seedIfEmpty() {
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM departments').get();
    if (countRow.cnt > 0) return false;
    resetAllToSeed();
    return true;
  }

  function resetAllToSeed(now = new Date()) {
    const baseData = loadBaseSeedData(rootDir);
    const seedState = createSeedJournalState(baseData, now);
    withTransaction(db, () => {
      clearAllData(db);
      insertDataSnapshot(db, baseData);
      insertJournalState(db, seedState);
    });
    return getBootstrapSnapshot();
  }

  function resetJournalOnly(now = new Date()) {
    const currentData = getDataSnapshot();
    const seedState = createSeedJournalState(currentData, now);
    withTransaction(db, () => {
      db.exec('DELETE FROM records; DELETE FROM lessons;');
      insertJournalState(db, seedState);
    });
    return getJournalState();
  }

  /* --- Departments CRUD --- */

  function createDepartment(payload) {
    const short = requireNonEmptyString(payload.short, 'Краткое название', 30);
    const name = requireNonEmptyString(payload.name, 'Полное название', 180);
    const head = cleanString(payload.head, 120);
    const room = cleanString(payload.room, 40);
    const id = slugifyId('dept', short);
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM departments').get().m;

    try {
      db.prepare(
        'INSERT INTO departments (id, short, name, head, room, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(id, short, name, head, room, maxOrder + 1);
    } catch (error) {
      throw mapSqliteError(error);
    }
    return { id, short, name, head, room };
  }

  function updateDepartment(id, payload) {
    const existing = db.prepare('SELECT * FROM departments WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Кафедра не найдена.', 'NOT_FOUND');
    const short = requireNonEmptyString(payload.short, 'Краткое название', 30);
    const name = requireNonEmptyString(payload.name, 'Полное название', 180);
    const head = cleanString(payload.head, 120);
    const room = cleanString(payload.room, 40);
    db.prepare('UPDATE departments SET short = ?, name = ?, head = ?, room = ? WHERE id = ?').run(short, name, head, room, id);
    return { id, short, name, head, room };
  }

  function deleteDepartment(id) {
    const total = db.prepare('SELECT COUNT(*) AS cnt FROM departments').get().cnt;
    if (total <= 1) throw new ApiError(409, 'Нельзя удалить единственную кафедру.', 'CONFLICT');
    const existing = db.prepare('SELECT id FROM departments WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Кафедра не найдена.', 'NOT_FOUND');

    const usedTeachers = db.prepare('SELECT COUNT(*) AS cnt FROM teacher_departments WHERE department_id = ?').get(id).cnt;
    const usedGroups = db.prepare('SELECT COUNT(*) AS cnt FROM groups WHERE department_id = ?').get(id).cnt;
    const usedDiscs = db.prepare('SELECT COUNT(*) AS cnt FROM disciplines WHERE department_id = ?').get(id).cnt;
    if (usedTeachers || usedGroups || usedDiscs) {
      throw new ApiError(
        409,
        `Нельзя удалить кафедру: к ней привязаны преподаватели (${usedTeachers}), группы (${usedGroups}) или дисциплины (${usedDiscs}).`,
        'CONFLICT'
      );
    }
    db.prepare('DELETE FROM departments WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* --- Teachers CRUD --- */

  function validateDepartmentsList(departments) {
    if (!Array.isArray(departments) || departments.length === 0) {
      throw new ApiError(400, 'Выберите хотя бы одну кафедру.');
    }
    const unique = [...new Set(departments.map((d) => cleanString(d, 64)).filter(Boolean))];
    if (!unique.length) throw new ApiError(400, 'Выберите хотя бы одну кафедру.');
    const check = db.prepare('SELECT id FROM departments WHERE id = ?');
    for (const deptId of unique) {
      if (!check.get(deptId)) throw new ApiError(400, `Кафедра не найдена: ${deptId}.`);
    }
    return unique;
  }

  function createTeacher(payload) {
    const name = requireNonEmptyString(payload.name, 'ФИО преподавателя', 140);
    const departments = validateDepartmentsList(payload.departments);
    const position = cleanString(payload.position, 100) || 'преподаватель';
    const degree = cleanString(payload.degree, 60);
    const title = cleanString(payload.title, 80);
    const email = normalizeEmail(payload.email);
    const practice = Boolean(payload.practice);
    const id = slugifyId('t', name);

    withTransaction(db, () => {
      db.prepare(
        'INSERT INTO teachers (id, name, position, degree, title, email, practice) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(id, name, position, degree, title, email, practice ? 1 : 0);
      const insDept = db.prepare('INSERT INTO teacher_departments (teacher_id, department_id) VALUES (?, ?)');
      for (const deptId of departments) insDept.run(id, deptId);
    });

    return { id, name, departments, position, degree, title, email, ...(practice ? { practice: true } : {}) };
  }

  function updateTeacher(id, payload) {
    const existing = db.prepare('SELECT id FROM teachers WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Преподаватель не найден.', 'NOT_FOUND');

    const name = requireNonEmptyString(payload.name, 'ФИО преподавателя', 140);
    const departments = validateDepartmentsList(payload.departments);
    const position = cleanString(payload.position, 100) || 'преподаватель';
    const degree = cleanString(payload.degree, 60);
    const title = cleanString(payload.title, 80);
    const email = normalizeEmail(payload.email);
    const practice = Boolean(payload.practice);

    withTransaction(db, () => {
      db.prepare(
        'UPDATE teachers SET name = ?, position = ?, degree = ?, title = ?, email = ?, practice = ? WHERE id = ?'
      ).run(name, position, degree, title, email, practice ? 1 : 0, id);
      db.prepare('DELETE FROM teacher_departments WHERE teacher_id = ?').run(id);
      const insDept = db.prepare('INSERT INTO teacher_departments (teacher_id, department_id) VALUES (?, ?)');
      for (const deptId of departments) insDept.run(id, deptId);
    });

    return { id, name, departments, position, degree, title, email, ...(practice ? { practice: true } : {}) };
  }

  function deleteTeacher(id) {
    const existing = db.prepare('SELECT id FROM teachers WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Преподаватель не найден.', 'NOT_FOUND');
    const used = db.prepare('SELECT name FROM disciplines WHERE teacher_id = ?').all(id);
    if (used.length) {
      const names = used.map((d) => `«${d.name}»`).join(', ');
      throw new ApiError(409, `Нельзя удалить преподавателя: он указан в дисциплинах ${names}. Сначала назначьте другого преподавателя.`, 'CONFLICT');
    }
    db.prepare('DELETE FROM teachers WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* --- Groups CRUD --- */

  function createGroup(payload) {
    const code = requireNonEmptyString(payload.code, 'Код группы', 40);
    const course = Math.round(Number(payload.course));
    if (!Number.isFinite(course) || course < 1 || course > 6) {
      throw new ApiError(400, 'Курс должен быть числом от 1 до 6.');
    }
    const departmentId = requireNonEmptyString(payload.departmentId, 'Кафедра', 64);
    if (!db.prepare('SELECT id FROM departments WHERE id = ?').get(departmentId)) {
      throw new ApiError(400, 'Указанная кафедра не найдена.');
    }
    const dup = db.prepare('SELECT id FROM groups WHERE code = ? COLLATE NOCASE').get(code);
    if (dup) throw new ApiError(409, 'Группа с таким кодом уже есть.', 'CONFLICT');

    const programCode = cleanString(payload.programCode, 40);
    const programName = cleanString(payload.programName, 160) || 'Направление не указано';
    const color = VALID_TONES.has(payload.color) ? payload.color : 'blue';
    const id = slugifyId('g', code);

    db.prepare(
      'INSERT INTO groups (id, code, program_code, program_name, course, department_id, color) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, code, programCode, programName, course, departmentId, color);

    return { id, code, programCode, programName, course, departmentId, color, students: [] };
  }

  function updateGroup(id, payload) {
    const existing = db.prepare('SELECT id FROM groups WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Группа не найдена.', 'NOT_FOUND');

    const code = requireNonEmptyString(payload.code, 'Код группы', 40);
    const dup = db.prepare('SELECT id FROM groups WHERE code = ? COLLATE NOCASE AND id != ?').get(code, id);
    if (dup) throw new ApiError(409, 'Группа с таким кодом уже есть.', 'CONFLICT');

    const course = Math.round(Number(payload.course));
    if (!Number.isFinite(course) || course < 1 || course > 6) {
      throw new ApiError(400, 'Курс должен быть числом от 1 до 6.');
    }
    const departmentId = requireNonEmptyString(payload.departmentId, 'Кафедра', 64);
    if (!db.prepare('SELECT id FROM departments WHERE id = ?').get(departmentId)) {
      throw new ApiError(400, 'Указанная кафедра не найдена.');
    }
    const programCode = cleanString(payload.programCode, 40);
    const programName = cleanString(payload.programName, 160) || 'Направление не указано';
    const color = VALID_TONES.has(payload.color) ? payload.color : 'blue';

    db.prepare(
      'UPDATE groups SET code = ?, program_code = ?, program_name = ?, course = ?, department_id = ?, color = ? WHERE id = ?'
    ).run(code, programCode, programName, course, departmentId, color, id);

    return { id, code, programCode, programName, course, departmentId, color };
  }

  function deleteGroup(id) {
    const total = db.prepare('SELECT COUNT(*) AS cnt FROM groups').get().cnt;
    if (total <= 1) throw new ApiError(409, 'Нельзя удалить единственную группу.', 'CONFLICT');
    const existing = db.prepare('SELECT id FROM groups WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Группа не найдена.', 'NOT_FOUND');
    db.prepare('DELETE FROM groups WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* --- Students CRUD --- */

  function createStudent(groupId, payload) {
    if (!db.prepare('SELECT id FROM groups WHERE id = ?').get(groupId)) {
      throw new ApiError(404, 'Группа не найдена.', 'NOT_FOUND');
    }
    const name = requireNonEmptyString(payload.name, 'ФИО студента', 140);
    const starosta = Boolean(payload.starosta);
    const id = slugifyId('s', name);

    withTransaction(db, () => {
      if (starosta) {
        db.prepare('UPDATE students SET starosta = 0 WHERE group_id = ?').run(groupId);
      }
      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM students WHERE group_id = ?').get(groupId).m;
      db.prepare(
        'INSERT INTO students (id, group_id, name, starosta, sort_order) VALUES (?, ?, ?, ?, ?)'
      ).run(id, groupId, name, starosta ? 1 : 0, maxOrder + 1);
    });

    return { id, groupId, name, starosta };
  }

  function updateStudent(id, payload) {
    const existing = db.prepare('SELECT id, group_id FROM students WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Студент не найден.', 'NOT_FOUND');
    const name = requireNonEmptyString(payload.name, 'ФИО студента', 140);
    const starosta = Boolean(payload.starosta);

    withTransaction(db, () => {
      if (starosta) {
        db.prepare('UPDATE students SET starosta = 0 WHERE group_id = ?').run(existing.group_id);
      }
      db.prepare('UPDATE students SET name = ?, starosta = ? WHERE id = ?').run(name, starosta ? 1 : 0, id);
    });

    return { id, groupId: existing.group_id, name, starosta };
  }

  function deleteStudent(id) {
    const existing = db.prepare('SELECT id FROM students WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Студент не найден.', 'NOT_FOUND');
    db.prepare('DELETE FROM students WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* --- Disciplines CRUD --- */

  function normalizeTopics(topics) {
    if (Array.isArray(topics)) {
      return topics.map((t) => cleanString(t, 200)).filter(Boolean).slice(0, 100);
    }
    if (typeof topics === 'string') {
      return topics.split(/\r?\n/).map((t) => cleanString(t, 200)).filter(Boolean).slice(0, 100);
    }
    return [];
  }

  function validateGroupIds(groups) {
    if (!Array.isArray(groups) || groups.length === 0) {
      throw new ApiError(400, 'Выберите хотя бы одну группу.');
    }
    const unique = [...new Set(groups.map((g) => cleanString(g, 64)).filter(Boolean))];
    if (!unique.length) throw new ApiError(400, 'Выберите хотя бы одну группу.');
    const check = db.prepare('SELECT id FROM groups WHERE id = ?');
    for (const groupId of unique) {
      if (!check.get(groupId)) throw new ApiError(400, `Группа не найдена: ${groupId}.`);
    }
    return unique;
  }

  function createDiscipline(payload) {
    const name = requireNonEmptyString(payload.name, 'Название дисциплины', 160);
    const shortName = cleanString(payload.shortName, 80) || name;
    const teacherId = requireNonEmptyString(payload.teacherId, 'Преподаватель', 64);
    if (!db.prepare('SELECT id FROM teachers WHERE id = ?').get(teacherId)) {
      throw new ApiError(400, 'Выбранный преподаватель не найден.');
    }
    const departmentId = requireNonEmptyString(payload.departmentId, 'Кафедра', 64);
    if (!db.prepare('SELECT id FROM departments WHERE id = ?').get(departmentId)) {
      throw new ApiError(400, 'Выбранная кафедра не найдена.');
    }
    const groups = validateGroupIds(payload.groups);
    const color = VALID_TONES.has(payload.color) ? payload.color : 'blue';
    const control = VALID_CONTROLS.has(payload.control) ? payload.control : 'Экзамен';
    const topics = normalizeTopics(payload.topics);
    const id = slugifyId('d', shortName);

    withTransaction(db, () => {
      db.prepare(
        'INSERT INTO disciplines (id, name, short_name, teacher_id, department_id, color, control, topics_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(id, name, shortName, teacherId, departmentId, color, control, JSON.stringify(topics));
      const insGroup = db.prepare('INSERT INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)');
      for (const gid of groups) insGroup.run(id, gid);
    });

    return { id, name, shortName, teacherId, departmentId, groups, color, control, topics };
  }

  function updateDiscipline(id, payload) {
    const existing = db.prepare('SELECT id FROM disciplines WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Дисциплина не найдена.', 'NOT_FOUND');

    const name = requireNonEmptyString(payload.name, 'Название дисциплины', 160);
    const shortName = cleanString(payload.shortName, 80) || name;
    const teacherId = requireNonEmptyString(payload.teacherId, 'Преподаватель', 64);
    if (!db.prepare('SELECT id FROM teachers WHERE id = ?').get(teacherId)) {
      throw new ApiError(400, 'Выбранный преподаватель не найден.');
    }
    const departmentId = requireNonEmptyString(payload.departmentId, 'Кафедра', 64);
    if (!db.prepare('SELECT id FROM departments WHERE id = ?').get(departmentId)) {
      throw new ApiError(400, 'Выбранная кафедра не найдена.');
    }
    const groups = validateGroupIds(payload.groups);
    const color = VALID_TONES.has(payload.color) ? payload.color : 'blue';
    const control = VALID_CONTROLS.has(payload.control) ? payload.control : 'Экзамен';
    const topics = normalizeTopics(payload.topics);

    const prevGroups = db
      .prepare('SELECT group_id FROM discipline_groups WHERE discipline_id = ?')
      .all(id)
      .map((r) => r.group_id);
    const removedGroups = prevGroups.filter((gid) => !groups.includes(gid));

    withTransaction(db, () => {
      db.prepare(
        'UPDATE disciplines SET name = ?, short_name = ?, teacher_id = ?, department_id = ?, color = ?, control = ?, topics_json = ? WHERE id = ?'
      ).run(name, shortName, teacherId, departmentId, color, control, JSON.stringify(topics), id);
      db.prepare('DELETE FROM discipline_groups WHERE discipline_id = ?').run(id);
      const insGroup = db.prepare('INSERT INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)');
      for (const gid of groups) insGroup.run(id, gid);

      const delSlots = db.prepare('DELETE FROM schedule_slots WHERE discipline_id = ? AND group_id = ?');
      const delLessons = db.prepare('DELETE FROM lessons WHERE discipline_id = ? AND group_id = ?');
      for (const gid of removedGroups) {
        delSlots.run(id, gid);
        delLessons.run(id, gid);
      }
    });

    return { id, name, shortName, teacherId, departmentId, groups, color, control, topics };
  }

  function deleteDiscipline(id) {
    const total = db.prepare('SELECT COUNT(*) AS cnt FROM disciplines').get().cnt;
    if (total <= 1) throw new ApiError(409, 'Нельзя удалить единственную дисциплину.', 'CONFLICT');
    const existing = db.prepare('SELECT id FROM disciplines WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Дисциплина не найдена.', 'NOT_FOUND');
    db.prepare('DELETE FROM disciplines WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* --- Schedule CRUD --- */

  function createScheduleSlot(payload) {
    const groupId = requireNonEmptyString(payload.groupId, 'Группа', 64);
    if (!db.prepare('SELECT id FROM groups WHERE id = ?').get(groupId)) {
      throw new ApiError(404, 'Группа не найдена.', 'NOT_FOUND');
    }
    const day = Number(payload.day);
    if (!VALID_DAYS.has(day)) throw new ApiError(400, 'Выберите день недели (Пн–Сб).');
    const pair = Number(payload.pair);
    if (!db.prepare('SELECT pair FROM bells WHERE pair = ?').get(pair)) {
      throw new ApiError(400, 'Указанной пары нет в расписании звонков.');
    }
    const disciplineId = requireNonEmptyString(payload.disciplineId, 'Дисциплина', 64);
    const disc = db.prepare('SELECT id, name FROM disciplines WHERE id = ?').get(disciplineId);
    if (!disc) throw new ApiError(400, 'Выбранная дисциплина не найдена.');
    const type = VALID_LESSON_TYPES.has(payload.type) ? payload.type : 'lecture';
    const room = cleanString(payload.room, 24);

    const conflict = db
      .prepare(
        `SELECT d.name AS disciplineName
         FROM schedule_slots s
         JOIN disciplines d ON d.id = s.discipline_id
         WHERE s.group_id = ? AND s.day = ? AND s.pair = ?`
      )
      .get(groupId, day, pair);
    if (conflict) {
      throw new ApiError(409, `На это время у группы уже стоит пара «${conflict.disciplineName}». Выберите другое время.`, 'CONFLICT');
    }

    const id = makeSlotId();
    withTransaction(db, () => {
      db.prepare('INSERT OR IGNORE INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)').run(disciplineId, groupId);
      db.prepare(
        'INSERT INTO schedule_slots (id, group_id, day, pair, discipline_id, type, room) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(id, groupId, day, pair, disciplineId, type, room);
    });

    return { id, groupId, day, pair, disciplineId, type, room };
  }

  function updateScheduleSlot(id, payload) {
    const existing = db.prepare('SELECT * FROM schedule_slots WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Пара в расписании не найдена.', 'NOT_FOUND');

    const groupId = existing.group_id;
    const day = Number(payload.day);
    if (!VALID_DAYS.has(day)) throw new ApiError(400, 'Выберите день недели (Пн–Сб).');
    const pair = Number(payload.pair);
    if (!db.prepare('SELECT pair FROM bells WHERE pair = ?').get(pair)) {
      throw new ApiError(400, 'Указанной пары нет в расписании звонков.');
    }
    const disciplineId = requireNonEmptyString(payload.disciplineId, 'Дисциплина', 64);
    if (!db.prepare('SELECT id FROM disciplines WHERE id = ?').get(disciplineId)) {
      throw new ApiError(400, 'Выбранная дисциплина не найдена.');
    }
    const type = VALID_LESSON_TYPES.has(payload.type) ? payload.type : 'lecture';
    const room = cleanString(payload.room, 24);

    const conflict = db
      .prepare(
        `SELECT d.name AS disciplineName
         FROM schedule_slots s
         JOIN disciplines d ON d.id = s.discipline_id
         WHERE s.group_id = ? AND s.day = ? AND s.pair = ? AND s.id != ?`
      )
      .get(groupId, day, pair, id);
    if (conflict) {
      throw new ApiError(409, `На это время у группы уже стоит пара «${conflict.disciplineName}». Выберите другое время.`, 'CONFLICT');
    }

    withTransaction(db, () => {
      db.prepare('INSERT OR IGNORE INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)').run(disciplineId, groupId);
      db.prepare(
        'UPDATE schedule_slots SET day = ?, pair = ?, discipline_id = ?, type = ?, room = ? WHERE id = ?'
      ).run(day, pair, disciplineId, type, room, id);
    });

    return { id, groupId, day, pair, disciplineId, type, room };
  }

  function deleteScheduleSlot(id) {
    const existing = db.prepare('SELECT id FROM schedule_slots WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Пара в расписании не найдена.', 'NOT_FOUND');
    db.prepare('DELETE FROM schedule_slots WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* --- Bells --- */

  function updateBell(pairNum, payload) {
    const pair = Number(pairNum);
    const bells = db
      .prepare('SELECT pair, roman, start_time AS start, end_time AS end, break_minutes AS breakMinutes FROM bells ORDER BY pair')
      .all();
    const targetIdx = bells.findIndex((b) => b.pair === pair);
    if (targetIdx === -1) throw new ApiError(404, 'Пара не найдена.', 'NOT_FOUND');

    const start = cleanString(payload.start, 10);
    const end = cleanString(payload.end, 10);
    const breakMinutes = Number(payload.breakMinutes);
    if (!isValidTime(start) || !isValidTime(end)) {
      throw new ApiError(400, 'Укажите время в формате ЧЧ:ММ.');
    }

    const updated = bells.map((b) =>
      b.pair === pair ? { ...b, start, end, breakMinutes: Math.round(breakMinutes) } : b
    );
    validateBellSchedule(updated);

    db.prepare('UPDATE bells SET start_time = ?, end_time = ?, break_minutes = ? WHERE pair = ?').run(
      start,
      end,
      Math.round(breakMinutes),
      pair
    );
    return updated[targetIdx];
  }

  /* --- Lessons & Attendance Records --- */

  function createLesson(payload) {
    const groupId = requireNonEmptyString(payload.groupId, 'Группа', 64);
    const group = db.prepare('SELECT id, code FROM groups WHERE id = ?').get(groupId);
    if (!group) throw new ApiError(404, 'Группа не найдена.', 'NOT_FOUND');

    const disciplineId = requireNonEmptyString(payload.disciplineId, 'Дисциплина', 64);
    if (!db.prepare('SELECT id FROM disciplines WHERE id = ?').get(disciplineId)) {
      throw new ApiError(404, 'Дисциплина не найдена.', 'NOT_FOUND');
    }

    const date = cleanString(payload.date, 10);
    if (!isValidIsoDate(date)) throw new ApiError(400, 'Укажите корректную дату занятия (ГГГГ-ММ-ДД).');

    const pair = Number(payload.pair);
    const bell = db.prepare('SELECT pair, roman FROM bells WHERE pair = ?').get(pair);
    if (!bell) throw new ApiError(400, 'Выберите корректный номер пары.');

    if (!VALID_LESSON_TYPES.has(payload.type)) throw new ApiError(400, 'Выберите тип занятия.');
    const room = cleanString(payload.room, 24);
    const topic = cleanString(payload.topic, 140) || 'Тема не указана';
    const markAllPresent = Boolean(payload.markAllPresent);

    const conflict = db
      .prepare('SELECT id FROM lessons WHERE group_id = ? AND date = ? AND pair = ?')
      .get(groupId, date, pair);
    if (conflict) {
      throw new ApiError(
        409,
        `У группы ${group.code} в эту дату уже есть занятие ${bell.roman} парой. Выберите другую пару или дату.`,
        'CONFLICT'
      );
    }

    const id = makeLessonId();
    const initialRecords = {};
    withTransaction(db, () => {
      db.prepare('INSERT OR IGNORE INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)').run(disciplineId, groupId);
      db.prepare(
        'INSERT INTO lessons (id, group_id, discipline_id, date, pair, type, room, topic) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(id, groupId, disciplineId, date, pair, payload.type, room, topic);

      if (markAllPresent) {
        const students = db.prepare('SELECT id FROM students WHERE group_id = ?').all(groupId);
        const now = new Date().toISOString();
        const ins = db.prepare(
          'INSERT INTO records (lesson_id, student_id, grade, mark_1, mark_2, note, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?)'
        );
        for (const s of students) {
          ins.run(id, s.id, 'present', 'present', '', now);
          initialRecords[s.id] = { grade: null, marks: ['present', 'present'], note: '' };
        }
      }
    });

    return {
      lesson: { id, groupId, disciplineId, date, pair, type: payload.type, room, topic },
      records: initialRecords,
    };
  }

  function updateLesson(id, payload) {
    const existing = db.prepare('SELECT * FROM lessons WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Занятие не найдено.', 'NOT_FOUND');

    const group = db.prepare('SELECT id, code FROM groups WHERE id = ?').get(existing.group_id);
    const date = cleanString(payload.date, 10);
    if (!isValidIsoDate(date)) throw new ApiError(400, 'Укажите корректную дату занятия (ГГГГ-ММ-ДД).');

    const pair = Number(payload.pair);
    const bell = db.prepare('SELECT pair, roman FROM bells WHERE pair = ?').get(pair);
    if (!bell) throw new ApiError(400, 'Выберите корректный номер пары.');

    if (!VALID_LESSON_TYPES.has(payload.type)) throw new ApiError(400, 'Выберите тип занятия.');
    const room = cleanString(payload.room, 24);
    const topic = cleanString(payload.topic, 140) || 'Тема не указана';

    const conflict = db
      .prepare('SELECT id FROM lessons WHERE group_id = ? AND date = ? AND pair = ? AND id != ?')
      .get(existing.group_id, date, pair, id);
    if (conflict) {
      throw new ApiError(
        409,
        `У группы ${group ? group.code : existing.group_id} в эту дату уже есть занятие ${bell.roman} парой. Выберите другую пару или дату.`,
        'CONFLICT'
      );
    }

    db.prepare('UPDATE lessons SET date = ?, pair = ?, type = ?, room = ?, topic = ? WHERE id = ?').run(
      date,
      pair,
      payload.type,
      room,
      topic,
      id
    );

    return {
      id,
      groupId: existing.group_id,
      disciplineId: existing.discipline_id,
      date,
      pair,
      type: payload.type,
      room,
      topic,
    };
  }

  function deleteLesson(id) {
    const existing = db.prepare('SELECT id FROM lessons WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Занятие не найдено.', 'NOT_FOUND');
    db.prepare('DELETE FROM lessons WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  function upsertRecord(lessonId, studentId, payload) {
    const lesson = db.prepare('SELECT id, group_id FROM lessons WHERE id = ?').get(lessonId);
    if (!lesson) throw new ApiError(404, 'Занятие не найдено.', 'NOT_FOUND');

    const student = db.prepare('SELECT id, group_id FROM students WHERE id = ?').get(studentId);
    if (!student) throw new ApiError(404, 'Студент не найден.', 'NOT_FOUND');
    if (student.group_id !== lesson.group_id) {
      throw new ApiError(400, 'Студент не состоит в группе этого занятия.');
    }

    const grade = normalizeGrade(payload.grade);
    const marksRaw = Array.isArray(payload.marks) ? payload.marks : [null, null];
    const mark1 = normalizeMark(marksRaw[0]);
    const mark2 = normalizeMark(marksRaw[1]);
    const note = cleanString(payload.note, 120);

    const isEmpty = grade === null && mark1 === null && mark2 === null && note === '';
    if (isEmpty) {
      db.prepare('DELETE FROM records WHERE lesson_id = ? AND student_id = ?').run(lessonId, studentId);
      return { lessonId, studentId, record: null };
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO records (lesson_id, student_id, grade, mark_1, mark_2, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(lesson_id, student_id) DO UPDATE SET
         grade = excluded.grade,
         mark_1 = excluded.mark_1,
         mark_2 = excluded.mark_2,
         note = excluded.note,
         updated_at = excluded.updated_at`
    ).run(lessonId, studentId, grade, mark1, mark2, note, now);

    return { lessonId, studentId, record: { grade, marks: [mark1, mark2], note } };
  }

  /* --- Full Backup / Restore --- */

  function restoreBackupSnapshot(payload) {
    if (!payload || typeof payload !== 'object' || !payload.data || !payload.state) {
      throw new ApiError(400, 'Неверный формат резервной копии: ожидаются разделы data и state.');
    }
    const { data, state } = payload;
    const requiredArrays = ['DEPARTMENTS', 'TEACHERS', 'GROUPS', 'DISCIPLINES', 'BELLS'];
    for (const key of requiredArrays) {
      if (!Array.isArray(data[key]) || data[key].length === 0) {
        throw new ApiError(400, `Резервная копия повреждена: отсутствует или пуст список ${key}.`);
      }
    }
    if (!Array.isArray(state.lessons) || typeof state.records !== 'object' || !state.records) {
      throw new ApiError(400, 'Резервная копия повреждена: неверный формат state.');
    }
    validateBellSchedule(data.BELLS);

    withTransaction(db, () => {
      clearAllData(db);
      insertDataSnapshot(db, data);
      insertJournalState(db, state);
    });

    return getBootstrapSnapshot();
  }

  return {
    getDataSnapshot,
    getJournalState,
    getBootstrapSnapshot,
    seedIfEmpty,
    resetAllToSeed,
    resetJournalOnly,
    createDepartment,
    updateDepartment,
    deleteDepartment,
    createTeacher,
    updateTeacher,
    deleteTeacher,
    createGroup,
    updateGroup,
    deleteGroup,
    createStudent,
    updateStudent,
    deleteStudent,
    createDiscipline,
    updateDiscipline,
    deleteDiscipline,
    createScheduleSlot,
    updateScheduleSlot,
    deleteScheduleSlot,
    updateBell,
    createLesson,
    updateLesson,
    deleteLesson,
    upsertRecord,
    restoreBackupSnapshot,
  };
}
