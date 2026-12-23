import crypto from 'node:crypto';
import { withTransaction } from './db.js';
import {
  createSeedJournalState,
  loadBaseSeedData,
  normalizeSnapshotData,
} from './seed.js';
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
const DAY_BY_ID = new Map(DAYS.map((d) => [d.id, d]));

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

function makeStreamId(prefix) {
  return `stream-${slugifyId('s', prefix).replace(/^s-/, '')}`;
}

function isoWeekDay(dateIso) {
  const [y, m, d] = String(dateIso).split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day;
}

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function uniqueList(values, maxLength = 64) {
  const result = [];
  const seen = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const cleaned = cleanString(value, maxLength);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

function placeholders(count) {
  return new Array(count).fill('?').join(', ');
}

function insertDataSnapshot(db, rawData) {
  const data = normalizeSnapshotData(rawData);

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

  const insRoom = db.prepare(
    `INSERT INTO rooms (name, capacity, sort_order) VALUES (?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET capacity = excluded.capacity, sort_order = excluded.sort_order`
  );
  data.ROOMS.forEach((room, idx) => {
    insRoom.run(room.name, room.capacity, idx);
  });

  const insDisc = db.prepare(
    'INSERT INTO disciplines (id, name, short_name, teacher_id, department_id, color, control, topics_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insDiscTeacher = db.prepare(
    'INSERT INTO discipline_teachers (discipline_id, teacher_id) VALUES (?, ?)'
  );
  const insDiscGroup = db.prepare(
    'INSERT INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)'
  );
  for (const d of data.DISCIPLINES) {
    const teacherIds = d.teacherIds && d.teacherIds.length ? d.teacherIds : [d.teacherId];
    insDisc.run(
      d.id,
      d.name,
      d.shortName || d.name,
      teacherIds[0],
      d.departmentId,
      d.color || 'blue',
      d.control || 'Экзамен',
      JSON.stringify(Array.isArray(d.topics) ? d.topics : [])
    );
    for (const teacherId of teacherIds) {
      insDiscTeacher.run(d.id, teacherId);
    }
    for (const groupId of d.groups || []) {
      insDiscGroup.run(d.id, groupId);
    }
  }

  const insStream = db.prepare(
    'INSERT INTO streams (id, name, discipline_id, teacher_id) VALUES (?, ?, ?, ?)'
  );
  const insStreamGroup = db.prepare(
    'INSERT INTO stream_groups (stream_id, group_id) VALUES (?, ?)'
  );
  for (const stream of data.STREAMS) {
    insStream.run(stream.id, stream.name, stream.disciplineId, stream.teacherId);
    for (const groupId of stream.groups || []) {
      insStreamGroup.run(stream.id, groupId);
    }
  }

  const insBell = db.prepare(
    'INSERT INTO bells (pair, roman, start_time, end_time, break_minutes) VALUES (?, ?, ?, ?, ?)'
  );
  for (const b of data.BELLS) {
    insBell.run(b.pair, b.roman, b.start, b.end, b.breakMinutes ?? 0);
  }

  const insSlot = db.prepare(
    'INSERT OR IGNORE INTO schedule_slots (id, stream_id, day, pair, type, room) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertedSlots = new Set();
  const streamById = new Map(data.STREAMS.map((s) => [s.id, s]));
  for (const [groupId, slots] of Object.entries(data.SCHEDULE || {})) {
    for (const slot of slots || []) {
      let streamId = slot.streamId;
      if (!streamId) {
        const stream = data.STREAMS.find((item) =>
          item.disciplineId === slot.disciplineId && item.groups.indexOf(groupId) !== -1
        );
        streamId = stream ? stream.id : null;
      }
      if (!streamId || !streamById.has(streamId)) continue;
      const uniqueKey = `${streamId}|${slot.day}|${slot.pair}`;
      if (insertedSlots.has(uniqueKey)) continue;
      insertedSlots.add(uniqueKey);
      insSlot.run(
        slot.id || makeSlotId(),
        streamId,
        slot.day,
        slot.pair,
        slot.type || 'lecture',
        slot.room || ''
      );
    }
  }

  return data;
}

function insertJournalState(db, state, normalizedData) {
  const insLesson = db.prepare(
    'INSERT INTO lessons (id, stream_id, teacher_id, date, pair, type, room, topic) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insRecord = db.prepare(
    `INSERT INTO records (lesson_id, student_id, grade, mark_1, mark_2, note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const now = new Date().toISOString();

  const streams = normalizedData.STREAMS || [];
  const streamById = new Map(streams.map((s) => [s.id, s]));
  function resolveStream(lesson) {
    if (lesson.streamId && streamById.has(lesson.streamId)) return streamById.get(lesson.streamId);
    if (lesson.streamId) {
      const row = db.prepare('SELECT id, name, discipline_id AS disciplineId, teacher_id AS teacherId FROM streams WHERE id = ?').get(lesson.streamId);
      if (row) return row;
    }
    return streams.find((stream) =>
      stream.disciplineId === lesson.disciplineId &&
      stream.groups.indexOf(lesson.groupId) !== -1 &&
      (!lesson.teacherId || stream.teacherId === lesson.teacherId)
    ) || streams.find((stream) =>
      stream.disciplineId === lesson.disciplineId &&
      stream.groups.indexOf(lesson.groupId) !== -1
    ) || null;
  }

  for (const lesson of state.lessons || []) {
    const stream = resolveStream(lesson);
    if (!stream) continue;
    const teacherId = lesson.teacherId || stream.teacherId;
    insLesson.run(
      lesson.id,
      stream.id,
      teacherId,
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
    DELETE FROM stream_groups;
    DELETE FROM streams;
    DELETE FROM discipline_teachers;
    DELETE FROM discipline_groups;
    DELETE FROM disciplines;
    DELETE FROM students;
    DELETE FROM groups;
    DELETE FROM teacher_departments;
    DELETE FROM teachers;
    DELETE FROM departments;
    DELETE FROM bells;
    DELETE FROM rooms;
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

    const ROOMS = db
      .prepare('SELECT name, capacity FROM rooms ORDER BY sort_order, name')
      .all()
      .map((r) => ({ name: r.name, capacity: r.capacity }));

    const discRows = db
      .prepare('SELECT id, name, short_name, teacher_id, department_id, color, control, topics_json FROM disciplines ORDER BY name')
      .all();
    const discTeacherRows = db
      .prepare('SELECT discipline_id, teacher_id FROM discipline_teachers ORDER BY teacher_id')
      .all();
    const teachersByDisc = new Map();
    for (const row of discTeacherRows) {
      if (!teachersByDisc.has(row.discipline_id)) teachersByDisc.set(row.discipline_id, []);
      teachersByDisc.get(row.discipline_id).push(row.teacher_id);
    }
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
      let teacherIds = teachersByDisc.get(d.id) || [];
      if (!teacherIds.length) teacherIds = [d.teacher_id];
      if (!d.teacher_id || teacherIds.indexOf(d.teacher_id) === -1) teacherIds = [d.teacher_id, ...teacherIds];
      return {
        id: d.id,
        name: d.name,
        shortName: d.short_name,
        teacherId: teacherIds[0],
        teacherIds: [...new Set(teacherIds)],
        departmentId: d.department_id,
        groups: groupsByDisc.get(d.id) || [],
        color: d.color,
        control: d.control,
        topics,
      };
    });

    const STREAMS = db
      .prepare(
        `SELECT s.id, s.name, s.discipline_id AS disciplineId, s.teacher_id AS teacherId
         FROM streams s
         ORDER BY s.name`
      )
      .all()
      .map((s) => {
        const groups = db
          .prepare('SELECT group_id FROM stream_groups WHERE stream_id = ? ORDER BY group_id')
          .all(s.id)
          .map((r) => r.group_id);
        return { ...s, groups };
      });
    const streamById = new Map(STREAMS.map((s) => [s.id, s]));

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
      .prepare(
        `SELECT sl.id, sl.stream_id AS streamId, sl.day, sl.pair, sl.type, sl.room,
                s.discipline_id AS disciplineId, s.teacher_id AS teacherId, s.name AS streamName
         FROM schedule_slots sl
         JOIN streams s ON s.id = sl.stream_id
         ORDER BY sl.day, sl.pair, s.name`
      )
      .all();
    const SCHEDULE = {};
    for (const g of GROUPS) SCHEDULE[g.id] = [];
    for (const s of slotRows) {
      const stream = streamById.get(s.streamId);
      if (!stream) continue;
      const slot = {
        id: s.id,
        streamId: s.streamId,
        streamName: s.streamName,
        day: s.day,
        pair: s.pair,
        disciplineId: s.disciplineId,
        teacherId: s.teacherId,
        type: s.type,
        room: s.room,
        groupIds: stream.groups.slice(),
      };
      for (const groupId of stream.groups) {
        if (!SCHEDULE[groupId]) SCHEDULE[groupId] = [];
        SCHEDULE[groupId].push(slot);
      }
    }

    return {
      DEPARTMENTS,
      TEACHERS,
      GROUPS,
      DISCIPLINES,
      ROOMS,
      STREAMS,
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
        `SELECT l.id, l.stream_id AS streamId, s.discipline_id AS disciplineId,
                l.teacher_id AS teacherId, l.date, l.pair, l.type, l.room, l.topic
         FROM lessons l
         JOIN streams s ON s.id = l.stream_id
         ORDER BY l.date, l.pair, l.stream_id`
      )
      .all()
      .map((l) => {
        const groupIds = db
          .prepare('SELECT group_id FROM stream_groups WHERE stream_id = ? ORDER BY group_id')
          .all(l.streamId)
          .map((r) => r.group_id);
        return { ...l, groupIds, groupId: groupIds[0] || null };
      });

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
      const normalized = insertDataSnapshot(db, baseData);
      insertJournalState(db, seedState, normalized);
    });
    return getBootstrapSnapshot();
  }

  function resetJournalOnly(now = new Date()) {
    const currentData = normalizeSnapshotData(getDataSnapshot());
    const seedState = createSeedJournalState(currentData, now);
    withTransaction(db, () => {
      db.exec('DELETE FROM records; DELETE FROM lessons;');
      insertJournalState(db, seedState, currentData);
    });
    return getJournalState();
  }

  /* --- Общие проверки потоков, аудиторий и конфликтов --- */

  function getStream(streamId) {
    const row = db
      .prepare('SELECT id, name, discipline_id AS disciplineId, teacher_id AS teacherId FROM streams WHERE id = ?')
      .get(streamId);
    if (!row) return null;
    const groups = db
      .prepare('SELECT group_id FROM stream_groups WHERE stream_id = ? ORDER BY group_id')
      .all(streamId)
      .map((r) => r.group_id);
    return { ...row, groups };
  }

  function defaultStreamName(discipline, groupIds) {
    const codes = groupIds
      .map((groupId) => db.prepare('SELECT code FROM groups WHERE id = ?').get(groupId)?.code || groupId)
      .sort((a, b) => a.localeCompare(b, 'ru'));
    return `${discipline.short_name || discipline.name} — ${codes.join(', ')}`;
  }

  function getDisciplineRow(disciplineId) {
    return db
      .prepare('SELECT id, name, short_name FROM disciplines WHERE id = ?')
      .get(disciplineId);
  }

  function getStreamDefaultName(stream) {
    const discipline = getDisciplineRow(stream.disciplineId);
    if (!discipline || !stream.groups.length) return '';
    return defaultStreamName(discipline, stream.groups);
  }

  function collectAutoStreamNames(streamIds) {
    const result = new Map();
    for (const streamId of streamIds) {
      const stream = getStream(streamId);
      if (!stream) continue;
      result.set(streamId, {
        name: stream.name,
        defaultName: getStreamDefaultName(stream),
      });
    }
    return result;
  }

  function refreshAutoStreamNames(oldAuto) {
    for (const [streamId, info] of oldAuto.entries()) {
      if (info.name !== info.defaultName) continue;
      const stream = getStream(streamId);
      if (!stream || !stream.groups.length) continue;
      const nextName = getStreamDefaultName(stream);
      if (nextName && nextName !== stream.name) {
        db.prepare('UPDATE streams SET name = ? WHERE id = ?').run(nextName, streamId);
      }
    }
  }

  /* Чинит старые авто-названия потоков после изменения состава групп:
     "Дисциплина — МТ-24, ПИ-24, ЭК-24, ЭЭ-24" при фактических группах МТ-24, ПИ-24. */
  function repairStaleStreamNames() {
    const rows = db
      .prepare(
        `SELECT s.id, s.name, s.discipline_id AS disciplineId,
                d.short_name, d.name AS disciplineName
         FROM streams s
         JOIN disciplines d ON d.id = s.discipline_id`
      )
      .all();
    for (const row of rows) {
      const stream = getStream(row.id);
      if (!stream || !stream.groups.length) continue;
      const prefix = `${row.short_name || row.disciplineName} — `;
      if (!row.name.startsWith(prefix)) continue;
      const tokens = row.name.slice(prefix.length).split(',').map((part) => part.trim()).filter(Boolean);
      if (!tokens.length || !tokens.every((token) => /^[А-ЯЁA-Z]{1,4}-\d{1,4}$/.test(token))) continue;
      const nextName = defaultStreamName({ short_name: row.short_name, name: row.disciplineName }, stream.groups);
      if (nextName !== row.name) {
        db.prepare('UPDATE streams SET name = ? WHERE id = ?').run(nextName, row.id);
      }
    }
  }

  function getDisciplineTeacherIds(disciplineId) {
    return db
      .prepare('SELECT teacher_id FROM discipline_teachers WHERE discipline_id = ?')
      .all(disciplineId)
      .map((r) => r.teacher_id);
  }

  function validateTeacherIds(rawTeacherIds, rawTeacherId) {
    let list = Array.isArray(rawTeacherIds) ? rawTeacherIds : (rawTeacherId ? [rawTeacherId] : []);
    list = uniqueList(list, 64);
    if (!list.length) throw new ApiError(400, 'Выберите хотя бы одного преподавателя.');
    const checkTeacher = db.prepare('SELECT id FROM teachers WHERE id = ?');
    for (const teacherId of list) {
      if (!checkTeacher.get(teacherId)) throw new ApiError(400, `Преподаватель не найден: ${teacherId}.`);
    }
    return list;
  }

  function requireRoom(rawRoom) {
    const roomName = cleanString(rawRoom, 24);
    if (!roomName) throw new ApiError(400, 'Укажите аудиторию.');
    const room = db.prepare('SELECT name, capacity FROM rooms WHERE name = ? COLLATE NOCASE').get(roomName);
    if (!room) throw new ApiError(400, `Аудитория «${roomName}» не найдена в справочнике аудиторий.`);
    return room;
  }

  function countStudentsInStream(streamId) {
    return db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM stream_groups sg
         JOIN students st ON st.group_id = sg.group_id
         WHERE sg.stream_id = ?`
      )
      .get(streamId).cnt;
  }

  function checkStreamCapacity(stream, room) {
    const students = countStudentsInStream(stream.id);
    if (students > room.capacity) {
      throw new ApiError(
        409,
        `В аудитории ${room.name} всего ${room.capacity} мест, а в потоке «${stream.name}» ${students} студентов. Уменьшите поток или выберите другую аудиторию.`,
        'CONFLICT'
      );
    }
  }

  function formatPlace(day, pair) {
    const dayMeta = DAY_BY_ID.get(Number(day));
    const bell = db.prepare('SELECT roman FROM bells WHERE pair = ?').get(Number(pair));
    return `${dayMeta ? dayMeta.full.toLowerCase() : 'день ' + day}, ${bell ? bell.roman : pair} пара`;
  }

  function formatPlaceDate(date, pair) {
    const bell = db.prepare('SELECT roman FROM bells WHERE pair = ?').get(Number(pair));
    return `${date}, ${bell ? bell.roman : pair} пара`;
  }

  function assertNoScheduleConflicts({ stream, day, pair, room, excludeId, ignoreStreamId = null, teacherId = null }) {
    const groupIds = stream.groups;
    const effectiveTeacherId = teacherId || stream.teacherId;
    if (groupIds.length) {
      const groupConflict = db
        .prepare(
          `SELECT g.code AS groupCode, d.name AS disciplineName, s.name AS streamName
           FROM schedule_slots sl
           JOIN streams s ON s.id = sl.stream_id
           JOIN stream_groups sg ON sg.stream_id = s.id
           JOIN groups g ON g.id = sg.group_id
           JOIN disciplines d ON d.id = s.discipline_id
           WHERE sl.day = ? AND sl.pair = ? AND sl.id != ?
             AND s.id != ?
             AND sg.group_id IN (${placeholders(groupIds.length)})
           LIMIT 1`
        )
        .get(day, pair, excludeId || '', ignoreStreamId || '', ...groupIds);
      if (groupConflict) {
        throw new ApiError(
          409,
          `У группы ${groupConflict.groupCode} на ${formatPlace(day, pair)} уже стоит пара «${groupConflict.disciplineName}» (поток «${groupConflict.streamName}»). Выберите другое время.`,
          'CONFLICT'
        );
      }
    }

    const teacherConflict = db
      .prepare(
        `SELECT s.name AS streamName, d.name AS disciplineName, t.name AS teacherName
         FROM schedule_slots sl
         JOIN streams s ON s.id = sl.stream_id
         JOIN disciplines d ON d.id = s.discipline_id
         JOIN teachers t ON t.id = s.teacher_id
         WHERE sl.day = ? AND sl.pair = ? AND s.teacher_id = ? AND sl.id != ? AND s.id != ?
         LIMIT 1`
      )
      .get(day, pair, effectiveTeacherId, excludeId || '', ignoreStreamId || '');
    if (teacherConflict) {
      throw new ApiError(
        409,
        `У преподавателя ${teacherConflict.teacherName} на ${formatPlace(day, pair)} уже стоит пара «${teacherConflict.disciplineName}» (поток «${teacherConflict.streamName}»). Выберите другого преподавателя или другое время.`,
        'CONFLICT'
      );
    }

    if (room && room.name) {
      const roomConflict = db
        .prepare(
          `SELECT s.name AS streamName, d.name AS disciplineName
           FROM schedule_slots sl
           JOIN streams s ON s.id = sl.stream_id
           JOIN disciplines d ON d.id = s.discipline_id
           WHERE sl.day = ? AND sl.pair = ? AND sl.room = ? COLLATE NOCASE AND sl.id != ? AND s.id != ?
           LIMIT 1`
        )
        .get(day, pair, room.name, excludeId || '', ignoreStreamId || '');
      if (roomConflict) {
        throw new ApiError(
          409,
          `Аудитория ${room.name} на ${formatPlace(day, pair)} уже занята потоком «${roomConflict.streamName}» («${roomConflict.disciplineName}»). Выберите другую аудиторию или время.`,
          'CONFLICT'
        );
      }
    }
  }

  function assertNoLessonConflicts({ stream, teacherId, date, pair, room, excludeId, ignoreStreamForSchedule = null }) {
    const groupIds = stream.groups;
    if (groupIds.length) {
      const groupConflict = db
        .prepare(
          `SELECT g.code AS groupCode, d.name AS disciplineName, s.name AS streamName
           FROM lessons l
           JOIN streams s ON s.id = l.stream_id
           JOIN stream_groups sg ON sg.stream_id = s.id
           JOIN groups g ON g.id = sg.group_id
           JOIN disciplines d ON d.id = s.discipline_id
           WHERE l.date = ? AND l.pair = ? AND l.id != ?
             AND sg.group_id IN (${placeholders(groupIds.length)})
           LIMIT 1`
        )
        .get(date, pair, excludeId || '', ...groupIds);
      if (groupConflict) {
        throw new ApiError(
          409,
          `У группы ${groupConflict.groupCode} ${formatPlaceDate(date, pair)} уже есть занятие «${groupConflict.disciplineName}» (поток «${groupConflict.streamName}»). Выберите другую пару или дату.`,
          'CONFLICT'
        );
      }
    }

    const teacherConflict = db
      .prepare(
        `SELECT s.name AS streamName, d.name AS disciplineName, t.name AS teacherName
         FROM lessons l
         JOIN streams s ON s.id = l.stream_id
         JOIN disciplines d ON d.id = s.discipline_id
         JOIN teachers t ON t.id = l.teacher_id
         WHERE l.date = ? AND l.pair = ? AND l.teacher_id = ? AND l.id != ?
         LIMIT 1`
      )
      .get(date, pair, teacherId, excludeId || '');
    if (teacherConflict) {
      throw new ApiError(
        409,
        `У преподавателя ${teacherConflict.teacherName} ${formatPlaceDate(date, pair)} уже есть занятие «${teacherConflict.disciplineName}» (поток «${teacherConflict.streamName}»). Выберите другого преподавателя или другую пару.`,
        'CONFLICT'
      );
    }

    if (room && room.name) {
      const roomConflict = db
        .prepare(
          `SELECT s.name AS streamName, d.name AS disciplineName
           FROM lessons l
           JOIN streams s ON s.id = l.stream_id
           JOIN disciplines d ON d.id = s.discipline_id
           WHERE l.date = ? AND l.pair = ? AND l.room = ? COLLATE NOCASE AND l.id != ?
           LIMIT 1`
        )
        .get(date, pair, room.name, excludeId || '');
      if (roomConflict) {
        throw new ApiError(
          409,
          `Аудитория ${room.name} ${formatPlaceDate(date, pair)} уже занята потоком «${roomConflict.streamName}» («${roomConflict.disciplineName}»). Выберите другую аудиторию или время.`,
          'CONFLICT'
        );
      }
    }

    const weekday = isoWeekDay(date);
    if (VALID_DAYS.has(weekday)) {
      assertNoScheduleConflicts({
        stream,
        day: weekday,
        pair,
        room,
        excludeId: '',
        ignoreStreamId: stream.id,
        teacherId,
      });
    }
  }

  function resolveStreamForLesson(payload) {
    if (payload.streamId) {
      const streamId = cleanString(payload.streamId, 64);
      const stream = getStream(streamId);
      if (!stream) throw new ApiError(400, 'Выбранный поток не найден.');
      return stream;
    }

    const groupId = requireNonEmptyString(payload.groupId, 'Группа', 64);
    const group = db.prepare('SELECT id, code FROM groups WHERE id = ?').get(groupId);
    if (!group) throw new ApiError(404, 'Группа не найдена.', 'NOT_FOUND');

    const disciplineId = requireNonEmptyString(payload.disciplineId, 'Дисциплина', 64);
    const discipline = db.prepare('SELECT id, name, short_name, teacher_id FROM disciplines WHERE id = ?').get(disciplineId);
    if (!discipline) throw new ApiError(404, 'Дисциплина не найдена.', 'NOT_FOUND');

    const allowedTeachers = getDisciplineTeacherIds(disciplineId);
    const teacherId = cleanString(payload.teacherId, 64) || allowedTeachers[0] || discipline.teacher_id;
    if (!allowedTeachers.includes(teacherId)) {
      throw new ApiError(400, 'Выбранный преподаватель не ведёт эту дисциплину.');
    }

    let stream = db
      .prepare(
        `SELECT s.id, s.name, s.discipline_id AS disciplineId, s.teacher_id AS teacherId,
                COUNT(sg.group_id) AS groupsCount
         FROM streams s
         JOIN stream_groups sg ON sg.stream_id = s.id
         WHERE s.discipline_id = ? AND s.teacher_id = ? AND sg.group_id = ?
         GROUP BY s.id
         ORDER BY groupsCount DESC, s.id
         LIMIT 1`
      )
      .get(disciplineId, teacherId, groupId);
    if (stream) {
      const full = getStream(stream.id);
      if (full) return full;
    }

    db.prepare('INSERT OR IGNORE INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)').run(disciplineId, groupId);
    const id = `stream-${disciplineId}-${groupId}-${teacherId}`;
    const name = defaultStreamName(discipline, [groupId]);
    db.prepare('INSERT INTO streams (id, name, discipline_id, teacher_id) VALUES (?, ?, ?, ?)').run(
      id,
      name,
      disciplineId,
      teacherId
    );
    db.prepare('INSERT INTO stream_groups (stream_id, group_id) VALUES (?, ?)').run(id, groupId);
    return getStream(id);
  }

  function ensureDefaultStreamsForDiscipline(disciplineId, shortName, teacherId, groupIds) {
    const insStream = db.prepare(
      'INSERT OR IGNORE INTO streams (id, name, discipline_id, teacher_id) VALUES (?, ?, ?, ?)'
    );
    const insStreamGroup = db.prepare(
      'INSERT OR IGNORE INTO stream_groups (stream_id, group_id) VALUES (?, ?)'
    );
    for (const groupId of groupIds) {
      const existing = db
        .prepare(
          `SELECT s.id FROM streams s
           JOIN stream_groups sg ON sg.stream_id = s.id
           WHERE s.discipline_id = ? AND sg.group_id = ? LIMIT 1`
        )
        .get(disciplineId, groupId);
      if (existing) continue;
      const group = db.prepare('SELECT code FROM groups WHERE id = ?').get(groupId);
      const id = `stream-${disciplineId}-${groupId}`;
      insStream.run(id, `${shortName} — ${group ? group.code : groupId}`, disciplineId, teacherId);
      insStreamGroup.run(id, groupId);
    }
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
    const unique = uniqueList(departments, 64);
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
    const usedDiscs = db
      .prepare(
        `SELECT d.name FROM disciplines d
         JOIN discipline_teachers dt ON dt.discipline_id = d.id
         WHERE dt.teacher_id = ?`
      )
      .all(id);
    if (usedDiscs.length) {
      const names = usedDiscs.map((d) => `«${d.name}»`).join(', ');
      throw new ApiError(409, `Нельзя удалить преподавателя: он указан в дисциплинах ${names}. Сначала назначьте другого преподавателя.`, 'CONFLICT');
    }
    const usedStreams = db.prepare('SELECT name FROM streams WHERE teacher_id = ?').all(id);
    if (usedStreams.length) {
      const names = usedStreams.map((s) => `«${s.name}»`).join(', ');
      throw new ApiError(409, `Нельзя удалить преподавателя: он ведёт потоки ${names}.`, 'CONFLICT');
    }
    const usedLessons = db.prepare('SELECT COUNT(*) AS cnt FROM lessons WHERE teacher_id = ?').get(id).cnt;
    if (usedLessons) {
      throw new ApiError(409, 'Нельзя удалить преподавателя: по нему уже есть проведённые занятия.', 'CONFLICT');
    }
    db.prepare('DELETE FROM teachers WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* --- Rooms CRUD --- */

  function validateRoomCapacity(value) {
    const capacity = Math.round(Number(value));
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) {
      throw new ApiError(400, 'Количество мест в аудитории должно быть целым числом от 1 до 500.');
    }
    return capacity;
  }

  function createRoom(payload) {
    const name = requireNonEmptyString(payload.name, 'Аудитория', 24);
    const capacity = validateRoomCapacity(payload.capacity);
    const dup = db.prepare('SELECT name FROM rooms WHERE name = ? COLLATE NOCASE').get(name);
    if (dup) throw new ApiError(409, `Аудитория «${name}» уже есть.`, 'CONFLICT');
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM rooms').get().m;
    db.prepare('INSERT INTO rooms (name, capacity, sort_order) VALUES (?, ?, ?)').run(name, capacity, maxOrder + 1);
    return { name, capacity };
  }

  function updateRoom(name, payload) {
    const existing = db.prepare('SELECT name, capacity FROM rooms WHERE name = ? COLLATE NOCASE').get(name);
    if (!existing) throw new ApiError(404, 'Аудитория не найдена.', 'NOT_FOUND');
    const capacity = validateRoomCapacity(payload.capacity);

    const slots = db
      .prepare(
        `SELECT s.name AS streamName,
                (SELECT COUNT(*) FROM stream_groups sg
                 JOIN students st ON st.group_id = sg.group_id
                 WHERE sg.stream_id = s.id) AS studentsCount
         FROM schedule_slots sl
         JOIN streams s ON s.id = sl.stream_id
         WHERE sl.room = ? COLLATE NOCASE`
      )
      .all(existing.name);
    const lessons = db
      .prepare(
        `SELECT s.name AS streamName,
                (SELECT COUNT(*) FROM stream_groups sg
                 JOIN students st ON st.group_id = sg.group_id
                 WHERE sg.stream_id = s.id) AS studentsCount
         FROM lessons l
         JOIN streams s ON s.id = l.stream_id
         WHERE l.room = ? COLLATE NOCASE`
      )
      .all(existing.name);
    const overflow = [...slots, ...lessons].find((item) => item.studentsCount > capacity);
    if (overflow) {
      throw new ApiError(
        409,
        `Нельзя уменьшить вместимость: в потоке «${overflow.streamName}» ${overflow.studentsCount} студентов, а мест будет ${capacity}.`,
        'CONFLICT'
      );
    }

    db.prepare('UPDATE rooms SET capacity = ? WHERE name = ?').run(capacity, existing.name);
    return { name: existing.name, capacity };
  }

  function deleteRoom(name) {
    const existing = db.prepare('SELECT name FROM rooms WHERE name = ? COLLATE NOCASE').get(name);
    if (!existing) throw new ApiError(404, 'Аудитория не найдена.', 'NOT_FOUND');
    const total = db.prepare('SELECT COUNT(*) AS cnt FROM rooms').get().cnt;
    if (total <= 1) throw new ApiError(409, 'Нельзя удалить последнюю аудиторию.', 'CONFLICT');
    const usedSlots = db.prepare('SELECT COUNT(*) AS cnt FROM schedule_slots WHERE room = ? COLLATE NOCASE').get(existing.name).cnt;
    const usedLessons = db.prepare('SELECT COUNT(*) AS cnt FROM lessons WHERE room = ? COLLATE NOCASE').get(existing.name).cnt;
    if (usedSlots || usedLessons) {
      throw new ApiError(
        409,
        `Нельзя удалить аудиторию: она используется в расписании (${usedSlots}) или занятиях (${usedLessons}).`,
        'CONFLICT'
      );
    }
    db.prepare('DELETE FROM rooms WHERE name = ?').run(existing.name);
    return { deleted: true, name: existing.name };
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
    const affectedStreamIds = db
      .prepare(
        `SELECT DISTINCT s.id FROM streams s
         JOIN stream_groups sg ON sg.stream_id = s.id
         WHERE sg.group_id = ?`
      )
      .all(id)
      .map((row) => row.id);
    const oldAutoNames = collectAutoStreamNames(affectedStreamIds);
    withTransaction(db, () => {
      db.prepare('DELETE FROM groups WHERE id = ?').run(id);
      db.prepare('DELETE FROM streams WHERE id NOT IN (SELECT DISTINCT stream_id FROM stream_groups)').run();
      refreshAutoStreamNames(oldAutoNames);
    });
    return { deleted: true, id };
  }

  /* --- Students CRUD --- */

  function assertStudentFitsGroupStreams(groupId) {
    const streams = db
      .prepare(
        `SELECT s.id, s.name, sl.room, r.capacity
         FROM streams s
         JOIN stream_groups sg ON sg.stream_id = s.id
         JOIN schedule_slots sl ON sl.stream_id = s.id
         JOIN rooms r ON r.name = sl.room COLLATE NOCASE
         WHERE sg.group_id = ?`
      )
      .all(groupId);
    for (const row of streams) {
      const students = countStudentsInStream(row.id);
      if (students + 1 > row.capacity) {
        throw new ApiError(
          409,
          `Нельзя добавить студента: в потоке «${row.name}» уже ${students} студентов, а в аудитории ${row.room} всего ${row.capacity} мест.`,
          'CONFLICT'
        );
      }
    }
  }

  function createStudent(groupId, payload) {
    if (!db.prepare('SELECT id FROM groups WHERE id = ?').get(groupId)) {
      throw new ApiError(404, 'Группа не найдена.', 'NOT_FOUND');
    }
    const name = requireNonEmptyString(payload.name, 'ФИО студента', 140);
    const starosta = Boolean(payload.starosta);
    const id = slugifyId('s', name);

    assertStudentFitsGroupStreams(groupId);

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
    const unique = uniqueList(groups, 64);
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
    const teacherIds = validateTeacherIds(payload.teacherIds, payload.teacherId);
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
      ).run(id, name, shortName, teacherIds[0], departmentId, color, control, JSON.stringify(topics));
      const insTeacher = db.prepare('INSERT INTO discipline_teachers (discipline_id, teacher_id) VALUES (?, ?)');
      for (const teacherId of teacherIds) insTeacher.run(id, teacherId);
      const insGroup = db.prepare('INSERT INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)');
      for (const gid of groups) insGroup.run(id, gid);
      ensureDefaultStreamsForDiscipline(id, shortName, teacherIds[0], groups);
    });

    return { id, name, shortName, teacherId: teacherIds[0], teacherIds, departmentId, groups, color, control, topics };
  }

  function updateDiscipline(id, payload) {
    const existing = db.prepare('SELECT * FROM disciplines WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Дисциплина не найдена.', 'NOT_FOUND');

    const name = requireNonEmptyString(payload.name, 'Название дисциплины', 160);
    const shortName = cleanString(payload.shortName, 80) || name;
    const teacherIds = validateTeacherIds(payload.teacherIds, payload.teacherId);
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
    const addedGroups = groups.filter((gid) => !prevGroups.includes(gid));

    const oldAutoNames = collectAutoStreamNames(
      db.prepare('SELECT id FROM streams WHERE discipline_id = ?').all(id).map((row) => row.id)
    );

    const streamsOfDisc = db
      .prepare('SELECT id, teacher_id AS teacherId FROM streams WHERE discipline_id = ?')
      .all(id);
    const usedTeachers = new Set(streamsOfDisc.map((s) => s.teacherId));
    const removedTeachers = getDisciplineTeacherIds(id).filter((tid) => !teacherIds.includes(tid) && usedTeachers.has(tid));
    if (removedTeachers.length) {
      const names = removedTeachers
        .map((tid) => db.prepare('SELECT name FROM teachers WHERE id = ?').get(tid)?.name || tid)
        .join(', ');
      throw new ApiError(
        409,
        `Нельзя убрать преподавателя (${names}): за ним закреплены потоки и занятия этой дисциплины. Сначала измените или удалите потоки.`,
        'CONFLICT'
      );
    }

    withTransaction(db, () => {
      db.prepare(
        'UPDATE disciplines SET name = ?, short_name = ?, teacher_id = ?, department_id = ?, color = ?, control = ?, topics_json = ? WHERE id = ?'
      ).run(name, shortName, teacherIds[0], departmentId, color, control, JSON.stringify(topics), id);
      db.prepare('DELETE FROM discipline_teachers WHERE discipline_id = ?').run(id);
      const insTeacher = db.prepare('INSERT INTO discipline_teachers (discipline_id, teacher_id) VALUES (?, ?)');
      for (const teacherId of teacherIds) insTeacher.run(id, teacherId);

      db.prepare('DELETE FROM discipline_groups WHERE discipline_id = ?').run(id);
      const insGroup = db.prepare('INSERT INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)');
      for (const gid of groups) insGroup.run(id, gid);

      for (const gid of removedGroups) {
        const streams = db
          .prepare(
            `SELECT DISTINCT s.id FROM streams s
             JOIN stream_groups sg ON sg.stream_id = s.id
             WHERE s.discipline_id = ? AND sg.group_id = ?`
          )
          .all(id, gid);
        for (const stream of streams) {
          const students = db.prepare('SELECT id FROM students WHERE group_id = ?').all(gid).map((r) => r.id);
          if (students.length) {
            const delRec = db.prepare(
              `DELETE FROM records WHERE lesson_id IN (SELECT id FROM lessons WHERE stream_id = ?) AND student_id = ?`
            );
            for (const studentId of students) delRec.run(stream.id, studentId);
          }
          db.prepare('DELETE FROM stream_groups WHERE stream_id = ? AND group_id = ?').run(stream.id, gid);
          const left = db.prepare('SELECT COUNT(*) AS cnt FROM stream_groups WHERE stream_id = ?').get(stream.id).cnt;
          if (left === 0) {
            db.prepare('DELETE FROM streams WHERE id = ?').run(stream.id);
          }
        }
      }
      ensureDefaultStreamsForDiscipline(id, shortName, teacherIds[0], addedGroups);
      refreshAutoStreamNames(oldAutoNames);
    });

    return { id, name, shortName, teacherId: teacherIds[0], teacherIds, departmentId, groups, color, control, topics };
  }

  function deleteDiscipline(id) {
    const total = db.prepare('SELECT COUNT(*) AS cnt FROM disciplines').get().cnt;
    if (total <= 1) throw new ApiError(409, 'Нельзя удалить единственную дисциплину.', 'CONFLICT');
    const existing = db.prepare('SELECT id FROM disciplines WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Дисциплина не найдена.', 'NOT_FOUND');
    db.prepare('DELETE FROM disciplines WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* --- Streams CRUD --- */

  function validateStreamGroups(groups) {
    if (!Array.isArray(groups) || groups.length === 0) {
      throw new ApiError(400, 'Выберите хотя бы одну группу для потока.');
    }
    const unique = uniqueList(groups, 64);
    if (!unique.length) throw new ApiError(400, 'Выберите хотя бы одну группу для потока.');
    const check = db.prepare('SELECT id FROM groups WHERE id = ?');
    for (const gid of unique) {
      if (!check.get(gid)) throw new ApiError(400, `Группа не найдена: ${gid}.`);
    }
    return unique;
  }

  function validateStreamTeacher(disciplineId, rawTeacherId) {
    const teacherId = requireNonEmptyString(rawTeacherId, 'Преподаватель', 64);
    if (!db.prepare('SELECT id FROM teachers WHERE id = ?').get(teacherId)) {
      throw new ApiError(400, 'Преподаватель не найден.');
    }
    const allowed = getDisciplineTeacherIds(disciplineId);
    if (!allowed.includes(teacherId)) {
      throw new ApiError(400, 'Выбранный преподаватель не привязан к этой дисциплине. Сначала добавьте его в дисциплину.');
    }
    return teacherId;
  }

  function createStream(payload) {
    const disciplineId = requireNonEmptyString(payload.disciplineId, 'Дисциплина', 64);
    const discipline = db.prepare('SELECT id, name, short_name FROM disciplines WHERE id = ?').get(disciplineId);
    if (!discipline) throw new ApiError(400, 'Выбранная дисциплина не найдена.');
    const teacherId = validateStreamTeacher(disciplineId, payload.teacherId);
    const groups = validateStreamGroups(payload.groups);
    const defaultName = defaultStreamName(discipline, groups);
    const name = cleanString(payload.name, 160) || defaultName;
    const id = makeStreamId(`${disciplineId}-${groups.join('-')}`);

    try {
      withTransaction(db, () => {
        db.prepare('INSERT INTO streams (id, name, discipline_id, teacher_id) VALUES (?, ?, ?, ?)').run(
          id,
          name,
          disciplineId,
          teacherId
        );
        const insGroup = db.prepare('INSERT INTO stream_groups (stream_id, group_id) VALUES (?, ?)');
        for (const gid of groups) {
          insGroup.run(id, gid);
          db.prepare('INSERT OR IGNORE INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)').run(disciplineId, gid);
        }
      });
    } catch (error) {
      throw mapSqliteError(error);
    }
    return { id, name, disciplineId, teacherId, groups };
  }

  function updateStream(id, payload) {
    const existing = getStream(id);
    if (!existing) throw new ApiError(404, 'Поток не найден.', 'NOT_FOUND');

    const disciplineId = payload.disciplineId ? requireNonEmptyString(payload.disciplineId, 'Дисциплина', 64) : existing.disciplineId;
    const discipline = db.prepare('SELECT id, name, short_name FROM disciplines WHERE id = ?').get(disciplineId);
    if (!discipline) throw new ApiError(400, 'Выбранная дисциплина не найдена.');
    const teacherId = payload.teacherId
      ? validateStreamTeacher(disciplineId, payload.teacherId)
      : validateStreamTeacher(disciplineId, existing.teacherId);
    const groups = payload.groups !== undefined ? validateStreamGroups(payload.groups) : existing.groups;

    const oldDiscipline = getDisciplineRow(existing.disciplineId);
    const oldDefaultName = oldDiscipline ? defaultStreamName(oldDiscipline, existing.groups) : '';
    const newDefaultName = defaultStreamName(discipline, groups);
    let name = cleanString(payload.name, 160);
    if (!name) name = newDefaultName;
    else if (name === existing.name && existing.name === oldDefaultName) name = newDefaultName;

    const lessonCount = db.prepare('SELECT COUNT(*) AS cnt FROM lessons WHERE stream_id = ?').get(id).cnt;
    if (lessonCount > 0 && (disciplineId !== existing.disciplineId || teacherId !== existing.teacherId)) {
      throw new ApiError(
        409,
        'Нельзя сменить дисциплину или преподавателя потока, по которому уже есть занятия. Создайте новый поток.',
        'CONFLICT'
      );
    }

    const removedGroups = existing.groups.filter((gid) => !groups.includes(gid));
    const addedGroups = groups.filter((gid) => !existing.groups.includes(gid));

    // Проверяем, что новый состав потока не нарушает вместимость уже стоящих в расписании аудиторий и занятий.
    const usedRooms = db
      .prepare(
        `SELECT name AS room, capacity FROM rooms
         WHERE name IN (
           SELECT room FROM schedule_slots WHERE stream_id = ?
           UNION
           SELECT room FROM lessons WHERE stream_id = ?
         )`
      )
      .all(id, id);
    if (usedRooms.length) {
      const newCount = groups.reduce((sum, gid) => {
        return sum + db.prepare('SELECT COUNT(*) AS cnt FROM students WHERE group_id = ?').get(gid).cnt;
      }, 0);
      for (const slot of usedRooms) {
        if (newCount > slot.capacity) {
          throw new ApiError(
            409,
            `В аудитории ${slot.room} всего ${slot.capacity} мест, а в новом составе потока ${newCount} студентов.`,
            'CONFLICT'
          );
        }
      }
    }

    // Новые группы не должны уже иметь пару или занятие в это же время в другом потоке.
    for (const gid of addedGroups) {
      for (const slot of db
        .prepare('SELECT sl.day, sl.pair, s.name AS streamName, d.name AS disciplineName FROM schedule_slots sl JOIN streams s ON s.id = sl.stream_id JOIN disciplines d ON d.id = s.discipline_id WHERE sl.stream_id = ?')
        .all(id)) {
        const conflict = db
          .prepare(
            `SELECT s.name AS streamName, d.name AS disciplineName
             FROM schedule_slots sl
             JOIN streams s ON s.id = sl.stream_id
             JOIN stream_groups sg ON sg.stream_id = s.id
             JOIN disciplines d ON d.id = s.discipline_id
             WHERE sg.group_id = ? AND sl.day = ? AND sl.pair = ? AND sl.stream_id != ?
             LIMIT 1`
          )
          .get(gid, slot.day, slot.pair, id);
        if (conflict) {
          throw new ApiError(
            409,
            `Группа уже стоит в расписании на ${formatPlace(slot.day, slot.pair)} в потоке «${conflict.streamName}» («${conflict.disciplineName}»).`,
            'CONFLICT'
          );
        }
      }
      const lessonSlots = db
        .prepare('SELECT date, pair FROM lessons WHERE stream_id = ?')
        .all(id);
      for (const lesson of lessonSlots) {
        const conflict = db
          .prepare(
            `SELECT s.name AS streamName, d.name AS disciplineName
             FROM lessons l
             JOIN streams s ON s.id = l.stream_id
             JOIN stream_groups sg ON sg.stream_id = s.id
             JOIN disciplines d ON d.id = s.discipline_id
             WHERE sg.group_id = ? AND l.date = ? AND l.pair = ? AND l.stream_id != ?
             LIMIT 1`
          )
          .get(gid, lesson.date, lesson.pair, id);
        if (conflict) {
          throw new ApiError(
            409,
            `У группы уже есть занятие ${formatPlaceDate(lesson.date, lesson.pair)} в потоке «${conflict.streamName}» («${conflict.disciplineName}»).`,
            'CONFLICT'
          );
        }
      }
    }

    withTransaction(db, () => {
      db.prepare('UPDATE streams SET name = ?, discipline_id = ?, teacher_id = ? WHERE id = ?').run(
        name,
        disciplineId,
        teacherId,
        id
      );
      const delGroup = db.prepare('DELETE FROM stream_groups WHERE stream_id = ? AND group_id = ?');
      for (const gid of removedGroups) {
        const students = db.prepare('SELECT id FROM students WHERE group_id = ?').all(gid).map((r) => r.id);
        if (students.length) {
          const delRec = db.prepare(
            'DELETE FROM records WHERE lesson_id IN (SELECT id FROM lessons WHERE stream_id = ?) AND student_id = ?'
          );
          for (const studentId of students) delRec.run(id, studentId);
        }
        delGroup.run(id, gid);
      }
      const insGroup = db.prepare('INSERT OR IGNORE INTO stream_groups (stream_id, group_id) VALUES (?, ?)');
      for (const gid of addedGroups) {
        insGroup.run(id, gid);
        db.prepare('INSERT OR IGNORE INTO discipline_groups (discipline_id, group_id) VALUES (?, ?)').run(disciplineId, gid);
      }
    });

    return getStream(id);
  }

  function deleteStream(id) {
    const existing = db.prepare('SELECT id FROM streams WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Поток не найден.', 'NOT_FOUND');
    db.prepare('DELETE FROM streams WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* --- Schedule CRUD --- */

  function createScheduleSlot(payload) {
    const streamId = requireNonEmptyString(payload.streamId, 'Поток', 64);
    const stream = getStream(streamId);
    if (!stream) throw new ApiError(404, 'Поток не найден.', 'NOT_FOUND');
    if (!stream.groups.length) throw new ApiError(409, 'В потоке нет учебных групп. Добавьте группы в поток.', 'CONFLICT');

    const day = Number(payload.day);
    if (!VALID_DAYS.has(day)) throw new ApiError(400, 'Выберите день недели (Пн–Сб).');
    const pair = Number(payload.pair);
    if (!db.prepare('SELECT pair FROM bells WHERE pair = ?').get(pair)) {
      throw new ApiError(400, 'Указанной пары нет в расписании звонков.');
    }
    if (!VALID_LESSON_TYPES.has(payload.type)) throw new ApiError(400, 'Выберите тип занятия.');
    const room = requireRoom(payload.room);
    const type = payload.type;

    checkStreamCapacity(stream, room);
    assertNoScheduleConflicts({ stream, day, pair, room, excludeId: null });

    const conflictSameStream = db
      .prepare('SELECT id FROM schedule_slots WHERE stream_id = ? AND day = ? AND pair = ?')
      .get(stream.id, day, pair);
    if (conflictSameStream) {
      throw new ApiError(
        409,
        `У потока «${stream.name}» на ${formatPlace(day, pair)} уже стоит пара. Выберите другое время.`,
        'CONFLICT'
      );
    }

    const id = makeSlotId();
    try {
      db.prepare(
        'INSERT INTO schedule_slots (id, stream_id, day, pair, type, room) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(id, stream.id, day, pair, type, room.name);
    } catch (error) {
      throw mapSqliteError(error);
    }

    return { id, streamId: stream.id, day, pair, type, room: room.name, groupIds: stream.groups, teacherId: stream.teacherId, disciplineId: stream.disciplineId };
  }

  function updateScheduleSlot(id, payload) {
    const existing = db.prepare('SELECT * FROM schedule_slots WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Пара в расписании не найдена.', 'NOT_FOUND');

    const streamId = cleanString(payload.streamId, 64) || existing.stream_id;
    const stream = getStream(streamId);
    if (!stream) throw new ApiError(404, 'Поток не найден.', 'NOT_FOUND');
    if (!stream.groups.length) throw new ApiError(409, 'В потоке нет учебных групп. Добавьте группы в поток.', 'CONFLICT');

    const day = Number(payload.day);
    if (!VALID_DAYS.has(day)) throw new ApiError(400, 'Выберите день недели (Пн–Сб).');
    const pair = Number(payload.pair);
    if (!db.prepare('SELECT pair FROM bells WHERE pair = ?').get(pair)) {
      throw new ApiError(400, 'Указанной пары нет в расписании звонков.');
    }
    if (!VALID_LESSON_TYPES.has(payload.type)) throw new ApiError(400, 'Выберите тип занятия.');
    const room = requireRoom(payload.room);
    const type = payload.type;

    checkStreamCapacity(stream, room);
    assertNoScheduleConflicts({ stream, day, pair, room, excludeId: id });

    try {
      db.prepare(
        'UPDATE schedule_slots SET stream_id = ?, day = ?, pair = ?, type = ?, room = ? WHERE id = ?'
      ).run(stream.id, day, pair, type, room.name, id);
    } catch (error) {
      throw mapSqliteError(error);
    }

    return { id, streamId: stream.id, day, pair, type, room: room.name, groupIds: stream.groups, teacherId: stream.teacherId, disciplineId: stream.disciplineId };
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

  function normalizeLessonTopic(topic) {
    return cleanString(topic, 140) || 'Тема не указана';
  }

  function createLesson(payload) {
    let createdResult = null;
    withTransaction(db, () => {
      const stream = resolveStreamForLesson(payload);
      const date = cleanString(payload.date, 10);
      if (!isValidIsoDate(date)) throw new ApiError(400, 'Укажите корректную дату занятия (ГГГГ-ММ-ДД).');
      const weekday = isoWeekDay(date);
      if (weekday === 7) throw new ApiError(400, 'Воскресенье — выходной день. Выберите дату с понедельника по субботу.');

      const pair = Number(payload.pair);
      const bell = db.prepare('SELECT pair, roman FROM bells WHERE pair = ?').get(pair);
      if (!bell) throw new ApiError(400, 'Выберите корректный номер пары.');
      if (!VALID_LESSON_TYPES.has(payload.type)) throw new ApiError(400, 'Выберите тип занятия.');
      const room = requireRoom(payload.room);
      const topic = normalizeLessonTopic(payload.topic);
      const markAllPresent = Boolean(payload.markAllPresent);

      const allowedTeachers = getDisciplineTeacherIds(stream.disciplineId);
      let teacherId = cleanString(payload.teacherId, 64) || stream.teacherId;
      if (payload.streamId && !payload.teacherId) teacherId = stream.teacherId;
      if (!allowedTeachers.includes(teacherId)) {
        throw new ApiError(400, 'Выбранный преподаватель не ведёт эту дисциплину.');
      }

      checkStreamCapacity(stream, room);
      assertNoLessonConflicts({
        stream,
        teacherId,
        date,
        pair,
        room,
        excludeId: null,
        ignoreStreamForSchedule: stream.id,
      });

      const id = makeLessonId();
      db.prepare(
        'INSERT INTO lessons (id, stream_id, teacher_id, date, pair, type, room, topic) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(id, stream.id, teacherId, date, pair, payload.type, room.name, topic);

      const initialRecords = {};
      if (markAllPresent) {
        const students = db
          .prepare(
            `SELECT st.id
             FROM stream_groups sg
             JOIN students st ON st.group_id = sg.group_id
             WHERE sg.stream_id = ?`
          )
          .all(stream.id);
        const now = new Date().toISOString();
        const ins = db.prepare(
          'INSERT INTO records (lesson_id, student_id, grade, mark_1, mark_2, note, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?)'
        );
        for (const s of students) {
          ins.run(id, s.id, 'present', 'present', '', now);
          initialRecords[s.id] = { grade: null, marks: ['present', 'present'], note: '' };
        }
      }

      createdResult = {
        lesson: {
          id,
          streamId: stream.id,
          groupIds: stream.groups.slice(),
          groupId: stream.groups[0] || null,
          disciplineId: stream.disciplineId,
          teacherId,
          date,
          pair,
          type: payload.type,
          room: room.name,
          topic,
        },
        records: initialRecords,
      };
    });
    return createdResult;
  }

  function updateLesson(id, payload) {
    const existing = db
      .prepare(
        `SELECT l.*, s.discipline_id AS disciplineId, s.teacher_id AS streamTeacherId
         FROM lessons l JOIN streams s ON s.id = l.stream_id WHERE l.id = ?`
      )
      .get(id);
    if (!existing) throw new ApiError(404, 'Занятие не найдено.', 'NOT_FOUND');
    const stream = getStream(existing.stream_id);
    if (!stream) throw new ApiError(404, 'Поток занятия не найден.', 'NOT_FOUND');

    const date = cleanString(payload.date, 10);
    if (!isValidIsoDate(date)) throw new ApiError(400, 'Укажите корректную дату занятия (ГГГГ-ММ-ДД).');
    if (isoWeekDay(date) === 7) throw new ApiError(400, 'Воскресенье — выходной день. Выберите дату с понедельника по субботу.');
    const pair = Number(payload.pair);
    const bell = db.prepare('SELECT pair, roman FROM bells WHERE pair = ?').get(pair);
    if (!bell) throw new ApiError(400, 'Выберите корректный номер пары.');
    if (!VALID_LESSON_TYPES.has(payload.type)) throw new ApiError(400, 'Выберите тип занятия.');
    const room = requireRoom(payload.room);
    const topic = normalizeLessonTopic(payload.topic);
    const allowedTeachers = getDisciplineTeacherIds(existing.disciplineId);
    const teacherId = cleanString(payload.teacherId, 64) || existing.teacher_id;
    if (!allowedTeachers.includes(teacherId)) {
      throw new ApiError(400, 'Выбранный преподаватель не ведёт эту дисциплину.');
    }

    checkStreamCapacity(stream, room);
    assertNoLessonConflicts({
      stream,
      teacherId,
      date,
      pair,
      room,
      excludeId: id,
      ignoreStreamForSchedule: stream.id,
    });

    db.prepare('UPDATE lessons SET teacher_id = ?, date = ?, pair = ?, type = ?, room = ?, topic = ? WHERE id = ?').run(
      teacherId,
      date,
      pair,
      payload.type,
      room.name,
      topic,
      id
    );

    return {
      id,
      streamId: existing.stream_id,
      groupIds: stream.groups.slice(),
      groupId: stream.groups[0] || null,
      disciplineId: existing.disciplineId,
      teacherId,
      date,
      pair,
      type: payload.type,
      room: room.name,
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
    const lesson = db
      .prepare(
        `SELECT l.id, l.stream_id AS streamId
         FROM lessons l WHERE l.id = ?`
      )
      .get(lessonId);
    if (!lesson) throw new ApiError(404, 'Занятие не найдено.', 'NOT_FOUND');

    const student = db.prepare('SELECT id, group_id FROM students WHERE id = ?').get(studentId);
    if (!student) throw new ApiError(404, 'Студент не найден.', 'NOT_FOUND');
    const inStream = db
      .prepare('SELECT 1 AS ok FROM stream_groups WHERE stream_id = ? AND group_id = ?')
      .get(lesson.streamId, student.group_id);
    if (!inStream) {
      throw new ApiError(400, 'Студент не входит ни в одну группу потока этого занятия.');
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
    const requiredArrays = ['DEPARTMENTS', 'TEACHERS', 'GROUPS', 'DISCIPLINES', 'BELLS'];
    for (const key of requiredArrays) {
      if (!Array.isArray(payload.data[key]) || payload.data[key].length === 0) {
        throw new ApiError(400, `Резервная копия повреждена: отсутствует или пуст список ${key}.`);
      }
    }
    if (!Array.isArray(payload.state.lessons) || typeof payload.state.records !== 'object' || !payload.state.records) {
      throw new ApiError(400, 'Резервная копия повреждена: неверный формат state.');
    }
    validateBellSchedule(payload.data.BELLS);
    const data = normalizeSnapshotData(payload.data);

    withTransaction(db, () => {
      clearAllData(db);
      const normalized = insertDataSnapshot(db, data);
      insertJournalState(db, payload.state, normalized);
    });

    return getBootstrapSnapshot();
  }

  repairStaleStreamNames();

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
    createRoom,
    updateRoom,
    deleteRoom,
    createGroup,
    updateGroup,
    deleteGroup,
    createStudent,
    updateStudent,
    deleteStudent,
    createDiscipline,
    updateDiscipline,
    deleteDiscipline,
    createStream,
    updateStream,
    deleteStream,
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
