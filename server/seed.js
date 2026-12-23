import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT_DIR } from './config.js';

const FALLBACK_ROOMS = [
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
  return normalizeSnapshotData(structuredClone(sandbox.window.JOURNAL_DATA));
}

/*
 * Приводит снимок справочников к актуальному формату:
 *  • у дисциплин всегда есть teacherIds (несколько преподавателей);
 *  • есть список аудиторий с вместимостью;
 *  • есть потоки (streams) и у пар расписания проставлен streamId.
 * Нужно и для сида, и для восстановления старых резервных копий.
 */
export function normalizeSnapshotData(input) {
  const data = structuredClone(input || {});

  data.DEPARTMENTS = Array.isArray(data.DEPARTMENTS) ? data.DEPARTMENTS : [];
  data.TEACHERS = Array.isArray(data.TEACHERS) ? data.TEACHERS : [];
  data.GROUPS = Array.isArray(data.GROUPS) ? data.GROUPS : [];
  data.GROUPS.forEach((group) => {
    group.students = Array.isArray(group.students) ? group.students : [];
  });
  data.DISCIPLINES = Array.isArray(data.DISCIPLINES) ? data.DISCIPLINES : [];
  data.BELLS = Array.isArray(data.BELLS) ? data.BELLS : [];
  data.SCHEDULE = data.SCHEDULE && typeof data.SCHEDULE === 'object' ? data.SCHEDULE : {};

  if (!Array.isArray(data.ROOMS) || !data.ROOMS.length) {
    data.ROOMS = FALLBACK_ROOMS.map((room) => ({ ...room }));
  } else {
    data.ROOMS = data.ROOMS
      .map((room) => ({
        name: String(room.name || '').trim(),
        capacity: Math.round(Number(room.capacity))
      }))
      .filter((room) => room.name && Number.isFinite(room.capacity) && room.capacity > 0);
  }
  for (const room of FALLBACK_ROOMS) {
    if (!data.ROOMS.some((item) => item.name === room.name)) data.ROOMS.push({ ...room });
  }

  const teacherIdsSet = new Set(data.TEACHERS.map((t) => t.id));
  const groupIdsSet = new Set(data.GROUPS.map((g) => g.id));
  data.DISCIPLINES.forEach((discipline) => {
    let teacherIds = Array.isArray(discipline.teacherIds) ? discipline.teacherIds.slice() : [];
    if (!teacherIds.length && discipline.teacherId) teacherIds = [discipline.teacherId];
    teacherIds = teacherIds.filter((id) => teacherIdsSet.has(id));
    if (!teacherIds.length && discipline.teacherId) teacherIds = [discipline.teacherId];
    discipline.teacherIds = [...new Set(teacherIds)];
    if (!discipline.teacherId || discipline.teacherIds.indexOf(discipline.teacherId) === -1) {
      discipline.teacherId = discipline.teacherIds[0] || '';
    }
    discipline.groups = [...new Set((discipline.groups || []).filter((id) => groupIdsSet.has(id)))];
  });

  if (!Array.isArray(data.STREAMS)) data.STREAMS = [];
  if (!data.STREAMS.length) {
    data.STREAMS = [];
    const disciplineById = new Map(data.DISCIPLINES.map((d) => [d.id, d]));
    const groupById = new Map(data.GROUPS.map((g) => [g.id, g]));
    for (const discipline of data.DISCIPLINES) {
      for (const groupId of discipline.groups || []) {
        const group = groupById.get(groupId);
        data.STREAMS.push({
          id: `stream-${discipline.id}-${groupId}`,
          name: `${discipline.shortName || discipline.name} — ${group ? group.code : groupId}`,
          disciplineId: discipline.id,
          teacherId: discipline.teacherId,
          groups: [groupId]
        });
      }
    }
  } else {
    const validGroupIds = groupIdsSet;
    const validTeacherIds = teacherIdsSet;
    const disciplineById = new Map(data.DISCIPLINES.map((d) => [d.id, d]));
    data.STREAMS = data.STREAMS
      .map((stream) => {
        const discipline = disciplineById.get(stream.disciplineId);
        if (!discipline) return null;
        const groups = [...new Set((stream.groups || []).filter((id) => validGroupIds.has(id)))];
        if (!groups.length) return null;
        let teacherId = stream.teacherId;
        if (!validTeacherIds.has(teacherId) || discipline.teacherIds.indexOf(teacherId) === -1) {
          teacherId = discipline.teacherIds[0] || discipline.teacherId;
        }
        return {
          id: stream.id || `stream-${stream.disciplineId}-${groups.join('-')}`,
          name: stream.name || `${discipline.shortName || discipline.name} — ${groups.join(', ')}`,
          disciplineId: stream.disciplineId,
          teacherId,
          groups
        };
      })
      .filter(Boolean);
    // Добавим недостающие потоки для дисциплин/групп, если старая резервная копия их не содержала.
    for (const discipline of data.DISCIPLINES) {
      for (const groupId of discipline.groups || []) {
        const exists = data.STREAMS.some((stream) =>
          stream.disciplineId === discipline.id && stream.groups.indexOf(groupId) !== -1
        );
        if (!exists) {
          const group = data.GROUPS.find((g) => g.id === groupId);
          data.STREAMS.push({
            id: `stream-${discipline.id}-${groupId}`,
            name: `${discipline.shortName || discipline.name} — ${group ? group.code : groupId}`,
            disciplineId: discipline.id,
            teacherId: discipline.teacherId,
            groups: [groupId]
          });
        }
      }
    }
  }

  const streamById = new Map(data.STREAMS.map((stream) => [stream.id, stream]));
  const disciplineById = new Map(data.DISCIPLINES.map((d) => [d.id, d]));
  Object.keys(data.SCHEDULE).forEach((groupId) => {
    const slots = Array.isArray(data.SCHEDULE[groupId]) ? data.SCHEDULE[groupId] : [];
    data.SCHEDULE[groupId] = slots.map((slot) => {
      if (slot.streamId && streamById.has(slot.streamId)) return slot;
      const discipline = disciplineById.get(slot.disciplineId);
      const stream = data.STREAMS.find((item) =>
        item.disciplineId === slot.disciplineId &&
        item.groups.indexOf(groupId) !== -1 &&
        (!slot.teacherId || item.teacherId === slot.teacherId) &&
        (!discipline || discipline.teacherIds.indexOf(item.teacherId) !== -1)
      );
      return { ...slot, ...(stream ? { streamId: stream.id, teacherId: stream.teacherId } : {}) };
    });
  });

  return data;
}

