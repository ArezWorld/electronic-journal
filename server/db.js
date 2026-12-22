import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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

  CREATE TABLE IF NOT EXISTS discipline_groups (
    discipline_id TEXT NOT NULL REFERENCES disciplines(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    PRIMARY KEY (discipline_id, group_id)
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
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    day INTEGER NOT NULL CHECK(day >= 1 AND day <= 6),
    pair INTEGER NOT NULL REFERENCES bells(pair) ON DELETE RESTRICT,
    discipline_id TEXT NOT NULL REFERENCES disciplines(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK(type IN ('lecture', 'practice', 'lab')),
    room TEXT NOT NULL DEFAULT '',
    UNIQUE (group_id, day, pair)
  );

  CREATE TABLE IF NOT EXISTS lessons (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    discipline_id TEXT NOT NULL REFERENCES disciplines(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    pair INTEGER NOT NULL REFERENCES bells(pair) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK(type IN ('lecture', 'practice', 'lab')),
    room TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT 'Тема не указана',
    UNIQUE (group_id, date, pair)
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

  CREATE INDEX IF NOT EXISTS idx_students_group ON students(group_id);
  CREATE INDEX IF NOT EXISTS idx_schedule_group ON schedule_slots(group_id);
  CREATE INDEX IF NOT EXISTS idx_lessons_group_disc ON lessons(group_id, discipline_id);
  CREATE INDEX IF NOT EXISTS idx_lessons_date ON lessons(date);
  CREATE INDEX IF NOT EXISTS idx_records_student ON records(student_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`;

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(SCHEMA_SQL);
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
