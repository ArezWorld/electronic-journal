import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { createSeedJournalState, loadBaseSeedData } from '../server/seed.js';

function loadJournal(data) {
  const code = fs.readFileSync(path.resolve('js/journal.js'), 'utf8');
  const dataCode = fs.readFileSync(path.resolve('js/data.js'), 'utf8');
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(dataCode, sandbox, { filename: 'js/data.js' });
  vm.runInContext(code, sandbox, { filename: 'js/journal.js' });
  const J = sandbox.window.JOURNAL;
  J.hydrateData(data);
  return J;
}

test('attendance and absences are calculated from one common denominator', () => {
  const data = loadBaseSeedData(process.cwd());
  const state = createSeedJournalState(data, new Date('2026-12-23'));
  const J = loadJournal(data);

  const english = J.getDiscipline('english');
  const lessons = J.getLessonsFor('pi-24', 'english', state);
  assert.ok(lessons.length > 0);
  const firstStudent = J.getGroup('pi-24').students[0];
  const before = J.getStudentStats(state, firstStudent.id, lessons);

  assert.equal(before.total, lessons.length * 2);
  assert.equal(before.attended + before.unexcused + before.excused + before.unmarked, before.total);
  assert.equal(before.attendancePct, Math.round((before.attended / before.total) * 100));

  // Добавляем занятие без отметок: посещаемость должна считаться по всем часам,
  // а не только по уже отмеченным.
  const extraLesson = {
    id: 'test-extra-lesson',
    streamId: lessons[0].streamId,
    groupIds: ['pi-24'],
    groupId: 'pi-24',
    disciplineId: 'english',
    teacherId: english.teacherIds[0],
    date: '2026-12-24',
    pair: 8,
    type: 'practice',
    room: '402',
    topic: 'Без отметок',
  };
  state.lessons.push(extraLesson);
  state.records[extraLesson.id] = {};
  const after = J.getStudentStats(state, firstStudent.id, lessons.concat(extraLesson));
  assert.equal(after.total, before.total + 2);
  assert.equal(after.unmarked, before.unmarked + 2);
  assert.equal(after.attended, before.attended);
  assert.equal(after.attendancePct, Math.round((after.attended / after.total) * 100));
  assert.equal(after.attended + after.unexcused + after.excused + after.unmarked, after.total);
});

test('combined stream lessons and analytics include all groups of the stream', () => {
  const data = loadBaseSeedData(process.cwd());
  const state = createSeedJournalState(data, new Date('2026-12-23'));
  const J = loadJournal(data);

  const stream = {
    id: 'stream-test-combined',
    name: 'Иностранный язык — ПИ-24 + ЭЭ-24',
    disciplineId: 'english',
    teacherId: 'eliseeva',
    groups: ['pi-24', 'ee-24'],
  };
  data.STREAMS.push(stream);
  J.rebuildLookups();

  const lesson = {
    id: 'stream-test-lesson',
    streamId: stream.id,
    groupIds: ['pi-24', 'ee-24'],
    groupId: 'ee-24',
    disciplineId: 'english',
    teacherId: 'nechetov',
    date: '2026-12-26',
    pair: 8,
    type: 'lecture',
    room: '309',
    topic: 'Общий поток',
  };
  state.lessons.push(lesson);
  state.records[lesson.id] = {
    'pi-01': { grade: null, marks: ['present', 'present'], note: '' },
    'ee-01': { grade: null, marks: ['absent', 'absent'], note: '' },
  };

  assert.ok(J.getLessonsFor('pi-24', 'english', state).some((item) => item.id === lesson.id));
  assert.ok(J.getLessonsFor('ee-24', 'english', state).some((item) => item.id === lesson.id));

  const piStatsBefore = J.getStudentStats(state, 'pi-01', J.getLessonsFor('pi-24', 'english', state));
  const eeStatsBefore = J.getStudentStats(state, 'ee-01', J.getLessonsFor('ee-24', 'english', state));
  assert.ok(piStatsBefore.attended >= 2);
  assert.ok(eeStatsBefore.unexcused >= 2);

  const analytics = J.getStudentAnalytics(state, 'all');
  assert.equal(analytics.length, data.GROUPS.reduce((sum, g) => sum + g.students.length, 0));
  const englishSummaryRows = analytics.filter((row) => row.group.id === 'ee-24');
  assert.ok(englishSummaryRows.length > 0);
});

test('journal stats can be filtered by teacher', () => {
  const data = loadBaseSeedData(process.cwd());
  const state = createSeedJournalState(data, new Date('2026-12-23'));
  const J = loadJournal(data);

  const all = J.getJournalStats(state, 'pi-24', 'english', 'all');
  const eliseeva = J.getJournalStats(state, 'pi-24', 'english', 'eliseeva');
  const nechetov = J.getJournalStats(state, 'pi-24', 'english', 'nechetov');
  assert.equal(eliseeva.lessonsCount, all.lessonsCount);
  assert.equal(nechetov.lessonsCount, 0);
  assert.equal(nechetov.attendancePct, null);
});

