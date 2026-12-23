import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_ROOMS = [
  { name: '101', capacity: 60 },
  { name: '112', capacity: 30 },
  { name: '128', capacity: 16 },
  { name: '135', capacity: 28 },
  { name: '201', capacity: 30 },
  { name: '209', capacity: 16 },
  { name: '214', capacity: 36 },
  { name: '305', capacity: 16 },
  { name: '309', capacity: 40 },
  { name: '402', capacity: 14 },
  { name: '404', capacity: 25 },
  { name: '406', capacity: 25 }
];

const SCHEMA_SQL = `
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS departments (
    id TEXT PRIMARY KEY,
    short TEXT NOT NULL,
    name TEXT NOT NULL,
    head TEXT NOT NULL DEFAULT '',
    room TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS teachers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    position TEXT NOT NULL DEFAULT 'преподаватель',
    degree TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    practice INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS teacher_departments (
    teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
    department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
    PRIMARY KEY (teacher_id, department_id)
  );

  CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE COLLATE NOCASE,
    program_code TEXT NOT NULL DEFAULT '',
    program_name TEXT NOT NULL DEFAULT 'Направление не указано',
    course INTEGER NOT NULL CHECK(course >= 1 AND course <= 6),
    department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
    color TEXT NOT NULL DEFAULT 'blue'
  );

  CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    starosta INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS rooms (
    name TEXT PRIMARY KEY,
    capacity INTEGER NOT NULL CHECK(capacity >= 1 AND capacity <= 500),
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS disciplines (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    short_name TEXT NOT NULL,
    teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
    department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
    color TEXT NOT NULL DEFAULT 'blue',
    control TEXT NOT NULL DEFAULT 'Экзамен',
    topics_json TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS discipline_teachers (
    discipline_id TEXT NOT NULL REFERENCES disciplines(id) ON DELETE CASCADE,
    teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
    PRIMARY KEY (discipline_id, teacher_id)
  );

  CREATE TABLE IF NOT EXISTS discipline_groups (
    discipline_id TEXT NOT NULL REFERENCES disciplines(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    PRIMARY KEY (discipline_id, group_id)
  );

  CREATE TABLE IF NOT EXISTS streams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    discipline_id TEXT NOT NULL REFERENCES disciplines(id) ON DELETE CASCADE,
    teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT
  );

  CREATE TABLE IF NOT EXISTS stream_groups (
    stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    PRIMARY KEY (stream_id, group_id)
  );

  CREATE TABLE IF NOT EXISTS bells (
    pair INTEGER PRIMARY KEY CHECK(pair >= 1 AND pair <= 12),
    roman TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    break_minutes INTEGER NOT NULL DEFAULT 0 CHECK(break_minutes >= 0 AND break_minutes <= 180)
  );

  CREATE TABLE IF NOT EXISTS schedule_slots (
    id TEXT PRIMARY KEY,
    stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE CASCADE,
    day INTEGER NOT NULL CHECK(day >= 1 AND day <= 6),
    pair INTEGER NOT NULL REFERENCES bells(pair) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK(type IN ('lecture', 'practice', 'lab')),
    room TEXT NOT NULL DEFAULT '',
    UNIQUE (stream_id, day, pair)
  );

  CREATE TABLE IF NOT EXISTS lessons (
    id TEXT PRIMARY KEY,
    stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE CASCADE,
    teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
    date TEXT NOT NULL,
    pair INTEGER NOT NULL REFERENCES bells(pair) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK(type IN ('lecture', 'practice', 'lab')),
    room TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT 'Тема не указана',
    UNIQUE (stream_id, date, pair)
  );

  CREATE TABLE IF NOT EXISTS records (
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    grade INTEGER CHECK(grade IS NULL OR grade IN (2, 3, 4, 5)),
    mark_1 TEXT CHECK(mark_1 IS NULL OR mark_1 IN ('present', 'absent', 'excused', 'late')),
    mark_2 TEXT CHECK(mark_2 IS NULL OR mark_2 IN ('present', 'absent', 'excused', 'late')),
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (lesson_id, student_id)
  );
`;

