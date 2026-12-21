/*
 * journal.js — «мозг» электронного журнала.
 *
 * Здесь нет работы с HTML и DOM. Только:
 *   • создание демонстрационных занятий и отметок;
 *   • сохранение и загрузка из localStorage;
 *   • расчёт среднего балла, посещаемости и зоны риска;
 *   • небольшие помощники для дат и чисел.
 *
 * Наружу отдаётся объект window.JOURNAL.
 */
(function () {
  'use strict';

  const DATA = window.JOURNAL_DATA;
  const STORAGE_KEY = 'ejournal_v1';
  const DATA_KEY = 'ejournal_data_v1';
  const STATE_VERSION = 1;
  const DATA_KEYS = ['DEPARTMENTS', 'TEACHERS', 'GROUPS', 'DISCIPLINES', 'SCHEDULE', 'BELLS', 'DAY_PAIRS'];
  const MARK_VALUES = ['present', 'absent', 'excused', 'late'];

  function validMark(value) {
    return MARK_VALUES.indexOf(value) !== -1 ? value : null;
  }

  /* В паре два часа — поэтому у записи всегда две отметки посещения. */
  function normalizeMarks(marks) {
    const source = Array.isArray(marks) ? marks : [];
    return [validMark(source[0]), validMark(source[1])];
  }

  function getMarks(record) {
    if (!record) return [null, null];
    if (Array.isArray(record.marks)) return normalizeMarks(record.marks);
    if (record.mark) {
      const legacy = validMark(record.mark);
      return [legacy, legacy];
    }
    return [null, null];
  }

  let dataStorageAvailable = true;

  /* Исходные справочники на случай сброса изменений из админки. */
  const INITIAL_DATA = {};
  DATA_KEYS.forEach(function (key) { INITIAL_DATA[key] = JSON.parse(JSON.stringify(DATA[key])); });

  function cloneData(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function applyDataSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    DATA_KEYS.forEach(function (key) {
      if (snapshot[key] !== undefined) DATA[key] = cloneData(snapshot[key]);
    });
  }

  /* Изменения из админ-панели хранятся отдельно от журнала. */
  try {
    const rawData = window.localStorage.getItem(DATA_KEY);
    if (rawData) applyDataSnapshot(JSON.parse(rawData));
  } catch (error) {
    dataStorageAvailable = false;
  }

  /* ------------------------------------------------------------------ */
  /* Быстрые справочники по id (пересобираются после правок в админке)   */
  /* ------------------------------------------------------------------ */

  let groupById = {};
  let teacherById = {};
  let disciplineById = {};
  let departmentById = {};
  let studentById = {};

  function rebuildLookups() {
    groupById = {};
    teacherById = {};
    disciplineById = {};
    departmentById = {};
    studentById = {};

    DATA.GROUPS.forEach(function (group) {
      groupById[group.id] = group;
      (group.students || []).forEach(function (student) {
        studentById[student.id] = { student: student, group: group };
      });
    });
    DATA.TEACHERS.forEach(function (teacher) { teacherById[teacher.id] = teacher; });
    DATA.DISCIPLINES.forEach(function (discipline) { disciplineById[discipline.id] = discipline; });
    DATA.DEPARTMENTS.forEach(function (department) { departmentById[department.id] = department; });
  }
  rebuildLookups();

  function saveData() {
    try {
      const snapshot = {};
      DATA_KEYS.forEach(function (key) { snapshot[key] = DATA[key]; });
      window.localStorage.setItem(DATA_KEY, JSON.stringify(snapshot));
      dataStorageAvailable = true;
    } catch (error) {
      dataStorageAvailable = false;
    }
  }

  function resetData() {
    applyDataSnapshot(INITIAL_DATA);
    rebuildLookups();
    try {
      window.localStorage.removeItem(DATA_KEY);
      dataStorageAvailable = true;
    } catch (error) {
      dataStorageAvailable = false;
    }
    return DATA;
  }

  function getGroup(id) { return groupById[id] || null; }
  function getTeacher(id) { return teacherById[id] || null; }
  function getDiscipline(id) { return disciplineById[id] || null; }
  function getDepartment(id) { return departmentById[id] || null; }
  function findStudent(id) { return studentById[id] || null; }

  function getDisciplinesForGroup(groupId) {
    return DATA.DISCIPLINES.filter(function (d) { return d.groups.indexOf(groupId) !== -1; });
  }

  function getLessonsFor(groupId, disciplineId, state) {
    return state.lessons
      .filter(function (lesson) {
        return lesson.groupId === groupId && lesson.disciplineId === disciplineId;
      })
      .sort(compareLessons);
  }

  function compareLessons(a, b) {
    return (
      a.date.localeCompare(b.date) ||
      a.pair - b.pair ||
      a.groupId.localeCompare(b.groupId) ||
      a.disciplineId.localeCompare(b.disciplineId)
    );
  }

  /* ------------------------------------------------------------------ */
  /* Даты, числа, склонения                                              */
  /* ------------------------------------------------------------------ */

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function toISO(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function parseISO(iso) {
    const parts = String(iso).split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function addDays(date, amount) {
    const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    result.setDate(result.getDate() + amount);
    return result;
  }

  /* 1 — понедельник, 2 — вторник, … 6 — суббота, 7 — воскресенье */
  function dayNumber(date) {
    const day = date.getDay();
    return day === 0 ? 7 : day;
  }

  /* Даты понедельника–субботы текущей учебной недели. */
  function getWeekDates(baseDate) {
    const today = startOfDay(baseDate || new Date());
    const dn = dayNumber(today);
    const monday = dn === 7 ? addDays(today, 1) : addDays(today, 1 - dn);
    return [1, 2, 3, 4, 5, 6].map(function (n) { return addDays(monday, n - 1); });
  }

  function formatNumber(value, digits) {
    if (value === null || value === undefined || Number.isNaN(value)) return '—';
    return Number(value).toFixed(digits === undefined ? 1 : digits).replace('.', ',');
  }

  function plural(n, one, few, many) {
    const n10 = Math.abs(n) % 10;
    const n100 = Math.abs(n) % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return few;
    return many;
  }

  /* Пары, которые проводятся в конкретный день недели (1 — Пн … 6 — Сб). */
  function getDayPairs(dayId) {
    const pairs = DATA.DAY_PAIRS[dayId];
    return pairs ? pairs.slice() : [];
  }

  function getDayBells(dayId) {
    return getDayPairs(dayId).map(function (pair) {
      return DATA.BELLS.find(function (bell) { return bell.pair === pair; });
    }).filter(Boolean);
  }

  /* Время пары с учётом дня недели. Для дня без этой пары вернёт null. */
  function getBell(pair, dayId) {
    const bell = DATA.BELLS.find(function (b) { return b.pair === pair; });
    if (!bell) return null;
    if (dayId !== undefined && dayId !== null) {
      const pairs = DATA.DAY_PAIRS[dayId] || [];
      if (pairs.indexOf(pair) === -1) return null;
    }
    return bell;
  }

  function getPairRoman(pair) {
    const bell = DATA.BELLS.find(function (b) { return b.pair === pair; });
    return bell ? bell.roman : String(pair);
  }

  /* ------------------------------------------------------------------ */
  /* Генерация демонстрационных данных                                   */
  /*                                                                     */
  /* Генератор детерминированный: при одинаковой дате получится одинаковый */
  /* журнал. Занятия стоят на последних шести датах, когда дисциплина     */
  /* идёт по демонстрационному расписанию.                               */
  /* ------------------------------------------------------------------ */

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

  /* Отметка посещения за один час пары (half = 0 — первый час, 1 — второй). */
  function seedAttendance(student, studentIndex, lesson, lessonIndex, half) {
    const step = lessonIndex * 2 + half;

    /* Два студента в каждой группе специально показывают зону риска. */
    if (studentIndex === 9) {
      /* Критическая зона: посещаемость около 33%. */
      const pattern = ['absent', 'present', 'absent', 'absent', 'excused', 'present', 'absent', 'absent', 'present', 'excused', 'absent', 'present'];
      let mark = pattern[step % pattern.length];
      if (mark === 'absent' && hash01(student.id + '|' + lesson.id + '|' + half + '|risk-convert') < 0.65) mark = 'excused';
      return mark;
    }
    if (studentIndex === 5) {
      /* Зона риска: посещаемость около 67%. */
      const pattern = ['present', 'present', 'absent', 'present', 'excused', 'present', 'late', 'present', 'excused', 'present', 'excused', 'present'];
      let mark = pattern[step % pattern.length];
      if (mark === 'absent' && hash01(student.id + '|' + lesson.id + '|' + half + '|risk-convert') < 0.65) mark = 'excused';
      return mark;
    }

    /* Остальные студенты в основном посещают занятия; бывают опоздания и уважительные пропуски. */
    const probability = ATTEND[studentIndex % ATTEND.length];
    const miss = 1 - probability;
    const roll = hash01(student.id + '|' + lesson.id + '|' + half + '|attendance');
    if (roll < miss * 0.55) return 'excused';
    if (roll < miss) return 'late';
    return 'present';
  }

  function seedGrade(student, studentIndex, lesson, marks) {
    if (lesson.type === 'lecture') return null;
    const absentCount = marks.filter(function (mark) { return mark === 'absent'; }).length;
    const attended = marks.some(function (mark) { return mark === 'present' || mark === 'late'; });
    const allExcused = marks.every(function (mark) { return mark === 'excused'; });
    if (allExcused) return null;

    const roll = hash01(student.id + '|' + lesson.id + '|grade');
    const hasGradeRoll = hash01(student.id + '|' + lesson.id + '|has-grade');
    const hasGradeChance = lesson.type === 'lab' ? 0.9 : 0.82;

    if (!attended) {
      /* Если студент отсутствовал оба часа, на практике иногда стоит «2». */
      if (roll >= 0.2) return null;
    } else if (hasGradeRoll >= hasGradeChance) {
      return null;
    }

    const ability = ABILITY[studentIndex % ABILITY.length];
    let penalty = 0;
    if (absentCount === 2) penalty = -0.16;
    else if (absentCount === 1) penalty = -0.08;
    else if (marks.indexOf('late') !== -1) penalty = -0.04;

    const adjusted = ability + (roll - 0.5) * 0.28 + penalty;

    if (adjusted >= 0.84) return 5;
    if (adjusted >= 0.7) return 4;
    if (adjusted >= 0.54) return 3;
    return 2;
  }

  function seedNote(student, lesson, marks) {
    const roll = hash01(student.id + '|' + lesson.id + '|note');
    if (marks.indexOf('excused') !== -1 && roll < 0.55) return 'По справке';
    if (marks.indexOf('late') !== -1 && roll < 0.3) return 'Опоздание на 10 минут';
    return '';
  }

  function createSeedState(now) {
    const today = startOfDay(now || new Date());
    const lessons = [];
    const records = {};

    DATA.GROUPS.forEach(function (group) {
      const slots = DATA.SCHEDULE[group.id] || [];
      const slotsByDiscipline = {};

      slots.forEach(function (slot) {
        if (!slotsByDiscipline[slot.disciplineId]) slotsByDiscipline[slot.disciplineId] = [];
        slotsByDiscipline[slot.disciplineId].push(slot);
      });

      Object.keys(slotsByDiscipline).forEach(function (disciplineId) {
        const discipline = getDiscipline(disciplineId);
        if (!discipline) return;

        const disciplineSlots = slotsByDiscipline[disciplineId];

        /* Собираем все прошедшие даты, когда эта дисциплина стоит в сетке. */
        const events = [];
        for (let back = 0; back < 84; back++) {
          const date = addDays(today, -back);
          const dn = dayNumber(date);
          if (dn > 6) continue;
          disciplineSlots.forEach(function (slot, slotIndex) {
            if (slot.day === dn) {
              events.push({ date: toISO(date), slot: slot, slotIndex: slotIndex });
            }
          });
        }
        events.sort(function (a, b) {
          return a.date.localeCompare(b.date) || a.slot.pair - b.slot.pair;
        });

        /* Берём по 3 последних даты для каждого слота — всего 6 занятий. */
        const perSlot = Math.max(1, Math.floor(6 / disciplineSlots.length));
        const used = disciplineSlots.map(function () { return 0; });
        const picked = [];
        for (let i = events.length - 1; i >= 0 && picked.length < 6; i--) {
          const event = events[i];
          if (used[event.slotIndex] < perSlot) {
            used[event.slotIndex]++;
            picked.push(event);
          }
        }
        picked.sort(function (a, b) {
          return a.date.localeCompare(b.date) || a.slot.pair - b.slot.pair;
        });

        picked.forEach(function (event, lessonIndex) {
          const lesson = {
            id: group.id + '-' + disciplineId + '-' + event.date + '-' + event.slot.pair,
            groupId: group.id,
            disciplineId: disciplineId,
            date: event.date,
            pair: event.slot.pair,
            type: event.slot.type,
            room: event.slot.room,
            topic: (discipline.topics && discipline.topics.length)
              ? discipline.topics[lessonIndex % discipline.topics.length]
              : 'Тема не указана'
          };
          lessons.push(lesson);

          const lessonRecords = {};
          group.students.forEach(function (student, studentIndex) {
            const marks = [
              seedAttendance(student, studentIndex, lesson, lessonIndex, 0),
              seedAttendance(student, studentIndex, lesson, lessonIndex, 1)
            ];
            const grade = seedGrade(student, studentIndex, lesson, marks);
            const note = seedNote(student, lesson, marks);
            lessonRecords[student.id] = { grade: grade, marks: marks, note: note };
          });
          records[lesson.id] = lessonRecords;
        });
      });
    });

    lessons.sort(compareLessons);
    return { version: STATE_VERSION, lessons: lessons, records: records };
  }

  /* ------------------------------------------------------------------ */
  /* localStorage                                                        */
  /* ------------------------------------------------------------------ */

  let storageAvailable = true;

  function isValidState(state) {
    return Boolean(
      state &&
      state.version === STATE_VERSION &&
      Array.isArray(state.lessons) &&
      state.records &&
      typeof state.records === 'object'
    );
  }

  /* Старые записи с одной отметкой `mark` превращаем в две отметки `marks`. */
  function migrateState(state) {
    let changed = false;
    if (!state.records || typeof state.records !== 'object') {
      state.records = {};
      return true;
    }
    Object.keys(state.records).forEach(function (lessonId) {
      const lessonRecords = state.records[lessonId];
      if (!lessonRecords || typeof lessonRecords !== 'object') {
        state.records[lessonId] = {};
        changed = true;
        return;
      }
      Object.keys(lessonRecords).forEach(function (studentId) {
        const record = lessonRecords[studentId];
        if (!record || typeof record !== 'object') {
          delete lessonRecords[studentId];
          changed = true;
          return;
        }
        let marks;
        if (Array.isArray(record.marks)) {
          marks = normalizeMarks(record.marks);
        } else if (record.mark) {
          const legacy = validMark(record.mark);
          marks = [legacy, legacy];
        } else {
          marks = [null, null];
        }
        if (!Array.isArray(record.marks) || record.marks.length !== 2 ||
            record.marks[0] !== marks[0] || record.marks[1] !== marks[1] ||
            'mark' in record) {
          record.marks = marks;
          delete record.mark;
          changed = true;
        }
        if (!('grade' in record)) {
          record.grade = null;
          changed = true;
        }
        if (!('note' in record) || typeof record.note !== 'string') {
          record.note = typeof record.note === 'string' ? record.note : '';
          changed = true;
        }
      });
    });
    return changed;
  }

  function loadState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isValidState(parsed)) {
          if (migrateState(parsed)) saveState(parsed);
          return parsed;
        }
      }
    } catch (error) {
      storageAvailable = false;
    }

    const seeded = createSeedState();
    saveState(seeded);
    return seeded;
  }

  function saveState(state) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      storageAvailable = true;
    } catch (error) {
      storageAvailable = false;
    }
  }

  function resetState() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
      storageAvailable = false;
    }
    const seeded = createSeedState();
    saveState(seeded);
    return seeded;
  }

  function isStorageAvailable() {
    return storageAvailable && dataStorageAvailable;
  }

  /* ------------------------------------------------------------------ */
  /* Расчёты журнала                                                     */
  /* ------------------------------------------------------------------ */

  function getRecord(state, lessonId, studentId) {
    const lessonRecords = state.records[lessonId];
    return lessonRecords && lessonRecords[studentId] ? lessonRecords[studentId] : null;
  }

  /*
   * Итоги одного студента по переданному списку занятий.
   * В каждой паре два часа, поэтому учитываются обе отметки посещения.
   * Посещаемость = (присутствовал + опоздал) / отмеченные часы.
   */
  function getStudentStats(state, studentId, lessons) {
    let gradeSum = 0;
    let gradeCount = 0;
    let marked = 0;
    let attended = 0;
    let present = 0;
    let late = 0;
    let unexcused = 0;
    let excused = 0;
    let unmarked = 0;

    lessons.forEach(function (lesson) {
      const record = getRecord(state, lesson.id, studentId);
      const marks = getMarks(record);
      const hasGrade = record && (record.grade === 2 || record.grade === 3 || record.grade === 4 || record.grade === 5);

      if (hasGrade) {
        gradeSum += record.grade;
        gradeCount++;
      }

      marks.forEach(function (mark) {
        if (!mark) {
          unmarked++;
          return;
        }
        marked++;
        if (mark === 'present') { present++; attended++; }
        else if (mark === 'late') { late++; attended++; }
        else if (mark === 'absent') { unexcused++; }
        else if (mark === 'excused') { excused++; }
      });
    });

    return {
      gradeSum: gradeSum,
      gradeCount: gradeCount,
      avgGrade: gradeCount ? gradeSum / gradeCount : null,
      marked: marked,
      attended: attended,
      attendancePct: marked ? Math.round((attended / marked) * 100) : null,
      present: present,
      late: late,
      unexcused: unexcused,
      excused: excused,
      unmarked: unmarked,
      total: lessons.length * 2
    };
  }

  function getLessonStats(state, lesson, students) {
    let gradeSum = 0;
    let gradeCount = 0;
    let marked = 0;
    let attended = 0;
    let unexcused = 0;
    let excused = 0;

    students.forEach(function (student) {
      const record = getRecord(state, lesson.id, student.id);
      if (!record) return;
      if (typeof record.grade === 'number') {
        gradeSum += record.grade;
        gradeCount++;
      }
      getMarks(record).forEach(function (mark) {
        if (!mark) return;
        marked++;
        if (mark === 'present' || mark === 'late') attended++;
        else if (mark === 'absent') unexcused++;
        else if (mark === 'excused') excused++;
      });
    });

    return {
      avgGrade: gradeCount ? gradeSum / gradeCount : null,
      gradeCount: gradeCount,
      marked: marked,
      attended: attended,
      attendancePct: marked ? Math.round((attended / marked) * 100) : null,
      unexcused: unexcused,
      excused: excused,
      total: students.length * 2
    };
  }

  function evaluateRisk(stats) {
    const veryLowAttendance = stats.attendancePct !== null && stats.attendancePct < 60;
    const lowAttendance = stats.attendancePct !== null && stats.attendancePct < 75;
    const veryLowGrade = stats.avgGrade !== null && stats.avgGrade < 3.0;
    const lowGrade = stats.avgGrade !== null && stats.avgGrade < 3.5;

    if (veryLowAttendance || veryLowGrade || stats.unexcused >= 4) return 'critical';
    if (lowAttendance || lowGrade || stats.unexcused >= 2) return 'risk';
    return 'ok';
  }

  function buildReasons(stats) {
    const reasons = [];
    if (stats.attendancePct !== null && stats.attendancePct < 60) reasons.push('посещаемость ниже 60%');
    else if (stats.attendancePct !== null && stats.attendancePct < 75) reasons.push('посещаемость ниже 75%');
    if (stats.avgGrade !== null && stats.avgGrade < 3.0) reasons.push('средний балл ниже 3,0');
    else if (stats.avgGrade !== null && stats.avgGrade < 3.5) reasons.push('средний балл ниже 3,5');
    if (stats.unexcused >= 2) reasons.push(stats.unexcused + ' ' + plural(stats.unexcused, 'неуважительный пропуск', 'неуважительных пропуска', 'неуважительных пропусков'));
    return reasons;
  }

  function getJournalStats(state, groupId, disciplineId) {
    const group = getGroup(groupId);
    if (!group) {
      return { lessonsCount: 0, studentsCount: 0, avgGrade: null, gradeCount: 0, attendancePct: null, marked: 0, attended: 0, riskCount: 0, criticalCount: 0 };
    }
    const lessons = getLessonsFor(groupId, disciplineId, state);
    let gradeSum = 0;
    let gradeCount = 0;
    let marked = 0;
    let attended = 0;
    let riskCount = 0;
    let criticalCount = 0;

    group.students.forEach(function (student) {
      const stats = getStudentStats(state, student.id, lessons);
      const risk = evaluateRisk(stats);
      gradeSum += stats.gradeSum;
      gradeCount += stats.gradeCount;
      marked += stats.marked;
      attended += stats.attended;
      if (risk === 'risk') riskCount++;
      if (risk === 'critical') { riskCount++; criticalCount++; }
    });

    return {
      lessonsCount: lessons.length,
      studentsCount: group.students.length,
      avgGrade: gradeCount ? gradeSum / gradeCount : null,
      gradeCount: gradeCount,
      attendancePct: marked ? Math.round((attended / marked) * 100) : null,
      marked: marked,
      attended: attended,
      riskCount: riskCount,
      criticalCount: criticalCount
    };
  }

  /*
   * Строки для аналитики: все студенты выбранной группы (или всех групп)
   * со средним баллом, посещаемостью и статусом риска.
   */
  function getStudentAnalytics(state, groupId) {
    const groups = groupId === 'all' ? DATA.GROUPS : [getGroup(groupId)].filter(Boolean);
    const rows = [];

    groups.forEach(function (group) {
      const lessons = state.lessons.filter(function (lesson) { return lesson.groupId === group.id; });
      group.students.forEach(function (student) {
        const stats = getStudentStats(state, student.id, lessons);
        rows.push({
          student: student,
          group: group,
          stats: stats,
          risk: evaluateRisk(stats),
          reasons: buildReasons(stats)
        });
      });
    });

    return rows;
  }

  function getAttentionStudents(state, groupId) {
    const rows = getStudentAnalytics(state, groupId).filter(function (row) { return row.risk !== 'ok'; });
    const severity = { critical: 0, risk: 1 };
    rows.sort(function (a, b) {
      const bySeverity = severity[a.risk] - severity[b.risk];
      if (bySeverity !== 0) return bySeverity;
      const attA = a.stats.attendancePct === null ? 101 : a.stats.attendancePct;
      const attB = b.stats.attendancePct === null ? 101 : b.stats.attendancePct;
      if (attA !== attB) return attA - attB;
      const gradeA = a.stats.avgGrade === null ? 9 : a.stats.avgGrade;
      const gradeB = b.stats.avgGrade === null ? 9 : b.stats.avgGrade;
      return gradeA - gradeB;
    });
    return rows;
  }

  function getGradeDistribution(state, groupId) {
    const distribution = { 5: 0, 4: 0, 3: 0, 2: 0 };
    const groups = groupId === 'all' ? DATA.GROUPS : [getGroup(groupId)].filter(Boolean);

    groups.forEach(function (group) {
      state.lessons.forEach(function (lesson) {
        if (lesson.groupId !== group.id) return;
        const lessonRecords = state.records[lesson.id] || {};
        Object.keys(lessonRecords).forEach(function (studentId) {
          const grade = lessonRecords[studentId].grade;
          if (grade === 2 || grade === 3 || grade === 4 || grade === 5) distribution[grade]++;
        });
      });
    });

    return distribution;
  }

  /*
   * Сводка по выбранной группе или по всем группам — для KPI и графиков.
   */
  function getScopeSummary(state, groupId) {
    const rows = getStudentAnalytics(state, groupId);
    const distribution = getGradeDistribution(state, groupId);
    const summary = {
      studentsCount: rows.length,
      groupsCount: groupId === 'all' ? DATA.GROUPS.length : 1,
      avgGrade: null,
      gradeCount: 0,
      attendancePct: null,
      marked: 0,
      attended: 0,
      riskCount: 0,
      criticalCount: 0,
      riskOnlyCount: 0,
      distribution: distribution,
      groupSummaries: []
    };

    let gradeSum = 0;
    let gradeCount = 0;
    let marked = 0;
    let attended = 0;

    rows.forEach(function (row) {
      gradeSum += row.stats.gradeSum;
      gradeCount += row.stats.gradeCount;
      marked += row.stats.marked;
      attended += row.stats.attended;
      if (row.risk === 'critical') summary.criticalCount++;
      if (row.risk !== 'ok') summary.riskCount++;
    });

    summary.gradeCount = gradeCount;
    summary.marked = marked;
    summary.attended = attended;
    summary.avgGrade = gradeCount ? gradeSum / gradeCount : null;
    summary.attendancePct = marked ? Math.round((attended / marked) * 100) : null;
    summary.riskOnlyCount = summary.riskCount - summary.criticalCount;

    const groups = groupId === 'all' ? DATA.GROUPS : [getGroup(groupId)].filter(Boolean);
    summary.groupSummaries = groups.map(function (group) {
      const groupRows = rows.filter(function (row) { return row.group.id === group.id; });
      let gSum = 0;
      let gCount = 0;
      let gMarked = 0;
      let gAttended = 0;
      let gRisk = 0;
      groupRows.forEach(function (row) {
        gSum += row.stats.gradeSum;
        gCount += row.stats.gradeCount;
        gMarked += row.stats.marked;
        gAttended += row.stats.attended;
        if (row.risk !== 'ok') gRisk++;
      });
      return {
        group: group,
        studentsCount: group.students.length,
        avgGrade: gCount ? gSum / gCount : null,
        attendancePct: gMarked ? Math.round((gAttended / gMarked) * 100) : null,
        riskCount: gRisk
      };
    });

    return summary;
  }

  window.JOURNAL = {
    STORAGE_KEY: STORAGE_KEY,
    getGroup: getGroup,
    getTeacher: getTeacher,
    getDiscipline: getDiscipline,
    getDepartment: getDepartment,
    findStudent: findStudent,
    getDisciplinesForGroup: getDisciplinesForGroup,
    getLessonsFor: getLessonsFor,
    compareLessons: compareLessons,
    createSeedState: createSeedState,
    loadState: loadState,
    saveState: saveState,
    resetState: resetState,
    rebuildLookups: rebuildLookups,
    saveData: saveData,
    resetData: resetData,
    isStorageAvailable: isStorageAvailable,
    getRecord: getRecord,
    getMarks: getMarks,
    normalizeMarks: normalizeMarks,
    getStudentStats: getStudentStats,
    getLessonStats: getLessonStats,
    getJournalStats: getJournalStats,
    getStudentAnalytics: getStudentAnalytics,
    getAttentionStudents: getAttentionStudents,
    getGradeDistribution: getGradeDistribution,
    getScopeSummary: getScopeSummary,
    evaluateRisk: evaluateRisk,
    startOfDay: startOfDay,
    toISO: toISO,
    parseISO: parseISO,
    addDays: addDays,
    dayNumber: dayNumber,
    getWeekDates: getWeekDates,
    getDayPairs: getDayPairs,
    getDayBells: getDayBells,
    getBell: getBell,
    getPairRoman: getPairRoman,
    formatNumber: formatNumber,
    plural: plural
  };
})();
