import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT_DIR } from './config.js';

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function toISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(date, amount) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  result.setDate(result.getDate() + amount);
  return result;
}

function dayNumber(date) {
  const day = date.getDay();
  return day === 0 ? 7 : day;
}

const ABILITY = [0.95, 0.9, 0.86, 0.82, 0.93, 0.7, 0.88, 0.8, 0.95, 0.48, 0.85, 0.91];
const ATTEND = [0.985, 0.97, 0.96, 0.95, 0.975, 0.69, 0.96, 0.96, 0.97, 0.59, 0.95, 0.97];

function hash01(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 100000) / 100000;
}

function seedAttendance(student, studentIndex, lesson, lessonIndex, half) {
  const step = lessonIndex * 2 + half;

  if (studentIndex === 9) {
    const pattern = ['absent', 'present', 'absent', 'absent', 'excused', 'present', 'absent', 'absent', 'present', 'excused', 'absent', 'present'];
    let mark = pattern[step % pattern.length];
    if (mark === 'absent' && hash01(`${student.id}|${lesson.id}|${half}|risk-convert`) < 0.65) mark = 'excused';
    return mark;
  }
  if (studentIndex === 5) {
    const pattern = ['present', 'present', 'absent', 'present', 'excused', 'present', 'late', 'present', 'excused', 'present', 'excused', 'present'];
    let mark = pattern[step % pattern.length];
    if (mark === 'absent' && hash01(`${student.id}|${lesson.id}|${half}|risk-convert`) < 0.65) mark = 'excused';
    return mark;
  }

  const probability = ATTEND[studentIndex % ATTEND.length];
  const miss = 1 - probability;
  const roll = hash01(`${student.id}|${lesson.id}|${half}|attendance`);
  if (roll < miss * 0.55) return 'excused';
  if (roll < miss) return 'late';
  return 'present';
}

function seedGrade(student, studentIndex, lesson, marks) {
  if (lesson.type === 'lecture') return null;
  const absentCount = marks.filter((m) => m === 'absent').length;
  const attended = marks.some((m) => m === 'present' || m === 'late');
  const allExcused = marks.every((m) => m === 'excused');
  if (allExcused) return null;

  const roll = hash01(`${student.id}|${lesson.id}|grade`);
  const hasGradeRoll = hash01(`${student.id}|${lesson.id}|has-grade`);
  const hasGradeChance = lesson.type === 'lab' ? 0.9 : 0.82;

  if (!attended) {
    if (roll >= 0.2) return null;
  } else if (hasGradeRoll >= hasGradeChance) {
    return null;
  }

  const ability = ABILITY[studentIndex % ABILITY.length];
  let penalty = 0;
  if (absentCount === 2) penalty = -0.16;
  else if (absentCount === 1) penalty = -0.08;
  else if (marks.includes('late')) penalty = -0.04;

  const adjusted = ability + (roll - 0.5) * 0.28 + penalty;
  if (adjusted >= 0.84) return 5;
  if (adjusted >= 0.7) return 4;
  if (adjusted >= 0.54) return 3;
  return 2;
}

function seedNote(student, lesson, marks) {
  const roll = hash01(`${student.id}|${lesson.id}|note`);
  if (marks.includes('excused') && roll < 0.55) return 'По справке';
  if (marks.includes('late') && roll < 0.3) return 'Опоздание на 10 минут';
  return '';
}

export function loadBaseSeedData(rootDir = ROOT_DIR) {
  const dataFile = path.join(rootDir, 'js', 'data.js');
  const code = fs.readFileSync(dataFile, 'utf8');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'js/data.js', timeout: 2000 });
  if (!sandbox.window.JOURNAL_DATA) {
    throw new Error('Не удалось загрузить справочные данные из js/data.js');
  }
  return structuredClone(sandbox.window.JOURNAL_DATA);
}

export function createSeedJournalState(data, now = new Date()) {
  const today = startOfDay(now);
  const disciplineById = new Map(data.DISCIPLINES.map((d) => [d.id, d]));
  const lessons = [];
  const records = {};

  for (const group of data.GROUPS) {
    const slots = data.SCHEDULE[group.id] || [];
    const slotsByDiscipline = new Map();

    for (const slot of slots) {
      if (!slotsByDiscipline.has(slot.disciplineId)) slotsByDiscipline.set(slot.disciplineId, []);
      slotsByDiscipline.get(slot.disciplineId).push(slot);
    }

    for (const [disciplineId, disciplineSlots] of slotsByDiscipline.entries()) {
      const discipline = disciplineById.get(disciplineId);
      if (!discipline) continue;

      const events = [];
      for (let back = 0; back < 84; back++) {
        const date = addDays(today, -back);
        const dn = dayNumber(date);
        if (dn > 6) continue;
        disciplineSlots.forEach((slot, slotIndex) => {
          if (slot.day === dn) {
            events.push({ date: toISO(date), slot, slotIndex });
          }
        });
      }
      events.sort((a, b) => a.date.localeCompare(b.date) || a.slot.pair - b.slot.pair);

      const perSlot = Math.max(1, Math.floor(6 / disciplineSlots.length));
      const used = disciplineSlots.map(() => 0);
      const picked = [];
      for (let i = events.length - 1; i >= 0 && picked.length < 6; i--) {
        const event = events[i];
        if (used[event.slotIndex] < perSlot) {
          used[event.slotIndex]++;
          picked.push(event);
        }
      }
      picked.sort((a, b) => a.date.localeCompare(b.date) || a.slot.pair - b.slot.pair);

      picked.forEach((event, lessonIndex) => {
        const lesson = {
          id: `${group.id}-${disciplineId}-${event.date}-${event.slot.pair}`,
          groupId: group.id,
          disciplineId,
          date: event.date,
          pair: event.slot.pair,
          type: event.slot.type,
          room: event.slot.room || '',
          topic: discipline.topics && discipline.topics.length
            ? discipline.topics[lessonIndex % discipline.topics.length]
            : 'Тема не указана',
        };
        lessons.push(lesson);

        const lessonRecords = {};
        group.students.forEach((student, studentIndex) => {
          const marks = [
            seedAttendance(student, studentIndex, lesson, lessonIndex, 0),
            seedAttendance(student, studentIndex, lesson, lessonIndex, 1),
          ];
          const grade = seedGrade(student, studentIndex, lesson, marks);
          const note = seedNote(student, lesson, marks);
          lessonRecords[student.id] = { grade, marks, note };
        });
        records[lesson.id] = lessonRecords;
      });
    }
  }

  lessons.sort((a, b) =>
    a.date.localeCompare(b.date) ||
    a.pair - b.pair ||
    a.groupId.localeCompare(b.groupId) ||
    a.disciplineId.localeCompare(b.disciplineId)
  );

  return { version: 1, lessons, records };
}
