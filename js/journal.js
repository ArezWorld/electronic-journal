/*
 * journal.js — чистая доменная логика и расчёты электронного журнала.
 *
 * Здесь нет работы с DOM и нет прямого хранения в localStorage:
 *   • гидратация справочников из ответа API (/api/bootstrap);
 *   • быстрые индексы по id;
 *   • расчёт среднего балла, посещаемости и зоны риска;
 *   • помощники для дат, пар и склонений.
 *
 * Наружу отдаётся объект window.JOURNAL.
 */
(function () {
  'use strict';

  const DATA = window.JOURNAL_DATA;
  const DATA_KEYS = ['DEPARTMENTS', 'TEACHERS', 'GROUPS', 'DISCIPLINES', 'ROOMS', 'STREAMS', 'DAYS', 'LESSON_TYPES', 'BELLS', 'DAY_PAIRS', 'SCHEDULE'];
  const MARK_VALUES = ['present', 'absent', 'excused', 'late'];

  function isValidGrade(value) {
    return value === 2 || value === 3 || value === 4 || value === 5;
  }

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

  function hydrateData(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return DATA;
    DATA_KEYS.forEach(function (key) {
      if (snapshot[key] !== undefined) DATA[key] = snapshot[key];
    });
    rebuildLookups();
    return DATA;
  }

  /* ------------------------------------------------------------------ */
  /* Быстрые справочники по id (пересобираются после ответа сервера)     */
  /* ------------------------------------------------------------------ */

  let groupById = {};
  let teacherById = {};
  let disciplineById = {};
  let departmentById = {};
  let studentById = {};
  let streamById = {};

  function rebuildLookups() {
    groupById = {};
    teacherById = {};
    disciplineById = {};
    departmentById = {};
    studentById = {};
    streamById = {};

    (DATA.GROUPS || []).forEach(function (group) {
      groupById[group.id] = group;
      (group.students || []).forEach(function (student) {
        studentById[student.id] = { student: student, group: group };
      });
    });
    (DATA.TEACHERS || []).forEach(function (teacher) { teacherById[teacher.id] = teacher; });
    (DATA.DISCIPLINES || []).forEach(function (discipline) { disciplineById[discipline.id] = discipline; });
    (DATA.DEPARTMENTS || []).forEach(function (department) { departmentById[department.id] = department; });
    (DATA.STREAMS || []).forEach(function (stream) { streamById[stream.id] = stream; });
  }
  rebuildLookups();

  function getGroup(id) { return groupById[id] || null; }
  function getTeacher(id) { return teacherById[id] || null; }
  function getDiscipline(id) { return disciplineById[id] || null; }
  function getDepartment(id) { return departmentById[id] || null; }
  function getStream(id) { return streamById[id] || null; }
  function findStudent(id) { return studentById[id] || null; }

  function getDisciplineTeacherIds(discipline) {
    if (!discipline) return [];
    if (Array.isArray(discipline.teacherIds) && discipline.teacherIds.length) return discipline.teacherIds.slice();
    return discipline.teacherId ? [discipline.teacherId] : [];
  }

  function getDisciplineTeachers(discipline) {
    return getDisciplineTeacherIds(discipline)
      .map(function (id) { return teacherById[id]; })
      .filter(Boolean);
  }

  function getLessonGroupIds(lesson) {
    if (lesson && Array.isArray(lesson.groupIds) && lesson.groupIds.length) return lesson.groupIds;
    return lesson && lesson.groupId ? [lesson.groupId] : [];
  }

  function lessonIncludesGroup(lesson, groupId) {
    return getLessonGroupIds(lesson).indexOf(groupId) !== -1;
  }

  function getDisciplinesForGroup(groupId) {
    return DATA.DISCIPLINES.filter(function (d) { return d.groups.indexOf(groupId) !== -1; });
  }

  function getLessonsFor(groupId, disciplineId, state) {
    return state.lessons
      .filter(function (lesson) {
        return lessonIncludesGroup(lesson, groupId) && lesson.disciplineId === disciplineId;
      })
      .sort(compareLessons);
  }

  function compareLessons(a, b) {
    return (
      a.date.localeCompare(b.date) ||
      a.pair - b.pair ||
      String(a.streamId || a.groupId || '').localeCompare(String(b.streamId || b.groupId || '')) ||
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
  /* Расчёты журнала                                                     */
  /* ------------------------------------------------------------------ */

  function getRecord(state, lessonId, studentId) {
    const lessonRecords = state.records[lessonId];
    return lessonRecords && lessonRecords[studentId] ? lessonRecords[studentId] : null;
  }

  /*
   * Итоги одного студента по переданному списку занятий.
   * В каждой паре два часа, поэтому учитываются обе отметки посещения.
   * Посещаемость = (присутствовал + опоздал) / все часы занятий (включая
   * ещё не отмеченные). Так посещаемость и пропуски считаются по одной базе.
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

    const total = lessons.length * 2;
    return {
      gradeSum: gradeSum,
      gradeCount: gradeCount,
      avgGrade: gradeCount ? gradeSum / gradeCount : null,
      marked: marked,
      attended: attended,
      attendancePct: total ? Math.round((attended / total) * 100) : null,
      present: present,
      late: late,
      unexcused: unexcused,
      excused: excused,
      unmarked: Math.max(0, total - marked),
      total: total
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
      if (isValidGrade(record.grade)) {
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

    const total = students.length * 2;
    return {
      avgGrade: gradeCount ? gradeSum / gradeCount : null,
      gradeCount: gradeCount,
      marked: marked,
      attended: attended,
      attendancePct: total ? Math.round((attended / total) * 100) : null,
      unexcused: unexcused,
      excused: excused,
      unmarked: Math.max(0, total - marked),
      total: total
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

  function getJournalStats(state, groupId, disciplineId, teacherId) {
    const group = getGroup(groupId);
    if (!group) {
      return { lessonsCount: 0, studentsCount: 0, avgGrade: null, gradeCount: 0, attendancePct: null, marked: 0, attended: 0, totalHours: 0, riskCount: 0, criticalCount: 0 };
    }
    const lessons = getLessonsFor(groupId, disciplineId, state).filter(function (lesson) {
      return !teacherId || teacherId === 'all' || lesson.teacherId === teacherId;
    });
    let gradeSum = 0;
    let gradeCount = 0;
    let marked = 0;
    let attended = 0;
    let totalHours = 0;
    let riskCount = 0;
    let criticalCount = 0;

    group.students.forEach(function (student) {
      const stats = getStudentStats(state, student.id, lessons);
      const risk = evaluateRisk(stats);
      gradeSum += stats.gradeSum;
      gradeCount += stats.gradeCount;
      marked += stats.marked;
      attended += stats.attended;
      totalHours += stats.total;
      if (risk === 'risk') riskCount++;
      if (risk === 'critical') { riskCount++; criticalCount++; }
    });

    return {
      lessonsCount: lessons.length,
      studentsCount: group.students.length,
      avgGrade: gradeCount ? gradeSum / gradeCount : null,
      gradeCount: gradeCount,
      attendancePct: totalHours ? Math.round((attended / totalHours) * 100) : null,
      marked: marked,
      attended: attended,
      totalHours: totalHours,
      riskCount: riskCount,
      criticalCount: criticalCount
    };
  }

  function hasAnalyticsFilters(disciplineId, teacherId) {
    return Boolean(
      (disciplineId && disciplineId !== 'all') ||
      (teacherId && teacherId !== 'all')
    );
  }

  function getAnalyticsLessonsForGroup(state, groupId, disciplineId, teacherId) {
    return state.lessons.filter(function (lesson) {
      if (!lessonIncludesGroup(lesson, groupId)) return false;
      if (disciplineId && disciplineId !== 'all' && lesson.disciplineId !== disciplineId) return false;
      if (teacherId && teacherId !== 'all' && lesson.teacherId !== teacherId) return false;
      return true;
    });
  }

  /*
   * Строки для аналитики: студенты выбранной группы (или всех групп)
   * со средним баллом, посещаемостью и статусом риска.
   * Можно ограничить выборку дисциплиной и преподавателем — тогда
   * расчёты совпадают с журналом для того же набора занятий.
   */
  function getStudentAnalytics(state, groupId, disciplineId, teacherId) {
    const groups = groupId === 'all' ? DATA.GROUPS : [getGroup(groupId)].filter(Boolean);
    const filtered = hasAnalyticsFilters(disciplineId, teacherId);
    const rows = [];

    groups.forEach(function (group) {
      const lessons = getAnalyticsLessonsForGroup(state, group.id, disciplineId, teacherId);
      if (filtered && !lessons.length) return;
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

  function getAttentionStudents(state, groupId, disciplineId, teacherId) {
    const rows = getStudentAnalytics(state, groupId, disciplineId, teacherId).filter(function (row) { return row.risk !== 'ok'; });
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

  function getGradeDistribution(state, groupId, disciplineId, teacherId) {
    const distribution = { 5: 0, 4: 0, 3: 0, 2: 0 };
    const groups = groupId === 'all' ? DATA.GROUPS : [getGroup(groupId)].filter(Boolean);
    const filtered = hasAnalyticsFilters(disciplineId, teacherId);

    groups.forEach(function (group) {
      const lessons = getAnalyticsLessonsForGroup(state, group.id, disciplineId, teacherId);
      if (filtered && !lessons.length) return;
      lessons.forEach(function (lesson) {
        group.students.forEach(function (student) {
          const record = getRecord(state, lesson.id, student.id);
          if (record && isValidGrade(record.grade)) distribution[record.grade]++;
        });
      });
    });

    return distribution;
  }

  /*
   * Сводка по выбранной группе (или всем группам) с учётом дисциплины
   * и преподавателя — для KPI, графика и распределения оценок.
   */
  function getScopeSummary(state, groupId, disciplineId, teacherId) {
    const rows = getStudentAnalytics(state, groupId, disciplineId, teacherId);
    const distribution = getGradeDistribution(state, groupId, disciplineId, teacherId);
    const filtered = hasAnalyticsFilters(disciplineId, teacherId);
    const summary = {
      studentsCount: rows.length,
      groupsCount: 1,
      avgGrade: null,
      gradeCount: 0,
      attendancePct: null,
      marked: 0,
      attended: 0,
      totalHours: 0,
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
    let totalHours = 0;

    rows.forEach(function (row) {
      gradeSum += row.stats.gradeSum;
      gradeCount += row.stats.gradeCount;
      marked += row.stats.marked;
      attended += row.stats.attended;
      totalHours += row.stats.total;
      if (row.risk === 'critical') summary.criticalCount++;
      if (row.risk !== 'ok') summary.riskCount++;
    });

    summary.gradeCount = gradeCount;
    summary.marked = marked;
    summary.attended = attended;
    summary.totalHours = totalHours;
    summary.avgGrade = gradeCount ? gradeSum / gradeCount : null;
    summary.attendancePct = totalHours ? Math.round((attended / totalHours) * 100) : null;
    summary.riskOnlyCount = summary.riskCount - summary.criticalCount;

    let groups;
    if (groupId === 'all') {
      if (filtered) {
        const seen = {};
        groups = [];
        rows.forEach(function (row) {
          if (seen[row.group.id]) return;
          seen[row.group.id] = true;
          groups.push(row.group);
        });
        // Сохраняем порядок групп из справочника.
        groups = DATA.GROUPS.filter(function (group) { return seen[group.id]; });
      } else {
        groups = DATA.GROUPS;
      }
    } else {
      groups = [getGroup(groupId)].filter(Boolean).filter(function (group) {
        return !filtered || rows.some(function (row) { return row.group.id === group.id; });
      });
    }
    summary.groupsCount = groups.length;

    summary.groupSummaries = groups.map(function (group) {
      const groupRows = rows.filter(function (row) { return row.group.id === group.id; });
      let gSum = 0;
      let gCount = 0;
      let gAttended = 0;
      let gTotal = 0;
      let gRisk = 0;
      groupRows.forEach(function (row) {
        gSum += row.stats.gradeSum;
        gCount += row.stats.gradeCount;
        gAttended += row.stats.attended;
        gTotal += row.stats.total;
        if (row.risk !== 'ok') gRisk++;
      });
      return {
        group: group,
        studentsCount: groupRows.length,
        avgGrade: gCount ? gSum / gCount : null,
        attendancePct: gTotal ? Math.round((gAttended / gTotal) * 100) : null,
        riskCount: gRisk
      };
    });

    return summary;
  }

  window.JOURNAL = {
    hydrateData: hydrateData,
    isValidGrade: isValidGrade,
    getGroup: getGroup,
    getTeacher: getTeacher,
    getDiscipline: getDiscipline,
    getDepartment: getDepartment,
    getStream: getStream,
    findStudent: findStudent,
    getDisciplineTeacherIds: getDisciplineTeacherIds,
    getDisciplineTeachers: getDisciplineTeachers,
    getLessonGroupIds: getLessonGroupIds,
    lessonIncludesGroup: lessonIncludesGroup,
    getDisciplinesForGroup: getDisciplinesForGroup,
    getLessonsFor: getLessonsFor,
    compareLessons: compareLessons,
    rebuildLookups: rebuildLookups,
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