function findStreamForSlot(data, slot, groupId) {
  if (slot.streamId) {
    const byId = data.STREAMS.find((stream) => stream.id === slot.streamId);
    if (byId) return byId;
  }
  return data.STREAMS.find((stream) =>
    stream.disciplineId === slot.disciplineId &&
    stream.groups.indexOf(groupId) !== -1 &&
    (!slot.teacherId || stream.teacherId === slot.teacherId)
  ) || null;
}

export function createSeedJournalState(dataInput, now = new Date()) {
  const data = normalizeSnapshotData(dataInput);
  const today = startOfDay(now);
  const disciplineById = new Map(data.DISCIPLINES.map((d) => [d.id, d]));
  const groupById = new Map(data.GROUPS.map((g) => [g.id, g]));
  const lessons = [];
  const records = {};

  const slotsByStream = new Map();
  const seenSlots = new Set();
  for (const groupId of Object.keys(data.SCHEDULE)) {
    for (const slot of data.SCHEDULE[groupId]) {
      const stream = findStreamForSlot(data, slot, groupId);
      if (!stream) continue;
      const key = `${stream.id}|${slot.day}|${slot.pair}|${slot.room || ''}`;
      if (seenSlots.has(key)) continue;
      seenSlots.add(key);
      if (!slotsByStream.has(stream.id)) slotsByStream.set(stream.id, []);
      slotsByStream.get(stream.id).push({ ...slot, streamId: stream.id, teacherId: stream.teacherId });
    }
  }

  for (const stream of data.STREAMS) {
    const discipline = disciplineById.get(stream.disciplineId);
    if (!discipline) continue;
    const groups = (stream.groups || []).map((id) => groupById.get(id)).filter(Boolean);
    if (!groups.length) continue;
    const streamSlots = slotsByStream.get(stream.id) || [];
    if (!streamSlots.length) continue;

    const slotsByDiscipline = new Map();
    for (const slot of streamSlots) {
      if (!slotsByDiscipline.has(slot.disciplineId)) slotsByDiscipline.set(slot.disciplineId, []);
      slotsByDiscipline.get(slot.disciplineId).push(slot);
    }

    for (const [disciplineId, disciplineSlots] of slotsByDiscipline.entries()) {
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
          id: `${stream.id}-${event.date}-${event.slot.pair}`,
          streamId: stream.id,
          disciplineId,
          teacherId: stream.teacherId,
          groupIds: groups.map((g) => g.id),
          date: event.date,
          pair: event.slot.pair,
          type: event.slot.type,
          room: event.slot.room || '',
          topic: discipline.topics && discipline.topics.length
            ? discipline.topics[lessonIndex % discipline.topics.length]
            : 'Тема не указана'
        };
        lessons.push(lesson);

        const lessonRecords = {};
        groups.forEach((group) => {
          group.students.forEach((student, studentIndex) => {
            const marks = [
              seedAttendance(student, studentIndex, lesson, lessonIndex, 0),
              seedAttendance(student, studentIndex, lesson, lessonIndex, 1),
            ];
            const grade = seedGrade(student, studentIndex, lesson, marks);
            const note = seedNote(student, lesson, marks);
            lessonRecords[student.id] = { grade, marks, note };
          });
        });
        records[lesson.id] = lessonRecords;
      });
    }
  }

  lessons.sort((a, b) =>
    a.date.localeCompare(b.date) ||
    a.pair - b.pair ||
    a.streamId.localeCompare(b.streamId) ||
    a.disciplineId.localeCompare(b.disciplineId)
  );

  return { version: 1, lessons, records };
}