const INDEXES_SQL = `
  CREATE INDEX IF NOT EXISTS idx_students_group ON students(group_id);
  CREATE INDEX IF NOT EXISTS idx_schedule_stream ON schedule_slots(stream_id);
  CREATE INDEX IF NOT EXISTS idx_stream_groups_group ON stream_groups(group_id);
  CREATE INDEX IF NOT EXISTS idx_lessons_stream ON lessons(stream_id, date);
  CREATE INDEX IF NOT EXISTS idx_lessons_date ON lessons(date);
  CREATE INDEX IF NOT EXISTS idx_lessons_teacher ON lessons(teacher_id, date, pair);
  CREATE INDEX IF NOT EXISTS idx_records_student ON records(student_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`;

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function columnNames(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
}

function seedDefaultRooms(db) {
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM rooms').get().m;
  const ins = db.prepare('INSERT OR IGNORE INTO rooms (name, capacity, sort_order) VALUES (?, ?, ?)');
  DEFAULT_ROOMS.forEach((room, index) => {
    ins.run(room.name, room.capacity, maxOrder + 1 + index);
  });
}

function migrateLegacySchemaIfNeeded(db) {
  if (!tableExists(db, 'schedule_slots')) return;
  if (columnNames(db, 'schedule_slots').includes('stream_id')) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    seedDefaultRooms(db);

    const discRows = db
      .prepare('SELECT id, short_name, teacher_id FROM disciplines')
      .all();
    const discById = new Map(discRows.map((d) => [d.id, d]));
    const groupRows = db.prepare('SELECT id, code FROM groups').all();
    const groupById = new Map(groupRows.map((g) => [g.id, g]));
    const insDiscTeacher = db.prepare(
      'INSERT OR IGNORE INTO discipline_teachers (discipline_id, teacher_id) VALUES (?, ?)'
    );
    for (const d of discRows) {
      if (d.teacher_id) insDiscTeacher.run(d.id, d.teacher_id);
    }

    const insRoom = db.prepare(
      'INSERT OR IGNORE INTO rooms (name, capacity, sort_order) VALUES (?, 30, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM rooms))'
    );
    const collectRooms = new Set();
    for (const table of ['schedule_slots', 'lessons']) {
      if (!tableExists(db, table)) continue;
      for (const row of db.prepare(`SELECT DISTINCT room FROM ${table} WHERE room IS NOT NULL AND room <> ''`).all()) {
        collectRooms.add(row.room);
      }
    }
    for (const room of collectRooms) insRoom.run(room);

    const insStream = db.prepare(
      'INSERT OR IGNORE INTO streams (id, name, discipline_id, teacher_id) VALUES (?, ?, ?, ?)'
    );
    const insStreamGroup = db.prepare(
      'INSERT OR IGNORE INTO stream_groups (stream_id, group_id) VALUES (?, ?)'
    );
    const streamByKey = new Map();

    function ensureLegacyStream(groupId, disciplineId) {
      const key = `${disciplineId}|${groupId}`;
      if (streamByKey.has(key)) return streamByKey.get(key);
      const discipline = discById.get(disciplineId);
      if (!discipline || !discipline.teacher_id) {
        throw new Error(`Не удалось перенести поток для дисциплины ${disciplineId} и группы ${groupId}`);
      }
      const group = groupById.get(groupId);
      const id = `stream-${disciplineId}-${groupId}`;
      const name = `${discipline.short_name} — ${group ? group.code : groupId}`;
      insStream.run(id, name, disciplineId, discipline.teacher_id);
      insStreamGroup.run(id, groupId);
      streamByKey.set(key, { id, teacherId: discipline.teacher_id });
      return streamByKey.get(key);
    }

    const oldSlots = tableExists(db, 'schedule_slots')
      ? db.prepare('SELECT id, group_id, day, pair, discipline_id, type, room FROM schedule_slots').all()
      : [];
    const migratedSlots = oldSlots
      .filter((s) => {
        if (!groupById.has(s.group_id) || !discById.has(s.discipline_id)) return false;
        return Boolean(discById.get(s.discipline_id).teacher_id);
      })
      .map((s) => {
        const stream = ensureLegacyStream(s.group_id, s.discipline_id);
        return {
          id: s.id,
          streamId: stream.id,
          day: s.day,
          pair: s.pair,
          type: s.type,
          room: s.room || ''
        };
      });

    const oldLessons = tableExists(db, 'lessons')
      ? db.prepare('SELECT id, group_id, discipline_id, date, pair, type, room, topic FROM lessons').all()
      : [];
    const migratedLessons = oldLessons
      .filter((l) => {
        if (!groupById.has(l.group_id) || !discById.has(l.discipline_id)) return false;
        return Boolean(discById.get(l.discipline_id).teacher_id);
      })
      .map((l) => {
        const stream = ensureLegacyStream(l.group_id, l.discipline_id);
        return {
          id: l.id,
          streamId: stream.id,
          teacherId: stream.teacherId,
          date: l.date,
          pair: l.pair,
          type: l.type,
          room: l.room || '',
          topic: l.topic || 'Тема не указана'
        };
      });

    db.exec('DROP TABLE IF EXISTS schedule_slots;');
    db.exec('DROP TABLE IF EXISTS lessons;');
    db.exec(`
      CREATE TABLE schedule_slots (
        id TEXT PRIMARY KEY,
        stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE CASCADE,
        day INTEGER NOT NULL CHECK(day >= 1 AND day <= 6),
        pair INTEGER NOT NULL REFERENCES bells(pair) ON DELETE RESTRICT,
        type TEXT NOT NULL CHECK(type IN ('lecture', 'practice', 'lab')),
        room TEXT NOT NULL DEFAULT '',
        UNIQUE (stream_id, day, pair)
      );

      CREATE TABLE lessons (
        id TEXT PRIMARY KEY,
        stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE CASCADE,
        teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
        date TEXT NOT NULL,
        pair INTEGER NOT NULL REFERENCES bells(pair) ON DELETE RESTRICT,
        type TEXT NOT NULL CHECK(type IN ('lecture', 'practice', 'lab')),
        room TEXT NOT NULL DEFAULT '',
        topic TEXT NOT NULL DEFAULT 'Тема не указана',
        UNIQUE (stream_id, date, pair)
      );
    `);

    const insSlot = db.prepare(
      'INSERT OR IGNORE INTO schedule_slots (id, stream_id, day, pair, type, room) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const slot of migratedSlots) {
      insSlot.run(slot.id, slot.streamId, slot.day, slot.pair, slot.type, slot.room);
    }
    const insLesson = db.prepare(
      'INSERT OR IGNORE INTO lessons (id, stream_id, teacher_id, date, pair, type, room, topic) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const lesson of migratedLessons) {
      insLesson.run(
        lesson.id,
        lesson.streamId,
        lesson.teacherId,
        lesson.date,
        lesson.pair,
        lesson.type,
        lesson.room,
        lesson.topic
      );
    }
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_schedule_stream ON schedule_slots(stream_id);' +
      'CREATE INDEX IF NOT EXISTS idx_lessons_stream ON lessons(stream_id, date);' +
      'CREATE INDEX IF NOT EXISTS idx_lessons_teacher ON lessons(teacher_id, date, pair);'
    );

    db.exec('COMMIT;');
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // transaction already aborted
    }
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA_SQL);
  migrateLegacySchemaIfNeeded(db);
  seedDefaultRooms(db);
  db.exec(INDEXES_SQL);
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // transaction already aborted
    }
    throw error;
  }
}