test('analytics filtered by group, discipline and teacher matches journal stats', () => {
  const data = loadBaseSeedData(process.cwd());
  const state = createSeedJournalState(data, new Date('2026-12-23'));
  const J = loadJournal(data);

  const journalStats = J.getJournalStats(state, 'mt-24', 'materials-science', 'all');
  const summary = J.getScopeSummary(state, 'mt-24', 'materials-science', 'all');
  assert.equal(summary.studentsCount, 10);
  assert.equal(summary.avgGrade, journalStats.avgGrade);
  assert.equal(summary.attendancePct, journalStats.attendancePct);
  assert.equal(summary.gradeCount, journalStats.gradeCount);
  assert.equal(summary.groupSummaries.length, 1);
  assert.equal(summary.groupSummaries[0].group.id, 'mt-24');
  assert.equal(summary.groupSummaries[0].avgGrade, journalStats.avgGrade);
  assert.equal(summary.distribution[2] + summary.distribution[3] + summary.distribution[4] + summary.distribution[5], journalStats.gradeCount);

  const allGroups = J.getScopeSummary(state, 'all', 'materials-science', 'all');
  assert.equal(allGroups.studentsCount, 10);
  assert.deepEqual(allGroups.groupSummaries.map((item) => item.group.id), ['mt-24']);
  assert.equal(allGroups.avgGrade, journalStats.avgGrade);

  const emptyTeacher = J.getScopeSummary(state, 'pi-24', 'english', 'nechetov');
  assert.equal(emptyTeacher.studentsCount, 0);
  assert.equal(emptyTeacher.avgGrade, null);
  assert.equal(emptyTeacher.groupSummaries.length, 0);
  assert.equal(J.getStudentAnalytics(state, 'pi-24', 'english', 'nechetov').length, 0);
});

test('seed contains general streams for all groups and directional streams per group', () => {
  const data = loadBaseSeedData(process.cwd());
  const state = createSeedJournalState(data, new Date('2026-12-23'));
  const J = loadJournal(data);

  const english = J.getDiscipline('english');
  assert.equal(english.groups.length, 4);
  const englishSummary = J.getScopeSummary(state, 'all', 'english', 'all');
  assert.deepEqual(
    englishSummary.groupSummaries.map((item) => item.group.id).sort(),
    ['ee-24', 'ek-24', 'mt-24', 'pi-24']
  );
  assert.ok(englishSummary.groupSummaries.every((item) => item.avgGrade !== null));

  const history = J.getDiscipline('history');
  const philosophy = J.getDiscipline('philosophy');
  assert.equal(history.groups.length, 4);
  assert.equal(philosophy.groups.length, 4);

  const englishStreams = data.STREAMS.filter((stream) => stream.disciplineId === 'english');
  assert.equal(englishStreams.length, 2);
  assert.ok(englishStreams.every((stream) => stream.groups.length > 1));
  const englishStreamGroups = [...new Set(englishStreams.flatMap((stream) => stream.groups))];
  assert.deepEqual(englishStreamGroups.sort(), ['ee-24', 'ek-24', 'mt-24', 'pi-24']);

  const profileStream = data.STREAMS.find((stream) => stream.disciplineId === 'databases');
  assert.ok(profileStream && profileStream.groups.length === 1);
  assert.deepEqual(profileStream.groups, ['pi-24']);
});

test('grade distribution for a combined stream counts only students of the selected group', () => {
  const data = loadBaseSeedData(process.cwd());
  const J = loadJournal(data);
  const state = { version: 1, lessons: [], records: {} };
  const lesson = {
    id: 'dist-lesson',
    streamId: 'dist-stream',
    groupIds: ['pi-24', 'ee-24'],
    groupId: 'ee-24',
    disciplineId: 'english',
    teacherId: 'eliseeva',
    date: '2026-12-26',
    pair: 8,
    type: 'lecture',
    room: '309',
    topic: 'Поток',
  };
  state.lessons.push(lesson);
  state.records[lesson.id] = {
    'pi-01': { grade: 5, marks: ['present', 'present'], note: '' },
    'ee-01': { grade: 2, marks: ['absent', 'absent'], note: '' },
  };

  const piDistribution = J.getGradeDistribution(state, 'pi-24', 'english', 'all');
  assert.deepEqual({ ...piDistribution }, { 5: 1, 4: 0, 3: 0, 2: 0 });
  const allDistribution = J.getGradeDistribution(state, 'all', 'english', 'all');
  assert.deepEqual({ ...allDistribution }, { 5: 1, 4: 0, 3: 0, 2: 1 });
  const piSummary = J.getScopeSummary(state, 'pi-24', 'english', 'eliseeva');
  assert.equal(piSummary.gradeCount, 1);
  assert.equal(piSummary.avgGrade, 5);
  assert.equal(piSummary.distribution[2], 0);
});
