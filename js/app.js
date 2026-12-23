/*
 * app.js — интерфейс электронного журнала.
 *
 * Здесь всё, что связано с HTML и событиями:
 *   • маршрутизация по hash (#overview, #journal/pi-24/databases, …);
 *   • отрисовка пяти разделов: обзор, журнал, расписание, аналитика, справочники;
 *   • модальные окна оценки и занятия;
 *   • графики Chart.js и экспорт CSV.
 *
 * Данные загружаются через api.js (Node.js + Express + SQLite), расчёты — в journal.js.
 */
(function () {
  'use strict';

  const DATA = window.JOURNAL_DATA;
  const API = window.JOURNAL_API;
  const J = window.JOURNAL;

  const MARK_META = {
    present: { code: '+', label: 'Присутствовал(а)', aria: 'присутствует' },
    absent: { code: 'Н', label: 'Неуважительная', aria: 'неуважительный пропуск' },
    excused: { code: 'У', label: 'Уважительная', aria: 'уважительный пропуск' },
    late: { code: 'О', label: 'Опоздание', aria: 'опоздание' }
  };

  const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const PAGES = ['journal', 'schedule', 'analytics', 'directory', 'admin'];
  const ADMIN_SECTIONS = ['schedule', 'streams', 'departments', 'teachers', 'groups', 'disciplines', 'rooms', 'bells'];

  let state = { version: 1, lessons: [], records: {} };
  let serverOnline = false;
  let bootstrapped = false;
  let bootError = '';

  const ui = {
    route: { page: 'journal', groupId: '', disciplineId: '', teacherId: 'all', tab: 'teachers', adminTab: 'schedule' },
    teacherDept: 'all',
    teacherSearch: '',
    analyticsOnlyRisk: false,
    adminLoggedIn: false,
    adminUser: null,
    adminScheduleGroup: null
  };

  let markDraftGrade = null;
  let markDraftMarks = [null, null];
  let markContext = null;

  let lessonModalMode = 'add';
  let lessonContext = null;
  let lessonDeleteArmed = false;

  let adminModalState = null;
  let adminDeleteArmed = false;

  let chartInstances = [];
  let lastFocusedBeforeModal = null;

  const els = {
    page: document.getElementById('page'),
    headerPeriod: document.getElementById('headerPeriod'),
    resetDataBtn: document.getElementById('resetDataBtn'),
    headerStorage: document.getElementById('headerStorage'),
    storageDot: document.querySelector('#storageStatus .status-dot'),
    toastRoot: document.getElementById('toastRoot'),
    restoreBackupInput: document.getElementById('restoreBackupInput'),

    markModal: document.getElementById('markModal'),
    markForm: document.getElementById('markForm'),
    markModalTitle: document.getElementById('markModalTitle'),
    markModalSub: document.getElementById('markModalSub'),
    markStudentId: document.getElementById('markStudentId'),
    markLessonId: document.getElementById('markLessonId'),
    gradeOptions: document.getElementById('gradeOptions'),
    attOptions: document.getElementById('attOptions'),
    markNote: document.getElementById('markNote'),
    markClearBtn: document.getElementById('markClearBtn'),

    lessonModal: document.getElementById('lessonModal'),
    lessonForm: document.getElementById('lessonForm'),
    lessonModalTitle: document.getElementById('lessonModalTitle'),
    lessonModalSub: document.getElementById('lessonModalSub'),
    lessonDate: document.getElementById('lessonDate'),
    lessonPair: document.getElementById('lessonPair'),
    lessonTeacher: document.getElementById('lessonTeacher'),
    lessonType: document.getElementById('lessonType'),
    lessonRoom: document.getElementById('lessonRoom'),
    lessonTopic: document.getElementById('lessonTopic'),
    lessonTeacherLine: document.getElementById('lessonTeacherLine'),
    lessonMarkAllWrap: document.getElementById('lessonMarkAllWrap'),
    lessonMarkAll: document.getElementById('lessonMarkAll'),
    lessonError: document.getElementById('lessonError'),
    lessonDeleteBtn: document.getElementById('lessonDeleteBtn'),
    lessonSubmitBtn: document.getElementById('lessonSubmitBtn'),

    adminModal: document.getElementById('adminModal'),
    adminForm: document.getElementById('adminForm'),
    adminModalEyebrow: document.getElementById('adminModalEyebrow'),
    adminModalTitle: document.getElementById('adminModalTitle'),
    adminModalSub: document.getElementById('adminModalSub'),
    adminFormFields: document.getElementById('adminFormFields'),
    adminFormError: document.getElementById('adminFormError'),
    adminDeleteBtn: document.getElementById('adminDeleteBtn'),
    adminSubmitBtn: document.getElementById('adminSubmitBtn')
  };

  /* ================================================================== */
  /* Вспомогательные функции                                             */
  /* ================================================================== */

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function icon(name, extraClass) {
    return '<svg class="icon' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  function capitalize(text) {
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
  }

  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '—';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  }

  function avatarClass(text) {
    let hash = 0;
    const value = String(text || '');
    for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
    return 'av-' + (hash % 6);
  }

  function avatarHtml(name, size) {
    return '<span class="avatar avatar--' + (size || 'sm') + ' ' + avatarClass(name) + '" aria-hidden="true">' + esc(initials(name)) + '</span>';
  }

  function shortPersonName(fullName) {
    const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length <= 1) return parts[0] || '';
    let result = parts[0];
    for (let i = 1; i < parts.length; i++) {
      result += ' ' + parts[i].charAt(0).toUpperCase() + '.';
    }
    return result;
  }

  function formatPosition(position) {
    const text = String(position || '').trim();
    const lower = text.toLowerCase();
    if (lower.indexOf('зав') === 0) return 'Заведующий кафедрой';
    if (!text) return 'Преподаватель';
    return capitalize(text);
  }

  function isHeadPosition(position) {
    return String(position || '').trim().toLowerCase().indexOf('зав') === 0;
  }

  function formatDayMonth(iso) {
    const date = J.parseISO(iso);
    return date.getDate() + ' ' + MONTHS_GEN[date.getMonth()];
  }

  function formatShortDate(iso) {
    const date = J.parseISO(iso);
    return String(date.getDate()).padStart(2, '0') + '.' + String(date.getMonth() + 1).padStart(2, '0');
  }

  function formatLessonLong(iso) {
    const date = J.parseISO(iso);
    return date.getDate() + ' ' + MONTHS_GEN[date.getMonth()] + ' ' + date.getFullYear();
  }

  function formatDateObjLong(date) {
    let text = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
    text = text.replace(/\s*г\.$/, '');
    return capitalize(text);
  }

  function formatWeekRange(dates) {
    const first = dates[0];
    const last = dates[dates.length - 1];
    const m1 = MONTHS_SHORT[first.getMonth()];
    const m2 = MONTHS_SHORT[last.getMonth()];
    if (first.getFullYear() !== last.getFullYear()) {
      return first.getDate() + ' ' + m1 + ' ' + first.getFullYear() + ' – ' + last.getDate() + ' ' + m2 + ' ' + last.getFullYear();
    }
    if (first.getMonth() !== last.getMonth()) {
      return first.getDate() + ' ' + m1 + ' – ' + last.getDate() + ' ' + m2 + ' ' + last.getFullYear();
    }
    return first.getDate() + '–' + last.getDate() + ' ' + m1 + ' ' + last.getFullYear();
  }

  function getAcademicPeriod(date) {
    const d = date || new Date();
    const year = d.getFullYear();
    const month = d.getMonth();
    let startYear = year;
    let semester;
    if (month >= 8) {
      semester = 'Осенний семестр';
    } else if (month === 0) {
      startYear = year - 1;
      semester = 'Зимняя сессия';
    } else if (month <= 6) {
      startYear = year - 1;
      semester = 'Весенний семестр';
    } else {
      startYear = year - 1;
      semester = 'Каникулы';
    }
    return {
      semester: semester,
      year: startYear + '/' + (startYear + 1),
      yearLabel: startYear + '/' + (startYear + 1) + ' учебный год'
    };
  }

  function todayISO() {
    return J.toISO(J.startOfDay(new Date()));
  }

  function avgText(value) {
    return value === null || value === undefined ? '—' : J.formatNumber(value, 1);
  }

  function attendanceClass(pct) {
    if (pct === null || pct === undefined) return 'empty';
    if (pct < 60) return 'bad';
    if (pct < 75) return 'warn';
    return 'good';
  }

  function attendanceText(pct) {
    return pct === null || pct === undefined ? '—' : pct + '%';
  }

  function riskBadge(risk) {
    if (risk === 'critical') return '<span class="badge badge--critical">Критично</span>';
    if (risk === 'risk') return '<span class="badge badge--risk">Внимание</span>';
    return '<span class="badge badge--ok">В норме</span>';
  }

  function typeMeta(type) {
    return DATA.LESSON_TYPES[type] || DATA.LESSON_TYPES.practice;
  }

  function chartFallbackHtml(items, maxValue, formatter) {
    const rows = items.map(function (item) {
      const value = item.value;
      const width = value === null || value === undefined ? 0 : Math.max(2, Math.round((value / Math.max(maxValue || 1, 0.01)) * 100));
      return (
        '<div class="chart-fallback__row">' +
          '<span class="chart-fallback__label">' + esc(item.label) + '</span>' +
          '<span class="chart-fallback__track"><span class="chart-fallback__fill" style="width:' + width + '%;background:' + esc(item.color || '#3b6db3') + '"></span></span>' +
          '<span class="chart-fallback__value">' + esc(formatter(value)) + '</span>' +
        '</div>'
      );
    }).join('');
    return '<div class="chart-fallback" role="img" aria-label="Средний балл по группам">' + rows + '</div>';
  }

  function updateStorageIndicator() {
    if (!els.headerStorage) return;
    els.headerStorage.textContent = serverOnline
      ? 'Сервер подключён · SQLite'
      : 'Нет связи с сервером';
    if (els.storageDot) els.storageDot.classList.toggle('status-dot--warn', !serverOnline);
  }

  function applyBootstrap(snapshot) {
    if (snapshot && snapshot.data) J.hydrateData(snapshot.data);
    if (snapshot && snapshot.state) state = snapshot.state;
    ui.adminUser = snapshot && snapshot.user ? snapshot.user : null;
    ui.adminLoggedIn = Boolean(ui.adminUser);
    serverOnline = true;
    bootstrapped = true;
    bootError = '';
    updateStorageIndicator();
  }

  async function refreshFromServer() {
    const snapshot = await API.bootstrap();
    applyBootstrap(snapshot);
    return snapshot;
  }

  function handleApiError(error, fallbackMessage) {
    if (error && error.status === 0) {
      serverOnline = false;
      updateStorageIndicator();
    }
    if (error && error.status === 401) {
      ui.adminLoggedIn = false;
      ui.adminUser = null;
      closeModal('adminModal', { restoreFocus: false });
      render();
      showToast('Сессия администратора истекла — войдите заново', 'warn');
      return;
    }
    showToast((error && error.message) || fallbackMessage || 'Ошибка запроса к серверу', 'warn');
  }

  function showToast(message, kind) {
    if (!els.toastRoot) return;
    const toast = document.createElement('div');
    toast.className = 'toast' + (kind === 'warn' ? ' toast--warn' : '');
    toast.setAttribute('role', 'status');
    toast.innerHTML = icon(kind === 'warn' ? 'alert' : 'check') + '<span>' + esc(message) + '</span>';
    els.toastRoot.appendChild(toast);
    window.setTimeout(function () {
      toast.classList.add('is-leaving');
      window.setTimeout(function () { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 240);
    }, 3000);
  }

  function pageFooterHtml() {
    return (
      '<footer class="page-footer">' +
        '<span>© ' + new Date().getFullYear() + ' Электронный журнал · демонстрационный проект</span>' +
        '<span>Данные хранятся в базе SQLite на сервере</span>' +
      '</footer>'
    );
  }

  function pageHeadHtml(section, title, description, asideHtml) {
    return (
      '<header class="page-head">' +
        '<div class="page-head__main">' +
          '<h1 class="page-title">' + esc(title) + '</h1>' +
          (description ? '<p class="page-head__desc">' + esc(description) + '</p>' : '') +
        '</div>' +
        (asideHtml ? '<div class="page-head__aside">' + asideHtml + '</div>' : '') +
      '</header>'
    );
  }

  /* ================================================================== */
  /* Маршрутизация                                                       */
  /* ================================================================== */

  function parseHash() {
    let raw = location.hash.replace(/^#\/?/, '');
    try { raw = decodeURIComponent(raw); } catch (error) { /* оставляем как есть */ }
    const parts = raw.split('/').filter(Boolean);
    const first = parts[0] === 'overview' ? 'journal' : parts[0];
    return {
      page: PAGES.indexOf(first) !== -1 ? first : 'journal',
      a: parts[1] || '',
      b: parts[2] || '',
      c: parts[3] || ''
    };
  }

  function normalizeRoute(route) {
    const result = { page: route.page, groupId: '', disciplineId: '', teacherId: 'all', tab: 'teachers', adminTab: 'schedule' };

    if (result.page === 'journal') {
      let group = J.getGroup(route.a) || DATA.GROUPS[0];
      if (!group) return result;
      let allowed = J.getDisciplinesForGroup(group.id);
      if (!allowed.length) {
        const fallback = DATA.GROUPS.find(function (item) { return J.getDisciplinesForGroup(item.id).length > 0; });
        if (fallback) {
          group = fallback;
          allowed = J.getDisciplinesForGroup(group.id);
        }
      }
      let discipline = J.getDiscipline(route.b);
      if (!discipline || allowed.indexOf(discipline) === -1) discipline = allowed[0];
      result.groupId = group.id;
      result.disciplineId = discipline ? discipline.id : '';
      const teacherIds = J.getDisciplineTeacherIds(discipline);
      result.teacherId = teacherIds.indexOf(route.c) !== -1 ? route.c : 'all';
    } else if (result.page === 'schedule') {
      const group = J.getGroup(route.a) || DATA.GROUPS[0];
      result.groupId = group ? group.id : '';
      result.teacherId = route.b && (route.b === 'all' || J.getTeacher(route.b)) ? route.b : 'all';
    } else if (result.page === 'analytics') {
      result.groupId = route.a === 'all' || J.getGroup(route.a) ? (route.a || 'all') : 'all';
      const discipline = J.getDiscipline(route.b);
      const groupAllowed = result.groupId === 'all'
        ? Boolean(discipline)
        : Boolean(discipline && J.getDisciplinesForGroup(result.groupId).indexOf(discipline) !== -1);
      result.disciplineId = discipline && groupAllowed ? discipline.id : 'all';
      if (result.disciplineId !== 'all') {
        const teacherIds = J.getDisciplineTeacherIds(J.getDiscipline(result.disciplineId));
        result.teacherId = route.c && teacherIds.indexOf(route.c) !== -1 ? route.c : 'all';
      } else {
        result.teacherId = route.c && J.getTeacher(route.c) ? route.c : 'all';
      }
    } else if (result.page === 'directory') {
      result.tab = route.a === 'groups' ? 'groups' : 'teachers';
    } else if (result.page === 'admin') {
      result.adminTab = ADMIN_SECTIONS.indexOf(route.a) !== -1 ? route.a : 'schedule';
    }
    return result;
  }

  function applyRoute(route, options) {
    const opts = options || {};
    const pageChanged = ui.route.page !== route.page;
    ui.route = route;
    render();
    if ((opts.initial || pageChanged) && window.scrollY > 0) {
      window.scrollTo(0, 0);
    }
  }

  function handleRouteChange() {
    const savedSearch = ui.teacherSearch;
    const savedDept = ui.teacherDept;
    const route = normalizeRoute(parseHash());
    ui.teacherSearch = savedSearch;
    ui.teacherDept = savedDept;
    if (route.page === 'analytics') {
      refreshFromServer()
        .then(function () { applyRoute(route); })
        .catch(function () { applyRoute(route); });
      return;
    }
    applyRoute(route);
  }

  function updateNav(page) {
    document.querySelectorAll('.topnav__item').forEach(function (link) {
      const active = link.getAttribute('data-nav') === page;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  /* ================================================================== */
  /* Страница «Журнал»                                                   */
  /* ================================================================== */

  function markCellInner(grade, marks) {
    const items = [];
    if (grade) items.push('<span class="grade grade--' + grade + '">' + grade + '</span>');
    marks.forEach(function (mark) {
      if (mark && MARK_META[mark]) {
        items.push('<span class="mark-chip mark-chip--' + mark + '">' + MARK_META[mark].code + '</span>');
      }
    });
    if (!items.length) return '<span class="cell-empty">—</span>';
    /* Пробелы между спанами нужны, чтобы текст ячейки читался как «5 + +». */
    return '<span class="cell-main">' + items.join(' ') + '</span>';
  }

  function markCellHtml(lesson, student, record) {
    const grade = record && [2, 3, 4, 5].indexOf(record.grade) !== -1 ? record.grade : null;
    const marks = J.getMarks(record);
    const hasMarks = marks.some(Boolean);
    const type = typeMeta(lesson.type);
    const visibleParts = [];
    if (grade) visibleParts.push(String(grade));
    marks.forEach(function (mark) {
      if (mark && MARK_META[mark]) visibleParts.push(MARK_META[mark].code);
    });
    const visible = visibleParts.join(' ');
    let aria = student.name + ', ' + formatLessonLong(lesson.date) + ', ' + type.label.toLowerCase() + ': ' + (visible || 'нет отметки');
    const markDescriptions = marks.map(function (mark, index) {
      return mark && MARK_META[mark] ? (index === 0 ? '1-й час: ' : '2-й час: ') + MARK_META[mark].aria : null;
    }).filter(Boolean);
    if (markDescriptions.length) aria += ' (' + markDescriptions.join('; ') + ')';
    if (record && record.note) aria += ', комментарий: ' + record.note;
    const solo = !grade && hasMarks ? ' mark-cell--solo' : '';
    return (
      '<button type="button" class="mark-cell' + solo + '" data-mark-student="' + esc(student.id) + '" data-mark-lesson="' + esc(lesson.id) + '" aria-label="' + esc(aria) + '" title="' + esc(aria) + '">' +
        markCellInner(grade, marks) +
      '</button>'
    );
  }

  function journalLegendHtml() {
    return (
      '<div class="legend" aria-label="Обозначения в журнале">' +
        '<span class="legend__item"><span class="grade grade--5">5</span>отлично</span>' +
        '<span class="legend__item"><span class="grade grade--4">4</span>хорошо</span>' +
        '<span class="legend__item"><span class="grade grade--3">3</span>удовл.</span>' +
        '<span class="legend__item"><span class="grade grade--2">2</span>неудовл.</span>' +
        '<span class="legend__sep" aria-hidden="true"></span>' +
        '<span class="legend__item"><span class="legend__code legend__code--present">+</span>присутствовал</span>' +
        '<span class="legend__item"><span class="legend__code legend__code--absent">Н</span>неуважительная</span>' +
        '<span class="legend__item"><span class="legend__code legend__code--excused">У</span>уважительная</span>' +
        '<span class="legend__item"><span class="legend__code legend__code--late">О</span>опоздание</span>' +
      '</div>'
    );
  }

  function renderJournalTableHtml(group, discipline, lessons, stats) {
    let html = '<div class="sheet__scroll"><table class="journal-table">';

    /* Заголовок таблицы: студент, занятия, итоги */
    html += '<thead><tr><th class="col-student" scope="col">Студент</th>';
    lessons.forEach(function (lesson) {
      const type = typeMeta(lesson.type);
      const bell = J.getBell(lesson.pair, J.dayNumber(J.parseISO(lesson.date)));
      const topic = lesson.topic || 'Тема не указана';
      const lessonGroups = J.getLessonGroupIds(lesson).map(function (id) { return J.getGroup(id); }).filter(Boolean);
      const streamText = lessonGroups.length > 1 ? lessonGroups.map(function (g) { return g.code; }).join(', ') : '';
      const lessonTeacher = J.getTeacher(lesson.teacherId);
      html +=
        '<th class="col-lesson" scope="col">' +
          '<div class="lesson-head" title="' + esc((lessonTeacher ? lessonTeacher.name + ' · ' : '') + (streamText ? 'поток: ' + streamText : '')) + '">' +
            '<div class="lesson-head__top">' +
              '<span class="lesson-date">' + formatShortDate(lesson.date) + '</span>' +
              '<button type="button" class="lesson-edit" data-edit-lesson="' + esc(lesson.id) + '" aria-label="Изменить занятие ' + esc(formatLessonLong(lesson.date)) + '" title="Изменить занятие">' + icon('edit') + '</button>' +
            '</div>' +
            '<span class="lesson-type"><span class="type-dot ' + type.dotClass + '"></span>' + type.short + '</span>' +
            '<span class="lesson-time">' + J.getPairRoman(lesson.pair) + ' пара · ' + (bell ? bell.start : '—') + '</span>' +
            (streamText ? '<span class="lesson-stream">поток: ' + esc(streamText) + '</span>' : '') +
            '<span class="lesson-topic" title="' + esc(topic) + '">' + esc(topic) + '</span>' +
          '</div>' +
        '</th>';
    });
    html += '<th class="col-avg" scope="col">Ср. балл</th><th class="col-att" scope="col">Посещ.</th></tr></thead>';

    /* Строки студентов */
    html += '<tbody>';
    group.students.forEach(function (student) {
      const studentStats = J.getStudentStats(state, student.id, lessons);
      html += '<tr>';
      html +=
        '<th class="col-student" scope="row">' +
          '<div class="student-cell">' + avatarHtml(student.name, 'sm') +
            '<div class="student-cell__body">' +
              '<div class="student-name">' + esc(student.name) + '</div>' +
              (student.starosta ? '<span class="student-role">Староста</span>' : '') +
            '</div>' +
          '</div>' +
        '</th>';
      lessons.forEach(function (lesson) {
        const record = J.getRecord(state, lesson.id, student.id);
        html += '<td><div class="cell-wrap">' + markCellHtml(lesson, student, record) + '</div></td>';
      });
      const aClass = attendanceClass(studentStats.attendancePct);
      html += '<td class="col-avg"><span class="avg-value' + (studentStats.avgGrade === null ? ' avg-value--empty' : '') + '">' + avgText(studentStats.avgGrade) + '</span></td>';
      html += '<td class="col-att"><span class="att-value' + (aClass === 'empty' ? ' att-value--empty' : ' att-value--' + aClass) + '">' + attendanceText(studentStats.attendancePct) + '</span></td>';
      html += '</tr>';
    });
    html += '</tbody>';

    /* Итоги по занятиям */
    html += '<tfoot><tr><th class="col-student" scope="row">Итого по занятию</th>';
    lessons.forEach(function (lesson) {
      const lessonStats = J.getLessonStats(state, lesson, group.students);
      html +=
        '<td>' +
          '<span class="total-avg' + (lessonStats.avgGrade === null ? ' total-avg--empty' : '') + '">' + avgText(lessonStats.avgGrade) + '</span>' +
          '<span class="total-att">явка <strong>' + lessonStats.attended + '</strong> / ' + lessonStats.total + '</span>' +
        '</td>';
    });
    html += '<td class="col-avg"><span class="total-avg' + (stats.avgGrade === null ? ' total-avg--empty' : '') + '">' + avgText(stats.avgGrade) + '</span></td>';
    html += '<td class="col-att"><span class="total-avg">' + attendanceText(stats.attendancePct) + '</span><span class="total-att">за журнал</span></td>';
    html += '</tr></tfoot></table></div>';

    html +=
      '<div class="sheet__foot">' +
        journalLegendHtml() +
        '<span class="sheet__hint">Две отметки в ячейке — посещение 1-го и 2-го часа пары</span>' +
      '</div>';

    return html;
  }

  function renderJournalHtml() {
    const group = J.getGroup(ui.route.groupId) || DATA.GROUPS[0] || null;
    const discipline = J.getDiscipline(ui.route.disciplineId) || (group ? J.getDisciplinesForGroup(group.id)[0] : null) || null;
    if (!group || !discipline) {
      return (
        pageHeadHtml('Журнал', 'Журнал', 'Занятия, оценки и посещаемость.', '') +
        '<section class="sheet"><div class="empty"><p class="empty__title">Журнал пока пуст</p><p class="empty__text">Добавьте группы и дисциплины в админ-панели, чтобы начать вести журнал.</p><a class="btn btn--primary" href="#admin">Перейти в админ-панель</a></div></section>' +
        pageFooterHtml()
      );
    }
    const disciplineTeachers = J.getDisciplineTeachers(discipline);
    const selectedTeacherId = disciplineTeachers.some(function (t) { return t.id === ui.route.teacherId; })
      ? ui.route.teacherId
      : 'all';
    const allLessons = J.getLessonsFor(group.id, discipline.id, state);
    const lessons = selectedTeacherId === 'all'
      ? allLessons
      : allLessons.filter(function (lesson) { return lesson.teacherId === selectedTeacherId; });
    const stats = J.getJournalStats(state, group.id, discipline.id, selectedTeacherId);
    const allowedDisciplines = J.getDisciplinesForGroup(group.id);
    const teacherNames = disciplineTeachers.length
      ? disciplineTeachers.map(function (t) { return t.name; }).join(', ')
      : 'Преподаватель не указан';

    const journalGroups = DATA.GROUPS.filter(function (item) { return J.getDisciplinesForGroup(item.id).length > 0; });
    const groupOptions = journalGroups.map(function (item) {
      return '<option value="' + item.id + '"' + (item.id === group.id ? ' selected' : '') + '>' + item.code + ' · ' + esc(item.programName) + '</option>';
    }).join('');

    const disciplineOptions = allowedDisciplines.map(function (item) {
      return '<option value="' + item.id + '"' + (item.id === discipline.id ? ' selected' : '') + '>' + esc(item.name) + '</option>';
    }).join('');

    const teacherOptions = '<option value="all"' + (selectedTeacherId === 'all' ? ' selected' : '') + '>Все преподаватели</option>' +
      disciplineTeachers.map(function (t) {
        return '<option value="' + esc(t.id) + '"' + (t.id === selectedTeacherId ? ' selected' : '') + '>' + esc(t.name) + '</option>';
      }).join('');

    const headAside =
      '<button type="button" class="btn btn--outline" id="exportCsvBtn"' + (lessons.length ? '' : ' disabled') + '>' + icon('download') + 'Скачать CSV</button>' +
      '<button type="button" class="btn btn--primary" id="addLessonBtn">' + icon('plus') + 'Добавить занятие</button>';

    const toolbar =
      '<div class="toolbar">' +
        '<div class="field field--group">' +
          '<label class="field__label" for="journalGroup">Группа</label>' +
          '<div class="select-wrap"><select class="input" id="journalGroup">' + groupOptions + '</select></div>' +
        '</div>' +
        '<div class="field field--disc">' +
          '<label class="field__label" for="journalDiscipline">Дисциплина</label>' +
          '<div class="select-wrap"><select class="input" id="journalDiscipline">' + disciplineOptions + '</select></div>' +
        '</div>' +
        '<div class="field field--teacher">' +
          '<label class="field__label" for="journalTeacher">Преподаватель</label>' +
          '<div class="select-wrap"><select class="input" id="journalTeacher">' + teacherOptions + '</select></div>' +
        '</div>' +
        '<div class="journal-teacher">' +
          '<div class="journal-teacher__label">Преподаватели дисциплины</div>' +
          '<div class="journal-teacher__name" title="' + esc(teacherNames) + '">' + esc(teacherNames) + '</div>' +
          '<div class="journal-teacher__meta">' + esc(discipline.control) + '</div>' +
        '</div>' +
      '</div>';

    const riskClass = stats.riskCount === 0 ? 'stat-ok' : (stats.criticalCount > 0 ? 'stat-bad' : 'stat-warn');
    const sheetStats =
      '<div class="sheet__stats">' +
        '<span>Средний балл <strong>' + avgText(stats.avgGrade) + '</strong></span>' +
        '<span>Посещаемость <strong>' + attendanceText(stats.attendancePct) + '</strong></span>' +
        '<span>В зоне риска <strong class="' + riskClass + '">' + stats.riskCount + ' из ' + stats.studentsCount + '</strong></span>' +
      '</div>';

    let sheetBody;
    if (lessons.length) {
      sheetBody = renderJournalTableHtml(group, discipline, lessons, stats);
    } else {
      sheetBody =
        '<div class="empty" style="padding:52px 20px">' +
          '<p class="empty__title">В журнале ещё нет занятий</p>' +
          '<p class="empty__text">Добавьте первое занятие по дисциплине «' + esc(discipline.name) + '» — и журнал группы ' + group.code + ' появится здесь.</p>' +
          '<button type="button" class="btn btn--primary" id="addLessonEmptyBtn">' + icon('plus') + 'Добавить первое занятие</button>' +
        '</div>';
    }

    const sheet =
      '<section class="sheet tone-' + discipline.color + '" aria-labelledby="sheetTitle">' +
        '<div class="sheet__top">' +
          '<div class="sheet__title" id="sheetTitle">' +
            '<span class="sheet__color"></span>' +
            '<span class="sheet__name">' + esc(discipline.name) + '</span>' +
            '<span class="sheet__sub">группа ' + group.code + ' · ' + group.course + ' курс · ' + group.students.length + ' ' + J.plural(group.students.length, 'студент', 'студента', 'студентов') + ' · ' + lessons.length + ' ' + J.plural(lessons.length, 'занятие', 'занятия', 'занятий') + '</span>' +
          '</div>' +
          sheetStats +
        '</div>' +
        sheetBody +
      '</section>';

    return (
      pageHeadHtml('Журнал', 'Журнал', 'Занятия, оценки и посещаемость. Изменения сразу сохраняются на сервере.', headAside) +
      toolbar +
      sheet +
      pageFooterHtml()
    );
  }

  function bindJournalEvents() {
    const groupSelect = document.getElementById('journalGroup');
    const disciplineSelect = document.getElementById('journalDiscipline');
    const teacherSelect = document.getElementById('journalTeacher');
    const addBtn = document.getElementById('addLessonBtn');
    const addEmptyBtn = document.getElementById('addLessonEmptyBtn');
    const exportBtn = document.getElementById('exportCsvBtn');

    if (groupSelect) {
      groupSelect.addEventListener('change', function () {
        const nextGroup = J.getGroup(groupSelect.value);
        if (!nextGroup) return;
        const allowed = J.getDisciplinesForGroup(nextGroup.id);
        if (!allowed.length) {
          showToast('У группы пока нет дисциплин. Назначьте их в админ-панели.', 'warn');
          render();
          return;
        }
        let nextDiscipline = J.getDiscipline(ui.route.disciplineId);
        if (!nextDiscipline || allowed.indexOf(nextDiscipline) === -1) nextDiscipline = allowed[0];
        const nextHash = '#journal/' + nextGroup.id + '/' + nextDiscipline.id;
        if (location.hash === nextHash) handleRouteChange();
        else location.hash = nextHash;
      });
    }

    if (disciplineSelect) {
      disciplineSelect.addEventListener('change', function () {
        const nextHash = '#journal/' + ui.route.groupId + '/' + disciplineSelect.value;
        if (location.hash === nextHash) handleRouteChange();
        else location.hash = nextHash;
      });
    }

    if (teacherSelect) {
      teacherSelect.addEventListener('change', function () {
        const nextHash = '#journal/' + ui.route.groupId + '/' + ui.route.disciplineId + '/' + teacherSelect.value;
        if (location.hash === nextHash) handleRouteChange();
        else location.hash = nextHash;
      });
    }

    if (addBtn) addBtn.addEventListener('click', function () { openLessonModal('add', null, addBtn); });
    if (addEmptyBtn) addEmptyBtn.addEventListener('click', function () { openLessonModal('add', null, addEmptyBtn); });
    if (exportBtn) exportBtn.addEventListener('click', exportCsv);

    const tbody = els.page.querySelector('.journal-table tbody');
    if (tbody) {
      tbody.addEventListener('click', function (event) {
        const cell = event.target.closest('[data-mark-student]');
        if (!cell) return;
        openMarkModal(cell.getAttribute('data-mark-student'), cell.getAttribute('data-mark-lesson'), cell);
      });
    }

    els.page.querySelectorAll('[data-edit-lesson]').forEach(function (button) {
      button.addEventListener('click', function () {
        openLessonModal('edit', button.getAttribute('data-edit-lesson'), button);
      });
    });
  }

  /* ================================================================== */
  /* Страница «Расписание»                                               */
  /* ================================================================== */

  function renderBellsListHtml() {
    return DATA.BELLS.map(function (bell, index) {
      const isLast = index === DATA.BELLS.length - 1;
      const breakText = isLast
        ? 'конец занятий'
        : (bell.breakMinutes ? 'перерыв ' + bell.breakMinutes + ' мин' : '');
      return (
        '<div class="bell-row">' +
          '<span class="bell-num">' + bell.roman + '</span>' +
          '<div class="bell-info">' +
            '<span class="bell-time">' + bell.start + '–' + bell.end + '</span>' +
            (breakText ? '<span class="bell-break">' + breakText + '</span>' : '') +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderScheduleHtml() {
    const group = J.getGroup(ui.route.groupId) || DATA.GROUPS[0];
    if (!group) {
      return (
        pageHeadHtml('Расписание', 'Расписание занятий', '', '') +
        '<section class="sheet"><div class="empty"><p class="empty__title">Нет учебных групп</p><p class="empty__text">Добавьте группы в админ-панели.</p><a class="btn btn--primary" href="#admin">Перейти в админ-панель</a></div></section>' +
        pageFooterHtml()
      );
    }
    const today = new Date();
    const todayIso = todayISO();
    const weekDates = J.getWeekDates(today);
    const allSlots = DATA.SCHEDULE[group.id] || [];
    const slotTeacherIds = [];
    allSlots.forEach(function (slot) {
      if (slot.teacherId && slotTeacherIds.indexOf(slot.teacherId) === -1) slotTeacherIds.push(slot.teacherId);
    });
    const selectedTeacherId = ui.route.teacherId && slotTeacherIds.indexOf(ui.route.teacherId) !== -1
      ? ui.route.teacherId
      : 'all';
    const slots = selectedTeacherId === 'all'
      ? allSlots
      : allSlots.filter(function (slot) { return slot.teacherId === selectedTeacherId; });

    const groupOptions = DATA.GROUPS.map(function (item) {
      return '<option value="' + item.id + '"' + (item.id === group.id ? ' selected' : '') + '>' + item.code + ' · ' + esc(item.programName) + '</option>';
    }).join('');
    const teacherOptions = '<option value="all"' + (selectedTeacherId === 'all' ? ' selected' : '') + '>Все преподаватели</option>' +
      slotTeacherIds.map(function (id) {
        const teacher = J.getTeacher(id);
        return '<option value="' + esc(id) + '"' + (id === selectedTeacherId ? ' selected' : '') + '>' + esc(teacher ? teacher.name : id) + '</option>';
      }).join('');

    const typeLegend = Object.keys(DATA.LESSON_TYPES).map(function (key) {
      const type = DATA.LESSON_TYPES[key];
      return '<span class="type-legend__item"><span class="type-dot ' + type.dotClass + '"></span>' + type.label + '</span>';
    }).join('');

    /* --- Шапка таблицы --- */
    let headCells = '<th class="week-corner" scope="col">Пара</th>';
    DATA.DAYS.forEach(function (day, index) {
      const date = weekDates[index];
      const isToday = J.toISO(date) === todayIso;
      const dateLabel = date.getDate() + ' ' + MONTHS_SHORT[date.getMonth()] + (isToday ? ', сегодня' : '');
      const pairsCount = J.getDayPairs(day.id).length;
      headCells +=
        '<th scope="col" class="' + (isToday ? 'is-today' : '') + '" title="' + day.full + ' · пар: ' + pairsCount + '">' +
          '<div class="week-day"><span class="week-day__name">' + day.full + '</span><span class="week-day__date">' + dateLabel + '</span></div>' +
        '</th>';
    });

    /* --- Строки пар --- */
    let bodyRows = '';
    DATA.BELLS.forEach(function (bell) {
      bodyRows +=
        '<tr>' +
          '<th class="week-pair" scope="row">' +
            '<span class="week-pair__roman">' + bell.roman + ' пара</span>' +
            '<span class="week-pair__time">' + bell.start + '–' + bell.end + '</span>' +
            '<span class="week-pair__break">' + (bell.breakMinutes ? 'перерыв ' + bell.breakMinutes + ' мин' : 'конец занятий') + '</span>' +
          '</th>';
      DATA.DAYS.forEach(function (day, index) {
        const isToday = J.toISO(weekDates[index]) === todayIso;
        const isAvailable = J.getDayPairs(day.id).indexOf(bell.pair) !== -1;
        if (!isAvailable) {
          bodyRows += '<td class="week-cell week-cell--none' + (isToday ? ' is-today' : '') + '"><span class="week-none" aria-label="Пары нет">—</span></td>';
          return;
        }
        const cellEvents = slots.filter(function (slot) { return slot.day === day.id && slot.pair === bell.pair; });
        let cellHtml = '';
        cellEvents.forEach(function (slot) {
          const discipline = J.getDiscipline(slot.disciplineId);
          const teacher = J.getTeacher(slot.teacherId || (discipline ? discipline.teacherId : ''));
          const type = typeMeta(slot.type);
          const groupCodes = (slot.groupIds || []).map(function (id) {
            const item = J.getGroup(id);
            return item ? item.code : id;
          });
          cellHtml +=
            '<div class="event-card tone-' + discipline.color + '">' +
              '<div class="event-card__name">' + esc(discipline.shortName) + '</div>' +
              '<div class="event-card__meta">' + type.short + ' · ауд. ' + esc(slot.room) + '</div>' +
              '<div class="event-card__meta">' + esc(shortPersonName(teacher ? teacher.name : '')) + '</div>' +
              (groupCodes.length > 1 ? '<div class="event-card__meta">поток: ' + esc(groupCodes.join(', ')) + '</div>' : '') +
            '</div>';
        });
        bodyRows += '<td class="week-cell' + (isToday ? ' is-today' : '') + '">' + cellHtml + '</td>';
      });
      bodyRows += '</tr>';
    });

    const weekCard =
      '<section class="card week-card" aria-label="Расписание группы ' + group.code + ' на неделю">' +
        '<div class="week-scroll">' +
          '<table class="week-table">' +
            '<thead><tr>' + headCells + '</tr></thead>' +
            '<tbody>' + bodyRows + '</tbody>' +
          '</table>' +
        '</div>' +
      '</section>';

    const bellsCard =
      '<section class="card bells-card" aria-labelledby="bellsTitle">' +
        '<div class="card__head">' +
          '<div><h2 class="card__title" id="bellsTitle">Звонки</h2></div>' +
        '</div>' +
        '<div class="card__body">' +
          '<div class="bell-list bell-list--all">' + renderBellsListHtml() + '</div>' +
        '</div>' +
      '</section>';

    const toolbar =
      '<div class="schedule-toolbar">' +
        '<div class="field field--group">' +
          '<label class="field__label" for="scheduleGroup">Группа</label>' +
          '<div class="select-wrap"><select class="input" id="scheduleGroup">' + groupOptions + '</select></div>' +
        '</div>' +
        '<div class="field field--group">' +
          '<label class="field__label" for="scheduleTeacher">Преподаватель</label>' +
          '<div class="select-wrap"><select class="input" id="scheduleTeacher">' + teacherOptions + '</select></div>' +
        '</div>' +
        '<div class="type-legend" aria-label="Типы занятий">' + typeLegend + '</div>' +
      '</div>';

    return (
      pageHeadHtml('Расписание', 'Расписание занятий', '', '<span class="page-note page-note--top">' + esc(formatWeekRange(weekDates)) + '</span>') +
      toolbar +
      '<div class="schedule-layout">' +
        weekCard +
        bellsCard +
      '</div>' +
      pageFooterHtml()
    );
  }

  function bindScheduleEvents() {
    const groupSelect = document.getElementById('scheduleGroup');
    const teacherSelect = document.getElementById('scheduleTeacher');
    if (groupSelect) {
      groupSelect.addEventListener('change', function () {
        const nextHash = '#schedule/' + groupSelect.value;
        if (location.hash === nextHash) handleRouteChange();
        else location.hash = nextHash;
      });
    }
    if (teacherSelect) {
      teacherSelect.addEventListener('change', function () {
        const nextHash = '#schedule/' + ui.route.groupId + '/' + teacherSelect.value;
        if (location.hash === nextHash) handleRouteChange();
        else location.hash = nextHash;
      });
    }
  }

  /* ================================================================== */
  /* Страница «Итоги» — сводная ведомость                                */
  /* ================================================================== */

  function renderAnalyticsHtml() {
    const groupId = ui.route.groupId;
    const disciplineId = ui.route.disciplineId || 'all';
    const teacherId = ui.route.teacherId || 'all';
    const group = groupId === 'all' ? null : J.getGroup(groupId);
    const discipline = disciplineId !== 'all' ? J.getDiscipline(disciplineId) : null;
    const teacher = teacherId !== 'all' ? J.getTeacher(teacherId) : null;
    const summary = J.getScopeSummary(state, groupId, disciplineId, teacherId);
    const hasChart = typeof window.Chart !== 'undefined';

    const severity = { critical: 0, risk: 1, ok: 2 };
    const groupOrder = {};
    DATA.GROUPS.forEach(function (item, index) { groupOrder[item.id] = index; });

    const allRows = J.getStudentAnalytics(state, groupId, disciplineId, teacherId).slice().sort(function (a, b) {
      return (
        severity[a.risk] - severity[b.risk] ||
        groupOrder[a.group.id] - groupOrder[b.group.id] ||
        a.student.name.localeCompare(b.student.name, 'ru')
      );
    });
    const shownRows = ui.analyticsOnlyRisk ? allRows.filter(function (row) { return row.risk !== 'ok'; }) : allRows;

    const groupOptions = '<option value="all"' + (groupId === 'all' ? ' selected' : '') + '>Все группы</option>' +
      DATA.GROUPS.map(function (item) {
        return '<option value="' + item.id + '"' + (item.id === groupId ? ' selected' : '') + '>' + item.code + ' · ' + esc(item.programName) + '</option>';
      }).join('');

    const allowedDisciplines = group
      ? J.getDisciplinesForGroup(group.id)
      : DATA.DISCIPLINES.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
    const disciplineOptions = '<option value="all"' + (disciplineId === 'all' ? ' selected' : '') + '>Все дисциплины</option>' +
      allowedDisciplines.map(function (item) {
        return '<option value="' + item.id + '"' + (item.id === disciplineId ? ' selected' : '') + '>' + esc(item.name) + '</option>';
      }).join('');

    const allowedTeachers = discipline
      ? J.getDisciplineTeachers(discipline)
      : DATA.TEACHERS.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
    const teacherOptions = '<option value="all"' + (teacherId === 'all' ? ' selected' : '') + '>Все преподаватели</option>' +
      allowedTeachers.map(function (item) {
        return '<option value="' + item.id + '"' + (item.id === teacherId ? ' selected' : '') + '>' + esc(item.name) + '</option>';
      }).join('');

    const disciplineCount = discipline
      ? 1
      : (group ? J.getDisciplinesForGroup(group.id).length : DATA.DISCIPLINES.length);

    const reportHead =
      '<div class="report-head">' +
        '<div class="report-filters">' +
          '<div class="field field--group">' +
            '<label class="field__label" for="analyticsGroup">Группа</label>' +
            '<div class="select-wrap"><select class="input" id="analyticsGroup">' + groupOptions + '</select></div>' +
          '</div>' +
          '<div class="field field--disc">' +
            '<label class="field__label" for="analyticsDiscipline">Дисциплина</label>' +
            '<div class="select-wrap"><select class="input" id="analyticsDiscipline">' + disciplineOptions + '</select></div>' +
          '</div>' +
          '<div class="field field--teacher">' +
            '<label class="field__label" for="analyticsTeacher">Преподаватель</label>' +
            '<div class="select-wrap"><select class="input" id="analyticsTeacher">' + teacherOptions + '</select></div>' +
          '</div>' +
        '</div>' +
        '<dl class="report-summary">' +
          '<div><dt>Средний балл</dt><dd>' + avgText(summary.avgGrade) + '</dd></div>' +
          '<div><dt>Посещаемость</dt><dd>' + attendanceText(summary.attendancePct) + '</dd></div>' +
          '<div><dt>В зоне риска</dt><dd>' + summary.riskCount + ' <small>из ' + summary.studentsCount + '</small></dd></div>' +
          '<div><dt>Выставлено оценок</dt><dd>' + summary.gradeCount + '</dd></div>' +
        '</dl>' +
      '</div>';

    /* --- Один график: средний балл по группам --- */
    const colorMap = { 'pi-24': '#3b6db3', 'ee-24': '#c08a2e', 'mt-24': '#b85a6a', 'ek-24': '#3c8d80' };
    const groupItems = summary.groupSummaries.map(function (item) {
      return { label: item.group.code, value: item.avgGrade, color: colorMap[item.group.id] || '#3b6db3' };
    });
    const hasGroupGrades = groupItems.some(function (item) { return item.value !== null; });
    const maxGroupAvg = groupItems.reduce(function (max, item) { return Math.max(max, item.value || 0); }, 0);
    const barAria = groupItems.map(function (item) { return item.label + ' — ' + avgText(item.value); }).join(', ');

    const chartHtml = hasGroupGrades
      ? (hasChart
          ? '<div class="chart-box"><canvas id="groupsChart" role="img" aria-label="Столбчатая диаграмма среднего балла по группам: ' + esc(barAria) + '"></canvas></div>'
          : chartFallbackHtml(groupItems, Math.max(maxGroupAvg, 1), function (value) { return avgText(value); }))
      : '<div class="empty"><p class="empty__title">Недостаточно данных</p><p class="empty__text">Пока не выставлено ни одной оценки.</p></div>';

    /* --- Распределение оценок в виде типографской ведомости --- */
    const dist = summary.distribution;
    const distMax = Math.max(dist[5], dist[4], dist[3], dist[2], 1);
    const tallyItems = [
      { mark: 5, label: 'отлично', value: dist[5] },
      { mark: 4, label: 'хорошо', value: dist[4] },
      { mark: 3, label: 'удовлетворительно', value: dist[3] },
      { mark: 2, label: 'неудовлетворительно', value: dist[2] }
    ];
    const tallyHtml = tallyItems.map(function (item) {
      const width = item.value > 0 ? Math.max(2, Math.round((item.value / distMax) * 100)) : 0;
      return (
        '<li class="grade-tally__row grade-tally__row--' + item.mark + '">' +
          '<span class="grade-tally__mark">' + item.mark + '</span>' +
          '<span class="grade-tally__label">' + item.label + '</span>' +
          '<span class="grade-tally__track"><span class="grade-tally__fill" style="width:' + width + '%"></span></span>' +
          '<span class="grade-tally__value">' + item.value + '</span>' +
        '</li>'
      );
    }).join('');

    const chartScopeParts = [];
    if (discipline) chartScopeParts.push('дисциплина «' + discipline.name + '»');
    if (teacher) chartScopeParts.push('преподаватель ' + shortPersonName(teacher.name));
    const chartTitle = 'Средний балл по группам' + (chartScopeParts.length ? ' · ' + chartScopeParts.join(' · ') : '');

    const overviewHtml =
      '<div class="report-overview">' +
        '<div class="report-chart">' +
          '<div class="report-section-title">' + esc(chartTitle) + '</div>' +
          chartHtml +
        '</div>' +
        '<div class="report-side">' +
          '<div class="report-section-title">Распределение оценок</div>' +
          '<ul class="grade-tally">' + tallyHtml + '</ul>' +
          '<p class="report-rule"><strong>Как считается риск.</strong> В зоне риска: посещаемость ниже 75%, средний балл ниже 3,5 или 2 и более неуважительных пропуска. Критично: посещаемость ниже 60%, средний балл ниже 3,0 или 4 и более пропуска.</p>' +
        '</div>' +
      '</div>';

    /* --- Таблица студентов --- */
    const statusLabels = { critical: 'Критично', risk: 'Внимание', ok: 'В норме' };
    let tableHtml;
    if (shownRows.length) {
      const bodyRows = shownRows.map(function (row, index) {
        const stats = row.stats;
        const aClass = attendanceClass(stats.attendancePct);
        const reason = row.risk !== 'ok' && row.reasons.length
          ? '<div class="report-table__reason">' + esc(capitalize(row.reasons.join('; '))) + '</div>'
          : '';
        return (
          '<tr class="report-row report-row--' + row.risk + '">' +
            '<td class="report-table__num">' + (index + 1) + '</td>' +
            '<td><div class="report-table__student">' + esc(row.student.name) + '</div>' + reason + '</td>' +
            '<td class="nowrap">' + row.group.code + '</td>' +
            '<td class="report-table__num-cell">' + avgText(stats.avgGrade) + '</td>' +
            '<td class="report-table__num-cell report-table__att report-table__att--' + aClass + '">' + attendanceText(stats.attendancePct) + '</td>' +
            '<td class="report-table__num-cell" title="Неуважительные / уважительные пропуски в учебных часах">' + stats.unexcused + ' / ' + stats.excused + '</td>' +
            '<td><span class="status-text status-text--' + row.risk + '">' + statusLabels[row.risk] + '</span></td>' +
          '</tr>'
        );
      }).join('');

      tableHtml =
        '<div class="table-scroll">' +
          '<table class="report-table">' +
            '<thead><tr><th>№</th><th>Студент</th><th>Группа</th><th>Ср. балл</th><th>Посещаемость</th><th>Пропуски Н / У, ч</th><th>Статус</th></tr></thead>' +
            '<tbody>' + bodyRows + '</tbody>' +
          '</table>' +
        '</div>';
    } else {
      const filtersApplied = disciplineId !== 'all' || teacherId !== 'all';
      tableHtml =
        '<div class="empty">' +
          '<p class="empty__title">' + (ui.analyticsOnlyRisk ? 'В зоне риска никого нет' : (filtersApplied ? 'Нет данных по выбранным фильтрам' : 'Студентов пока нет')) + '</p>' +
          '<p class="empty__text">' + (ui.analyticsOnlyRisk ? 'У всех студентов достаточная посещаемость и средний балл не ниже 3,5.' : (filtersApplied ? 'Измените группу, дисциплину или преподавателя.' : 'Добавьте студентов и занятия, чтобы увидеть ведомость.')) + '</p>' +
        '</div>';
    }

    const toolsHtml =
      '<div class="report-tools">' +
        '<div class="report-tools__title">Студенты <span>' + shownRows.length + ' из ' + allRows.length + '</span></div>' +
        '<label class="check-inline"><input type="checkbox" id="onlyRiskToggle"' + (ui.analyticsOnlyRisk ? ' checked' : '') + '><span>Только требующие внимания</span></label>' +
      '</div>';

    const reportSheet =
      '<section class="sheet report" aria-label="Сводная ведомость">' +
        reportHead +
        overviewHtml +
        toolsHtml +
        tableHtml +
      '</section>';

    const scopeParts = [group ? 'Группа ' + group.code : 'Все группы'];
    if (discipline) scopeParts.push('дисциплина «' + discipline.name + '»');
    if (teacher) scopeParts.push('преподаватель ' + shortPersonName(teacher.name));
    const scopeNote = scopeParts.join(' · ');
    return (
      pageHeadHtml('Итоги', 'Сводная ведомость', 'Успеваемость и посещаемость студентов. Фильтры ниже позволяют смотреть те же данные, что и в журнале.', '') +
      '<p class="page-note">' + esc(scopeNote) + ' · ' + disciplineCount + ' ' + J.plural(disciplineCount, 'дисциплина', 'дисциплины', 'дисциплин') + '</p>' +
      reportSheet +
      pageFooterHtml()
    );
  }

  function destroyCharts() {
    chartInstances.forEach(function (chart) {
      try { chart.destroy(); } catch (error) { /* уже уничтожен */ }
    });
    chartInstances = [];
  }

  function initAnalyticsCharts() {
    if (typeof window.Chart === 'undefined') return;

    Chart.defaults.font.family = "'Golos Text', 'Segoe UI', Arial, sans-serif";
    Chart.defaults.font.size = 11.5;
    Chart.defaults.color = '#566275';

    const summary = J.getScopeSummary(
      state,
      ui.route.groupId,
      ui.route.disciplineId || 'all',
      ui.route.teacherId || 'all'
    );
    const groupsCanvas = document.getElementById('groupsChart');
    if (!groupsCanvas) return;

    const labels = [];
    const values = [];
    const colors = [];
    const colorMap = { 'pi-24': '#3b6db3', 'ee-24': '#c08a2e', 'mt-24': '#b85a6a', 'ek-24': '#3c8d80' };
    summary.groupSummaries.forEach(function (item) {
      labels.push(item.group.code);
      values.push(item.avgGrade === null ? null : Number(item.avgGrade.toFixed(2)));
      colors.push(colorMap[item.group.id] || '#3b6db3');
    });

    const valueLabelsPlugin = {
      id: 'valueLabels',
      afterDatasetsDraw: function (chart) {
        const ctx = chart.ctx;
        const meta = chart.getDatasetMeta(0);
        const data = chart.data.datasets[0].data;
        ctx.save();
        ctx.font = "700 14px 'PT Serif', Georgia, serif";
        ctx.fillStyle = '#1c2430';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        meta.data.forEach(function (element, index) {
          const value = data[index];
          if (value === null || value === undefined) return;
          ctx.fillText(J.formatNumber(value, 1), element.x, element.y - 8);
        });
        ctx.restore();
      }
    };

    const chart = new Chart(groupsCanvas, {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [{
          label: 'Средний балл',
          data: values,
          backgroundColor: colors,
          hoverBackgroundColor: colors,
          borderRadius: 0,
          borderSkipped: false,
          barThickness: 34,
          maxBarThickness: 44
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 22, right: 4, bottom: 0, left: 0 } },
        scales: {
          y: {
            min: 2.5,
            max: 5,
            ticks: { stepSize: 0.5, callback: function (value) { return J.formatNumber(value, 1); }, color: '#566275', font: { size: 10.5 } },
            grid: { color: '#e4e0d7', drawTicks: false },
            border: { display: false }
          },
          x: {
            grid: { display: false },
            border: { color: '#b8b1a3' },
            ticks: { color: '#1c2430', font: { size: 12, weight: '600' } }
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#10233f',
            padding: 9,
            cornerRadius: 2,
            callbacks: {
              label: function (context) {
                return ' Средний балл: ' + avgText(context.parsed.y);
              }
            }
          }
        }
      },
      plugins: [valueLabelsPlugin]
    });
    chartInstances.push(chart);
  }

  function analyticsHash(groupId, disciplineId, teacherId) {
    return '#analytics/' + (groupId || 'all') + '/' + (disciplineId || 'all') + '/' + (teacherId || 'all');
  }

  function navigateAnalytics(groupId, disciplineId, teacherId) {
    const nextHash = analyticsHash(groupId, disciplineId, teacherId);
    if (location.hash === nextHash) handleRouteChange();
    else location.hash = nextHash;
  }

  function bindAnalyticsEvents() {
    const groupSelect = document.getElementById('analyticsGroup');
    const disciplineSelect = document.getElementById('analyticsDiscipline');
    const teacherSelect = document.getElementById('analyticsTeacher');

    function validTeacherForDiscipline(disciplineId, teacherId) {
      if (!teacherId || teacherId === 'all') return 'all';
      if (disciplineId === 'all') return J.getTeacher(teacherId) ? teacherId : 'all';
      return J.getDisciplineTeacherIds(J.getDiscipline(disciplineId)).indexOf(teacherId) !== -1 ? teacherId : 'all';
    }

    if (groupSelect) {
      groupSelect.addEventListener('change', function () {
        const nextGroupId = groupSelect.value;
        const allowedDisciplines = nextGroupId === 'all'
          ? DATA.DISCIPLINES
          : J.getDisciplinesForGroup(nextGroupId);
        let nextDisciplineId = disciplineSelect ? disciplineSelect.value : (ui.route.disciplineId || 'all');
        if (nextDisciplineId !== 'all' && !allowedDisciplines.some(function (d) { return d.id === nextDisciplineId; })) {
          nextDisciplineId = 'all';
        }
        let nextTeacherId = teacherSelect ? teacherSelect.value : (ui.route.teacherId || 'all');
        nextTeacherId = validTeacherForDiscipline(nextDisciplineId, nextTeacherId);
        navigateAnalytics(nextGroupId, nextDisciplineId, nextTeacherId);
      });
    }

    if (disciplineSelect) {
      disciplineSelect.addEventListener('change', function () {
        const nextDisciplineId = disciplineSelect.value;
        let nextTeacherId = teacherSelect ? teacherSelect.value : (ui.route.teacherId || 'all');
        nextTeacherId = validTeacherForDiscipline(nextDisciplineId, nextTeacherId);
        navigateAnalytics(groupSelect ? groupSelect.value : ui.route.groupId, nextDisciplineId, nextTeacherId);
      });
    }

    if (teacherSelect) {
      teacherSelect.addEventListener('change', function () {
        navigateAnalytics(
          groupSelect ? groupSelect.value : ui.route.groupId,
          disciplineSelect ? disciplineSelect.value : (ui.route.disciplineId || 'all'),
          teacherSelect.value
        );
      });
    }

    const onlyRiskToggle = document.getElementById('onlyRiskToggle');
    if (onlyRiskToggle) {
      onlyRiskToggle.addEventListener('change', function () {
        ui.analyticsOnlyRisk = onlyRiskToggle.checked;
        render();
        const nextToggle = document.getElementById('onlyRiskToggle');
        if (nextToggle) nextToggle.focus();
      });
    }
  }

  /* ================================================================== */
  /* Страница «Справочники»                                              */
  /* ================================================================== */

  function teacherRowHtml(teacher, index) {
    const deptNames = teacher.departments.map(function (id) {
      const dept = J.getDepartment(id);
      return dept ? dept.short : id;
    }).join(', ');

    const degreeText = [teacher.degree, teacher.title].filter(Boolean).join(', ') || '—';
    const emailHtml = teacher.email
      ? '<a class="email-link" href="mailto:' + esc(teacher.email) + '" title="Написать преподавателю">' + esc(teacher.email) + '</a>'
      : '<span class="muted">не указан</span>';

    return (
      '<tr>' +
        '<td class="teachers-table__num">' + (index + 1) + '</td>' +
        '<td><div class="teacher-name">' + esc(teacher.name) + '</div>' + (teacher.practice ? '<div class="teachers-table__note">практик</div>' : '') + '</td>' +
        '<td>' + esc(formatPosition(teacher.position)) + '</td>' +
        '<td>' + esc(degreeText) + '</td>' +
        '<td class="nowrap">' + esc(deptNames) + '</td>' +
        '<td>' + emailHtml + '</td>' +
      '</tr>'
    );
  }

  function normalizeSearch(text) {
    return String(text || '').toLowerCase().replace(/ё/g, 'е').trim();
  }

  function filterTeachers() {
    const query = normalizeSearch(ui.teacherSearch);
    const list = DATA.TEACHERS.filter(function (teacher) {
      if (ui.teacherDept !== 'all' && teacher.departments.indexOf(ui.teacherDept) === -1) return false;
      if (!query) return true;
      const deptNames = teacher.departments.map(function (id) {
        const dept = J.getDepartment(id);
        return dept ? dept.short + ' ' + dept.name : '';
      }).join(' ');
      const haystack = normalizeSearch([teacher.name, teacher.email, teacher.degree, teacher.title, teacher.position, deptNames].join(' '));
      return haystack.indexOf(query) !== -1;
    });
    return list;
  }

  function updateTeacherList() {
    const tbody = document.getElementById('teacherTableBody');
    const wrap = document.getElementById('teacherTableWrap');
    const emptyBox = document.getElementById('teacherEmpty');
    const result = document.getElementById('teacherResult');
    if (!tbody || !wrap || !emptyBox) return;

    const list = filterTeachers();
    if (!list.length) {
      tbody.innerHTML = '';
      wrap.hidden = true;
      emptyBox.hidden = false;
      emptyBox.innerHTML =
        '<div class="empty">' +
          '<p class="empty__title">Преподаватели не найдены</p>' +
          '<p class="empty__text">Попробуйте изменить запрос или выбрать другую кафедру.</p>' +
          '<button type="button" class="btn btn--outline btn--sm" data-reset-teacher-filters>Сбросить фильтры</button>' +
        '</div>';
    } else {
      wrap.hidden = false;
      emptyBox.hidden = true;
      emptyBox.innerHTML = '';
      tbody.innerHTML = list.map(teacherRowHtml).join('');
    }
    if (result) result.textContent = 'Показано ' + list.length + ' из ' + DATA.TEACHERS.length + ' преподавателей';
  }

  function syncTeacherChips() {
    els.page.querySelectorAll('[data-teacher-dept]').forEach(function (chip) {
      const active = chip.getAttribute('data-teacher-dept') === ui.teacherDept;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', String(active));
    });
  }

  function renderTeachersTabHtml() {
    const chips = [{ id: 'all', label: 'Все', count: DATA.TEACHERS.length }].concat(DATA.DEPARTMENTS.map(function (dept) {
      return {
        id: dept.id,
        label: dept.short,
        count: DATA.TEACHERS.filter(function (teacher) { return teacher.departments.indexOf(dept.id) !== -1; }).length
      };
    }));

    return (
      '<div class="directory-toolbar">' +
        '<div class="search-box">' + icon('search') + '<input class="input" id="teacherSearch" type="search" placeholder="Поиск по ФИО, должности или e-mail" aria-label="Поиск преподавателя" autocomplete="off" value="' + esc(ui.teacherSearch) + '"></div>' +
        '<div class="filter-chips" id="teacherChips" aria-label="Фильтр по кафедре">' +
          chips.map(function (chip) {
            const active = chip.id === ui.teacherDept;
            return '<button type="button" class="chip' + (active ? ' is-active' : '') + '" data-teacher-dept="' + chip.id + '" aria-pressed="' + active + '">' + esc(chip.label) + ' <span class="chip__count">' + chip.count + '</span></button>';
          }).join('') +
        '</div>' +
      '</div>' +
      '<p class="directory-result" id="teacherResult"></p>' +
      '<div class="table-scroll" id="teacherTableWrap">' +
        '<table class="teachers-table">' +
          '<thead><tr><th>№</th><th>ФИО</th><th>Должность</th><th>Учёная степень и звание</th><th>Кафедра</th><th>E-mail</th></tr></thead>' +
          '<tbody id="teacherTableBody"></tbody>' +
        '</table>' +
      '</div>' +
      '<div id="teacherEmpty" hidden></div>'
    );
  }

  function renderGroupCardHtml(group) {
    const dept = J.getDepartment(group.departmentId);
    const disciplines = J.getDisciplinesForGroup(group.id);
    const starosta = group.students.find(function (student) { return student.starosta; });
    const list = group.students.map(function (student, index) {
      return (
        '<li>' +
          '<span class="num">' + String(index + 1).padStart(2, '0') + '</span>' +
          '<span class="name">' + esc(student.name) + '</span>' +
          (student.starosta ? '<span class="starosta">староста</span>' : '') +
        '</li>'
      );
    }).join('');

    return (
      '<section class="group-card tone-' + group.color + '">' +
        '<div class="group-card__banner">' +
          '<div class="group-card__top"><span class="group-code">' + group.code + '</span><span class="group-course">' + group.course + ' курс · очная форма</span></div>' +
          '<h3 class="group-card__program"><span>' + group.programCode + '</span>' + esc(group.programName) + '</h3>' +
          '<div class="group-card__meta">' +
            '<span>Кафедра: <strong>' + esc(dept ? dept.short : '—') + '</strong></span>' +
            '<span>Студентов: <strong>' + group.students.length + '</strong></span>' +
            '<span>Староста: <strong>' + esc(starosta ? starosta.name : '—') + '</strong></span>' +
          '</div>' +
        '</div>' +
        '<ol class="group-students">' + list + '</ol>' +
        '<div class="group-card__foot">' +
          '<span class="group-card__note">' + disciplines.length + ' ' + J.plural(disciplines.length, 'дисциплина', 'дисциплины', 'дисциплин') + ' · студенты вымышлены</span>' +
          (disciplines.length
            ? '<a class="btn btn--outline btn--sm" href="#journal/' + group.id + '/' + disciplines[0].id + '">Открыть журнал' + icon('arrow-right') + '</a>'
            : '<span class="group-card__note">Дисциплины не назначены</span>') +
        '</div>' +
      '</section>'
    );
  }

  function renderGroupsTabHtml() {
    const cards = DATA.GROUPS.map(renderGroupCardHtml).join('');
    return (
      '<div class="notice notice--warm">' + icon('info') +
        '<div>Учебные группы, студенты, их успеваемость и посещаемость придуманы для демонстрации.</div>' +
      '</div>' +
      '<div class="groups-grid">' + cards + '</div>'
    );
  }

  function renderDirectoryHtml() {
    const tab = ui.route.tab === 'groups' ? 'groups' : 'teachers';
    const title = tab === 'groups' ? 'Учебные группы' : 'Преподаватели';
    const description = tab === 'groups'
      ? 'Учебные группы и списки студентов.'
      : 'Состав кафедр. Поиск по ФИО, должности или e-mail.';

    const tabs =
      '<div class="tabs" role="tablist" aria-label="Справочники">' +
        '<a class="tab' + (tab === 'teachers' ? ' is-active' : '') + '" href="#directory/teachers" role="tab" aria-selected="' + (tab === 'teachers') + '">Преподаватели <span class="tab__count">' + DATA.TEACHERS.length + '</span></a>' +
        '<a class="tab' + (tab === 'groups' ? ' is-active' : '') + '" href="#directory/groups" role="tab" aria-selected="' + (tab === 'groups') + '">Учебные группы <span class="tab__count">' + DATA.GROUPS.length + '</span></a>' +
      '</div>';

    return (
      pageHeadHtml('Справочники', title, description, '') +
      tabs +
      (tab === 'groups' ? renderGroupsTabHtml() : renderTeachersTabHtml()) +
      pageFooterHtml()
    );
  }

  function bindDirectoryEvents() {
    if (ui.route.tab === 'groups') return;

    const searchInput = document.getElementById('teacherSearch');
    const chips = document.getElementById('teacherChips');
    const emptyBox = document.getElementById('teacherEmpty');

    if (searchInput) {
      searchInput.addEventListener('input', function () {
        ui.teacherSearch = searchInput.value;
        updateTeacherList();
      });
    }

    if (chips) {
      chips.addEventListener('click', function (event) {
        const chip = event.target.closest('[data-teacher-dept]');
        if (!chip) return;
        ui.teacherDept = chip.getAttribute('data-teacher-dept');
        syncTeacherChips();
        updateTeacherList();
      });
    }

    if (emptyBox) {
      emptyBox.addEventListener('click', function (event) {
        if (!event.target.closest('[data-reset-teacher-filters]')) return;
        ui.teacherDept = 'all';
        ui.teacherSearch = '';
        if (searchInput) searchInput.value = '';
        syncTeacherChips();
        updateTeacherList();
        if (searchInput) searchInput.focus();
      });
    }

    /* Первая отрисовка списка преподавателей */
    updateTeacherList();
  }

  /* ================================================================== */
  /* Модальные окна                                                      */
  /* ================================================================== */

  function openModal(id, trigger) {
    const backdrop = document.getElementById(id);
    if (!backdrop) return;
    lastFocusedBeforeModal = trigger || document.activeElement;
    backdrop.hidden = false;
    document.body.classList.add('modal-open');
    const modal = backdrop.querySelector('.modal');
    if (modal) {
      window.setTimeout(function () { modal.focus({ preventScroll: true }); }, 20);
    }
  }

  function closeModal(id, options) {
    const opts = options || {};
    const backdrop = document.getElementById(id);
    if (!backdrop || backdrop.hidden) return;
    backdrop.hidden = true;
    if (els.markModal.hidden && els.lessonModal.hidden && els.adminModal.hidden) {
      document.body.classList.remove('modal-open');
    }
    if (opts.restoreFocus !== false && lastFocusedBeforeModal && document.contains(lastFocusedBeforeModal)) {
      lastFocusedBeforeModal.focus({ preventScroll: true });
    }
  }

  function syncMarkModalUi() {
    els.gradeOptions.querySelectorAll('[data-grade]').forEach(function (button) {
      const active = markDraftGrade !== null && Number(button.getAttribute('data-grade')) === markDraftGrade;
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', String(active));
    });
    els.attOptions.querySelectorAll('.att-hour').forEach(function (hourBlock) {
      const hour = Number(hourBlock.getAttribute('data-hour'));
      const selectedMark = markDraftMarks[hour];
      hourBlock.querySelectorAll('[data-mark]').forEach(function (button) {
        const active = selectedMark !== null && button.getAttribute('data-mark') === selectedMark;
        button.classList.toggle('is-selected', active);
        button.setAttribute('aria-pressed', String(active));
      });
    });
  }

  function openMarkModal(studentId, lessonId, trigger) {
    const found = J.findStudent(studentId);
    const lesson = state.lessons.find(function (item) { return item.id === lessonId; });
    if (!found || !lesson) return;

    const group = found.group;
    const student = found.student;
    const discipline = J.getDiscipline(lesson.disciplineId);
    const type = typeMeta(lesson.type);
    const record = J.getRecord(state, lessonId, studentId);

    markDraftGrade = record && [2, 3, 4, 5].indexOf(record.grade) !== -1 ? record.grade : null;
    markDraftMarks = J.getMarks(record);
    markContext = { studentId: studentId, lessonId: lessonId, groupId: group.id };

    els.markStudentId.value = studentId;
    els.markLessonId.value = lessonId;
    els.markNote.value = record && record.note ? record.note : '';
    els.markModalTitle.textContent = student.name;

    let sub = discipline.name + ' · ' + formatLessonLong(lesson.date) + ', ' + J.getPairRoman(lesson.pair) + ' пара, ' + type.label.toLowerCase();
    if (lesson.topic) sub += ' · ' + lesson.topic;
    els.markModalSub.textContent = sub;

    syncMarkModalUi();
    openModal('markModal', trigger);
  }

  async function handleMarkSubmit(event) {
    event.preventDefault();
    const studentId = els.markStudentId.value;
    const lessonId = els.markLessonId.value;
    if (!studentId || !lessonId) return;

    const note = els.markNote.value.trim();
    const marks = [markDraftMarks[0] || null, markDraftMarks[1] || null];
    const isEmpty = markDraftGrade === null && marks[0] === null && marks[1] === null && note === '';

    try {
      const result = await API.upsertRecord(lessonId, studentId, {
        grade: markDraftGrade,
        marks: marks,
        note: note
      });
      serverOnline = true;
      updateStorageIndicator();
      const lessonRecords = Object.assign({}, state.records[lessonId] || {});
      if (result.record === null) delete lessonRecords[studentId];
      else lessonRecords[studentId] = result.record;
      state.records[lessonId] = lessonRecords;

      closeModal('markModal', { restoreFocus: false });
      render();
      showToast(isEmpty ? 'Отметка очищена' : 'Отметка сохранена');

      const nextCell = els.page.querySelector('[data-mark-student="' + studentId + '"][data-mark-lesson="' + lessonId + '"]');
      if (nextCell) nextCell.focus({ preventScroll: true });
    } catch (error) {
      handleApiError(error, 'Не удалось сохранить отметку.');
    }
  }

  function getRoomOptionsHtml(selectedRoom) {
    const rooms = DATA.ROOMS || [];
    const exists = rooms.some(function (room) { return room.name === selectedRoom; });
    return rooms.map(function (room) {
      return '<option value="' + esc(room.name) + '"' + (room.name === selectedRoom ? ' selected' : '') + '>' +
        esc(room.name) + ' · ' + room.capacity + ' мест</option>';
    }).join('') + (selectedRoom && !exists
      ? '<option value="' + esc(selectedRoom) + '" selected>' + esc(selectedRoom) + '</option>'
      : '');
  }

  function getOwnStreamIdsForLesson(groupId, disciplineId, teacherId, excludeLessonId) {
    const ids = [];
    if (lessonModalMode === 'edit' && excludeLessonId) {
      const current = state.lessons.find(function (item) { return item.id === excludeLessonId; });
      if (current && current.streamId) return [current.streamId];
    }
    (DATA.STREAMS || []).forEach(function (stream) {
      if (stream.disciplineId === disciplineId &&
          stream.groups.indexOf(groupId) !== -1 &&
          (!teacherId || stream.teacherId === teacherId)) {
        ids.push(stream.id);
      }
    });
    return ids;
  }

  function getJournalLessonBusyMap(dateValue, groupId, disciplineId, teacherId, roomName, excludeLessonId) {
    const busy = {};
    const dayId = J.dayNumber(J.parseISO(dateValue));
    const roomLower = String(roomName || '').toLowerCase();

    state.lessons.forEach(function (lesson) {
      if (lesson.id === excludeLessonId || lesson.date !== dateValue) return;
      if (J.lessonIncludesGroup(lesson, groupId)) {
        busy[lesson.pair] = busy[lesson.pair] || 'занята группа';
      }
      if (teacherId && lesson.teacherId === teacherId) {
        busy[lesson.pair] = busy[lesson.pair] || 'занят преподаватель';
      }
      if (roomLower && String(lesson.room || '').toLowerCase() === roomLower) {
        busy[lesson.pair] = busy[lesson.pair] || 'занята аудитория';
      }
    });

    if (dayId >= 1 && dayId <= 6) {
      const ownStreamIds = getOwnStreamIdsForLesson(groupId, disciplineId, teacherId, excludeLessonId);
      const seen = {};
      DATA.GROUPS.forEach(function (item) {
        (DATA.SCHEDULE[item.id] || []).forEach(function (slot) {
          if (!seen[slot.id]) seen[slot.id] = true;
          else return;
          if (slot.day !== dayId || ownStreamIds.indexOf(slot.streamId) !== -1) return;
          const slotGroups = slot.groupIds || [];
          if (slotGroups.indexOf(groupId) !== -1) {
            busy[slot.pair] = busy[slot.pair] || 'занята группа по расписанию';
          }
          if (teacherId && slot.teacherId === teacherId) {
            busy[slot.pair] = busy[slot.pair] || 'занят преподаватель по расписанию';
          }
          if (roomLower && String(slot.room || '').toLowerCase() === roomLower) {
            busy[slot.pair] = busy[slot.pair] || 'занята аудитория по расписанию';
          }
        });
      });
    }

    return busy;
  }

  /* Заполняет список пар только теми парами, которые есть в выбранный день,
     и помечает занятые пары для выбранного преподавателя, группы и аудитории. */
  function fillLessonPairOptions(dateValue, preferredPair, excludeLessonId) {
    const dayId = dateValue ? J.dayNumber(J.parseISO(dateValue)) : null;
    const bells = dayId ? J.getDayBells(dayId) : [];
    const groupId = lessonContext ? lessonContext.groupId : ui.route.groupId;
    const disciplineId = lessonContext ? lessonContext.disciplineId : ui.route.disciplineId;
    const teacherId = els.lessonTeacher.value;
    const roomName = els.lessonRoom.value;

    if (!bells.length) {
      els.lessonPair.innerHTML = '<option value="">В этот день занятий нет</option>';
      els.lessonPair.disabled = true;
      return;
    }

    const busy = getJournalLessonBusyMap(dateValue, groupId, disciplineId, teacherId, roomName, excludeLessonId);
    const allowed = bells.map(function (bell) { return bell.pair; });
    const freePairs = bells.filter(function (bell) { return !busy[bell.pair]; });
    const preferred = Number(preferredPair);
    let chosen = null;
    if (preferred && allowed.indexOf(preferred) !== -1 && !busy[preferred]) {
      chosen = preferred;
    } else if (freePairs.length) {
      chosen = freePairs[0].pair;
    } else if (preferred && allowed.indexOf(preferred) !== -1) {
      chosen = preferred;
    } else {
      chosen = allowed[0];
    }

    els.lessonPair.disabled = false;
    els.lessonPair.innerHTML = bells.map(function (bell) {
      const reason = busy[bell.pair];
      const disabled = Boolean(reason) && freePairs.length > 0 && bell.pair !== chosen;
      return '<option value="' + bell.pair + '"' + (disabled ? ' disabled' : '') + '>' +
        bell.roman + ' пара · ' + bell.start + '–' + bell.end + (reason ? ' — занято (' + reason + ')' : '') +
        '</option>';
    }).join('');
    els.lessonPair.value = String(chosen);
  }

  function updateLessonTeacherLine() {
    if (!lessonContext || !els.lessonTeacherLine) return;
    const discipline = J.getDiscipline(lessonContext.disciplineId);
    const teacherId = els.lessonTeacher.value || (discipline && discipline.teacherId);
    const teacher = J.getTeacher(teacherId);
    let stream = null;
    if (lessonContext.streamId) stream = J.getStream(lessonContext.streamId);
    if (!stream) {
      const candidates = (DATA.STREAMS || []).filter(function (item) {
        return item.disciplineId === lessonContext.disciplineId &&
          item.teacherId === teacherId &&
          item.groups.indexOf(lessonContext.groupId) !== -1;
      }).sort(function (a, b) { return (b.groups || []).length - (a.groups || []).length; });
      stream = candidates[0] || null;
    }
    if (stream) {
      const groups = (stream.groups || []).map(function (id) {
        const g = J.getGroup(id);
        return g ? g.code : id;
      }).join(', ');
      const students = (stream.groups || []).reduce(function (sum, id) {
        const g = J.getGroup(id);
        return sum + (g ? g.students.length : 0);
      }, 0);
      els.lessonTeacherLine.innerHTML = '<span><strong>' + esc(stream.name) + '</strong></span><span class="field-hint">Группы: ' + esc(groups) + ' · студентов: ' + students + '</span>';
    } else {
      const group = J.getGroup(lessonContext.groupId);
      els.lessonTeacherLine.innerHTML = '<span><strong>' + esc(teacher ? shortPersonName(teacher.name) : 'Преподаватель') + '</strong></span><span class="field-hint">Будет создан отдельный поток для группы ' + esc(group ? group.code : '') + '</span>';
    }
  }

  function refreshLessonFormOptions(preferredPair) {
    if (!lessonContext) return;
    const excludeId = lessonModalMode === 'edit' ? lessonContext.lessonId : null;
    fillLessonPairOptions(els.lessonDate.value, preferredPair, excludeId);
    updateLessonTeacherLine();
  }

  function handleLessonDateChange() {
    if (!lessonContext) return;
    const dateValue = els.lessonDate.value;
    if (!dateValue || !/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return;
    refreshLessonFormOptions(null);
    if (!els.lessonError.hidden) els.lessonError.hidden = true;
    resetLessonDeleteButton();
  }

  function resetLessonDeleteButton() {
    lessonDeleteArmed = false;
    els.lessonDeleteBtn.classList.remove('is-armed');
    if (els.lessonDeleteBtn.hidden) return;
    els.lessonDeleteBtn.innerHTML = icon('trash') + 'Удалить занятие';
  }

  function showLessonError(message) {
    els.lessonError.textContent = message;
    els.lessonError.hidden = false;
  }

  function openLessonModal(mode, lessonId, trigger) {
    let lesson = null;
    let groupId;
    let disciplineId;

    if (mode === 'edit') {
      lesson = state.lessons.find(function (item) { return item.id === lessonId; });
      if (!lesson) return;
      groupId = J.getLessonGroupIds(lesson).indexOf(ui.route.groupId) !== -1 ? ui.route.groupId : lesson.groupId;
      disciplineId = lesson.disciplineId;
    } else {
      groupId = ui.route.groupId;
      disciplineId = ui.route.disciplineId;
    }

    const group = J.getGroup(groupId);
    const discipline = J.getDiscipline(disciplineId);
    if (!group || !discipline) return;
    const teachers = J.getDisciplineTeachers(discipline);

    lessonModalMode = mode;
    lessonContext = {
      groupId: groupId,
      disciplineId: disciplineId,
      lessonId: lesson ? lesson.id : null,
      streamId: lesson ? lesson.streamId : null
    };

    els.lessonModalTitle.textContent = mode === 'edit' ? 'Редактировать занятие' : 'Новое занятие';
    els.lessonModalSub.textContent = group.code + ' · ' + discipline.name;

    const preferredTeacher = lesson
      ? lesson.teacherId
      : (ui.route.teacherId !== 'all' && teachers.some(function (t) { return t.id === ui.route.teacherId; })
          ? ui.route.teacherId
          : (teachers[0] ? teachers[0].id : ''));
    els.lessonTeacher.innerHTML = teachers.map(function (t) {
      return '<option value="' + esc(t.id) + '"' + (t.id === preferredTeacher ? ' selected' : '') + '>' + esc(t.name) + '</option>';
    }).join('');
    if (!teachers.length) {
      els.lessonTeacher.innerHTML = '<option value="">Нет преподавателей</option>';
    }

    const preferredRoom = lesson && lesson.room ? lesson.room : ((DATA.ROOMS && DATA.ROOMS[0]) ? DATA.ROOMS[0].name : '');
    els.lessonRoom.innerHTML = getRoomOptionsHtml(preferredRoom);
    if (preferredRoom) els.lessonRoom.value = preferredRoom;

    els.lessonDate.value = lesson ? lesson.date : todayISO();
    els.lessonType.value = lesson ? lesson.type : 'practice';
    els.lessonTopic.value = lesson ? (lesson.topic && lesson.topic !== 'Тема не указана' ? lesson.topic : '') : '';

    fillLessonPairOptions(els.lessonDate.value, lesson ? lesson.pair : null, lesson ? lesson.id : null);
    updateLessonTeacherLine();
    els.lessonMarkAllWrap.hidden = mode === 'edit';
    els.lessonMarkAll.checked = true;
    els.lessonDeleteBtn.hidden = mode !== 'edit';
    els.lessonSubmitBtn.textContent = mode === 'edit' ? 'Сохранить изменения' : 'Добавить занятие';
    els.lessonError.hidden = true;
    els.lessonError.textContent = '';
    resetLessonDeleteButton();
    openModal('lessonModal', trigger);
  }

  async function handleLessonSubmit(event) {
    event.preventDefault();
    if (!lessonContext) return;

    const date = els.lessonDate.value;
    const pair = Number(els.lessonPair.value);
    const teacherId = els.lessonTeacher.value;
    const type = els.lessonType.value;
    const room = els.lessonRoom.value.trim();
    const topic = els.lessonTopic.value.trim();

    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      showLessonError('Укажите дату занятия.');
      els.lessonDate.focus();
      return;
    }
    const dayId = J.dayNumber(J.parseISO(date));
    if (dayId === 7) {
      showLessonError('Воскресенье — выходной день. Выберите дату с понедельника по субботу.');
      els.lessonDate.focus();
      return;
    }
    if (!pair || !J.getBell(pair, dayId)) {
      showLessonError('В выбранный день нет такой пары. Выберите другую пару или дату.');
      els.lessonPair.focus();
      return;
    }
    if (!teacherId) {
      showLessonError('Выберите преподавателя.');
      els.lessonTeacher.focus();
      return;
    }
    if (!room) {
      showLessonError('Выберите аудиторию.');
      els.lessonRoom.focus();
      return;
    }
    if (!DATA.LESSON_TYPES[type]) {
      showLessonError('Выберите тип занятия.');
      els.lessonType.focus();
      return;
    }

    const excludeId = lessonModalMode === 'edit' ? lessonContext.lessonId : null;
    const busy = getJournalLessonBusyMap(date, lessonContext.groupId, lessonContext.disciplineId, teacherId, room, excludeId);
    if (busy[pair]) {
      showLessonError('Пара занята: ' + busy[pair] + '. Выберите другую пару, аудиторию или преподавателя.');
      els.lessonPair.focus();
      return;
    }

    try {
      if (lessonModalMode === 'edit') {
        await API.updateLesson(lessonContext.lessonId, {
          date: date, pair: pair, teacherId: teacherId, type: type, room: room, topic: topic
        });
        await refreshFromServer();
        closeModal('lessonModal', { restoreFocus: false });
        render();
        showToast('Занятие обновлено');
      } else {
        await API.createLesson({
          groupId: lessonContext.groupId,
          disciplineId: lessonContext.disciplineId,
          teacherId: teacherId,
          date: date,
          pair: pair,
          type: type,
          room: room,
          topic: topic,
          markAllPresent: els.lessonMarkAll.checked
        });
        await refreshFromServer();
        closeModal('lessonModal', { restoreFocus: false });
        render();
        showToast('Занятие добавлено');
      }
    } catch (error) {
      if (error && error.status === 0) {
        serverOnline = false;
        updateStorageIndicator();
      }
      showLessonError((error && error.message) || 'Не удалось сохранить занятие.');
    }
  }

  async function handleLessonDelete() {
    if (lessonModalMode !== 'edit' || !lessonContext || !lessonContext.lessonId) return;

    if (!lessonDeleteArmed) {
      lessonDeleteArmed = true;
      els.lessonDeleteBtn.classList.add('is-armed');
      els.lessonDeleteBtn.innerHTML = icon('trash') + 'Нажмите ещё раз, чтобы удалить';
      return;
    }

    const lessonId = lessonContext.lessonId;
    try {
      await API.deleteLesson(lessonId);
      await refreshFromServer();
      closeModal('lessonModal', { restoreFocus: false });
      render();
      showToast('Занятие удалено');
    } catch (error) {
      lessonDeleteArmed = false;
      els.lessonDeleteBtn.classList.remove('is-armed');
      els.lessonDeleteBtn.innerHTML = icon('trash') + 'Удалить занятие';
      showLessonError((error && error.message) || 'Не удалось удалить занятие.');
    }
  }

  function handleGlobalKeydown(event) {
    if (event.key === 'Escape') {
      if (!els.lessonModal.hidden) { closeModal('lessonModal'); return; }
      if (!els.markModal.hidden) { closeModal('markModal'); return; }
      if (!els.adminModal.hidden) { closeModal('adminModal'); return; }
    }

    if (event.key === 'Tab') {
      const openBackdrop = !els.lessonModal.hidden
        ? els.lessonModal
        : (!els.markModal.hidden ? els.markModal : (!els.adminModal.hidden ? els.adminModal : null));
      if (!openBackdrop) return;
      const modal = openBackdrop.querySelector('.modal');
      const focusable = Array.prototype.slice.call(modal.querySelectorAll(
        'button:not([disabled]):not([hidden]), [href], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )).filter(function (element) { return element.offsetParent !== null; });
      if (!focusable.length) { event.preventDefault(); modal.focus(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey) {
        if (document.activeElement === first || document.activeElement === modal) {
          event.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  function bindModalEvents() {
    document.querySelectorAll('[data-close-modal]').forEach(function (button) {
      button.addEventListener('click', function () {
        closeModal(button.getAttribute('data-close-modal'));
      });
    });

    [els.markModal, els.lessonModal, els.adminModal].forEach(function (backdrop) {
      backdrop.addEventListener('mousedown', function (event) {
        if (event.target === backdrop) closeModal(backdrop.id);
      });
    });

    els.gradeOptions.addEventListener('click', function (event) {
      const button = event.target.closest('[data-grade]');
      if (!button) return;
      const value = Number(button.getAttribute('data-grade'));
      markDraftGrade = markDraftGrade === value ? null : value;
      syncMarkModalUi();
    });

    els.attOptions.addEventListener('click', function (event) {
      const button = event.target.closest('[data-mark]');
      if (!button) return;
      const hourBlock = button.closest('.att-hour');
      const hour = hourBlock ? Number(hourBlock.getAttribute('data-hour')) : 0;
      if (hour !== 0 && hour !== 1) return;
      const value = button.getAttribute('data-mark');
      markDraftMarks[hour] = markDraftMarks[hour] === value ? null : value;
      syncMarkModalUi();
    });

    els.markClearBtn.addEventListener('click', function () {
      markDraftGrade = null;
      markDraftMarks = [null, null];
      els.markNote.value = '';
      syncMarkModalUi();
    });

    els.markForm.addEventListener('submit', handleMarkSubmit);
    els.lessonForm.addEventListener('submit', handleLessonSubmit);
    els.lessonDeleteBtn.addEventListener('click', handleLessonDelete);

    ['input', 'change'].forEach(function (eventName) {
      els.lessonForm.addEventListener(eventName, function (event) {
        if (!els.lessonDeleteBtn.hidden && lessonDeleteArmed && event.target !== els.lessonDeleteBtn) {
          resetLessonDeleteButton();
        }
        if (!els.lessonError.hidden) els.lessonError.hidden = true;
      });
    });

    els.lessonDate.addEventListener('change', handleLessonDateChange);
    els.lessonTeacher.addEventListener('change', function () {
      refreshLessonFormOptions(els.lessonPair.value ? Number(els.lessonPair.value) : null);
    });
    els.lessonRoom.addEventListener('change', function () {
      refreshLessonFormOptions(els.lessonPair.value ? Number(els.lessonPair.value) : null);
    });

    els.adminForm.addEventListener('submit', handleAdminSubmit);
    els.adminDeleteBtn.addEventListener('click', handleAdminDelete);

    ['input', 'change'].forEach(function (eventName) {
      els.adminForm.addEventListener(eventName, function (event) {
        if (!els.adminDeleteBtn.hidden && adminDeleteArmed && event.target !== els.adminDeleteBtn) {
          resetAdminDeleteButton();
        }
        if (!els.adminFormError.hidden) els.adminFormError.hidden = true;
      });
    });
    els.adminForm.addEventListener('change', handleAdminFormChange);
    els.adminForm.addEventListener('input', handleAdminFormInput);
  }

  /* ================================================================== */
  /* Экспорт CSV                                                         */
  /* ================================================================== */

  function csvCell(value) {
    let text = String(value === null || value === undefined ? '' : value);
    if (/[";\r\n]/.test(text)) text = '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function slugify(text) {
    return String(text || '').toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '-').replace(/^-+|-+$/g, '') || 'journal';
  }

  function exportCsv() {
    const group = J.getGroup(ui.route.groupId);
    const discipline = J.getDiscipline(ui.route.disciplineId);
    const teacherIds = J.getDisciplineTeacherIds(discipline);
    const selectedTeacherId = teacherIds.indexOf(ui.route.teacherId) !== -1 ? ui.route.teacherId : 'all';
    const lessons = J.getLessonsFor(group.id, discipline.id, state).filter(function (lesson) {
      return selectedTeacherId === 'all' || lesson.teacherId === selectedTeacherId;
    });
    if (!lessons.length) {
      showToast('В журнале нет занятий для экспорта', 'warn');
      return;
    }

    const header = ['№', 'Студент'].concat(lessons.map(function (lesson) {
      return formatShortDate(lesson.date) + ' · ' + J.getPairRoman(lesson.pair) + ' пара · ' + typeMeta(lesson.type).short + ' · ' + (lesson.topic || 'Тема не указана');
    })).concat(['Средний балл', 'Посещаемость, %']);

    const rows = [header];
    group.students.forEach(function (student, index) {
      const stats = J.getStudentStats(state, student.id, lessons);
      const row = [String(index + 1), student.name];
      lessons.forEach(function (lesson) {
        const record = J.getRecord(state, lesson.id, student.id);
        const parts = [];
        if (record && [2, 3, 4, 5].indexOf(record.grade) !== -1) parts.push(String(record.grade));
        const marksString = J.getMarks(record).map(function (mark) {
          return mark && MARK_META[mark] ? MARK_META[mark].code : '';
        }).join('');
        if (marksString) parts.push(marksString);
        row.push(parts.join(' / '));
      });
      row.push(stats.avgGrade === null ? '' : J.formatNumber(stats.avgGrade, 1));
      row.push(stats.attendancePct === null ? '' : String(stats.attendancePct));
      rows.push(row);
    });

    const csv = '\uFEFF' + rows.map(function (row) { return row.map(csvCell).join(';'); }).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const teacherSuffix = selectedTeacherId === 'all' ? '' : '_' + slugify((J.getTeacher(selectedTeacherId) || {}).name || selectedTeacherId);
    link.download = 'journal_' + group.code + '_' + slugify(discipline.shortName) + teacherSuffix + '.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    showToast('CSV-файл сформирован и скачан');
  }

  /* ================================================================== */
  /* Админ-панель: вход, расписание, справочники, звонки                 */
  /* ================================================================== */

  const ADMIN_TONES = [
    { value: 'blue', label: 'Синий' },
    { value: 'cyan', label: 'Голубой' },
    { value: 'teal', label: 'Бирюзовый' },
    { value: 'amber', label: 'Янтарный' },
    { value: 'rose', label: 'Розовый' },
    { value: 'violet', label: 'Сиреневый' }
  ];
  const ADMIN_CONTROLS = ['Экзамен', 'Зачёт', 'Диф. зачёт', 'Курсовая работа'];

  function resetAdminDeleteButton() {
    adminDeleteArmed = false;
    els.adminDeleteBtn.classList.remove('is-armed');
    if (els.adminDeleteBtn.hidden) return;
    els.adminDeleteBtn.innerHTML = icon('trash') + 'Удалить';
  }

  function showAdminError(message) {
    els.adminFormError.textContent = message;
    els.adminFormError.hidden = false;
  }

  async function finishAdminChange(message) {
    try {
      await refreshFromServer();
      closeModal('adminModal', { restoreFocus: false });
      render();
      showToast(message);
    } catch (error) {
      handleApiError(error, 'Не удалось обновить данные с сервера.');
    }
  }

  /* --- маленькие конструкторы полей формы --- */

  function afInput(id, label, value, options) {
    const opts = options || {};
    let attrs = ' class="input" id="' + id + '" type="' + (opts.type || 'text') + '" value="' + esc(value === undefined || value === null ? '' : value) + '"';
    if (opts.placeholder) attrs += ' placeholder="' + esc(opts.placeholder) + '"';
    if (opts.min !== undefined) attrs += ' min="' + opts.min + '"';
    if (opts.max !== undefined) attrs += ' max="' + opts.max + '"';
    return '<div class="field"><label class="field__label" for="' + id + '">' + esc(label) + '</label><input' + attrs + '></div>';
  }

  function afSelect(id, label, value, options) {
    return (
      '<div class="field"><label class="field__label" for="' + id + '">' + esc(label) + '</label>' +
        '<div class="select-wrap"><select class="input" id="' + id + '">' +
          options.map(function (option) {
            return '<option value="' + esc(option.value) + '"' + (String(option.value) === String(value) ? ' selected' : '') + '>' + esc(option.label) + '</option>';
          }).join('') +
        '</select></div>' +
      '</div>'
    );
  }

  function afTextarea(id, label, value, rows) {
    return '<div class="field"><label class="field__label" for="' + id + '">' + esc(label) + '</label><textarea class="input" id="' + id + '" rows="' + (rows || 3) + '">' + esc(value || '') + '</textarea></div>';
  }

  function afChecks(name, label, selected, options) {
    return (
      '<fieldset class="choice-group admin-checks"><legend>' + esc(label) + '</legend><div class="admin-checks__grid">' +
        options.map(function (option) {
          const isChecked = selected.indexOf(option.value) !== -1;
          const id = name + '-' + option.value;
          return '<label class="check-inline" for="' + id + '"><input type="checkbox" id="' + id + '" value="' + esc(option.value) + '"' + (isChecked ? ' checked' : '') + '><span>' + esc(option.label) + '</span></label>';
        }).join('') +
      '</div></fieldset>'
    );
  }

  function afCheckbox(id, label, isChecked) {
    return '<label class="check-inline admin-check-single" for="' + id + '"><input type="checkbox" id="' + id + '"' + (isChecked ? ' checked' : '') + '><span>' + esc(label) + '</span></label>';
  }

  /* --- вход --- */

  function renderAdminLoginHtml() {
    return (
      pageHeadHtml('Админ-панель', 'Вход в админ-панель', 'Управление расписанием групп, кафедрами, преподавателями, студентами, дисциплинами и звонками.', '') +
      '<section class="sheet admin-login" aria-labelledby="adminLoginTitle">' +
        '<div class="sheet__top"><div class="sheet__title" id="adminLoginTitle"><span class="sheet__name">Авторизация</span><span class="sheet__sub">серверная сессия (HttpOnly cookie)</span></div></div>' +
        '<form class="admin-login__form" id="adminLoginForm" novalidate>' +
          '<div class="field"><label class="field__label" for="adminLogin">Логин</label><input class="input" id="adminLogin" type="text" autocomplete="username" placeholder="admin"></div>' +
          '<div class="field"><label class="field__label" for="adminPassword">Пароль</label><input class="input" id="adminPassword" type="password" autocomplete="current-password"></div>' +
          '<div class="modal__error" id="adminLoginError" role="alert" hidden></div>' +
          '<div class="admin-login__actions"><button type="submit" class="btn btn--primary">Войти</button><a class="btn btn--ghost" href="#journal">Вернуться в журнал</a></div>' +
          '<p class="admin-hint">Учётная запись администратора проверяется на сервере (scrypt + сессия в SQLite). Логин и пароль задаются через переменные окружения <code>ADMIN_LOGIN</code> и <code>ADMIN_PASSWORD</code>.</p>' +
        '</form>' +
      '</section>' +
      pageFooterHtml()
    );
  }

  async function handleAdminLogin(event) {
    event.preventDefault();
    const loginInput = document.getElementById('adminLogin');
    const passInput = document.getElementById('adminPassword');
    const errorBox = document.getElementById('adminLoginError');
    if (!loginInput || !passInput || !errorBox) return;

    try {
      const result = await API.login(loginInput.value.trim(), passInput.value);
      ui.adminLoggedIn = true;
      ui.adminUser = result.user;
      serverOnline = true;
      updateStorageIndicator();
      render();
      showToast('Вход в админ-панель выполнен');
    } catch (error) {
      errorBox.textContent = (error && error.message) || 'Неверный логин или пароль.';
      errorBox.hidden = false;
      passInput.focus();
      passInput.select();
    }
  }

  /* --- разделы админки --- */

  function renderAdminTabsHtml(active) {
    const tabs = [
      { id: 'schedule', label: 'Расписание' },
      { id: 'streams', label: 'Потоки' },
      { id: 'departments', label: 'Кафедры' },
      { id: 'teachers', label: 'Преподаватели' },
      { id: 'groups', label: 'Группы и студенты' },
      { id: 'disciplines', label: 'Дисциплины' },
      { id: 'rooms', label: 'Аудитории' },
      { id: 'bells', label: 'Звонки' }
    ];
    return '<nav class="tabs admin-tabs" aria-label="Разделы админ-панели">' + tabs.map(function (tab) {
      const isActive = tab.id === active;
      return '<a class="tab' + (isActive ? ' is-active' : '') + '" href="#admin/' + tab.id + '"' + (isActive ? ' aria-current="page"' : '') + '>' + tab.label + '</a>';
    }).join('') + '</nav>';
  }

  function renderAdminScheduleSectionHtml() {
    if (!DATA.GROUPS.length) {
      return '<section class="sheet admin-sheet"><div class="empty"><p class="empty__title">Нет учебных групп</p><p class="empty__text">Сначала добавьте группу в разделе «Группы и студенты».</p></div></section>';
    }
    let groupId = ui.adminScheduleGroup;
    if (!groupId || !J.getGroup(groupId)) {
      groupId = DATA.GROUPS[0].id;
      ui.adminScheduleGroup = groupId;
    }
    const slots = (DATA.SCHEDULE[groupId] || []).slice().sort(function (a, b) {
      return a.day - b.day || a.pair - b.pair;
    });

    const groupOptions = DATA.GROUPS.map(function (item) {
      return '<option value="' + esc(item.id) + '"' + (item.id === groupId ? ' selected' : '') + '>' + esc(item.code) + ' · ' + esc(item.programName) + '</option>';
    }).join('');

    const rows = slots.map(function (slot, position) {
      const discipline = J.getDiscipline(slot.disciplineId);
      const teacher = J.getTeacher(slot.teacherId || (discipline ? discipline.teacherId : ''));
      const bell = J.getBell(slot.pair, slot.day);
      const day = DATA.DAYS.find(function (d) { return d.id === slot.day; });
      const type = typeMeta(slot.type);
      const streamGroups = (slot.groupIds || []).map(function (id) {
        const item = J.getGroup(id);
        return item ? item.code : id;
      }).join(', ');
      const streamName = slot.streamName || (discipline ? discipline.shortName : 'Поток');
      const room = (DATA.ROOMS || []).find(function (r) { return r.name === slot.room; });
      return (
        '<tr>' +
          '<td class="admin-table__num">' + (position + 1) + '</td>' +
          '<td class="nowrap">' + esc(day ? day.full : '—') + '</td>' +
          '<td class="nowrap">' + J.getPairRoman(slot.pair) + ' пара' + (bell ? ' · ' + bell.start + '–' + bell.end : '') + '</td>' +
          '<td><div class="admin-item-title">' + esc(streamName) + '</div>' + (streamGroups ? '<div class="admin-item-sub">' + esc(streamGroups) + '</div>' : '') + '</td>' +
          '<td><div class="admin-item-title">' + esc(discipline ? discipline.name : 'Дисциплина удалена') + '</div>' + (teacher ? '<div class="admin-item-sub">' + esc(shortPersonName(teacher.name)) + '</div>' : '') + '</td>' +
          '<td class="nowrap">' + type.short + '</td>' +
          '<td class="nowrap">' + (slot.room ? 'ауд. ' + esc(slot.room) + (room ? ' · ' + room.capacity + ' мест' : '') : '—') + '</td>' +
          '<td class="admin-table__actions"><button type="button" class="btn btn--outline btn--sm" data-admin-edit="schedule" data-id="' + esc(slot.id) + '" data-group-id="' + esc(groupId) + '">Изменить</button></td>' +
        '</tr>'
      );
    }).join('');

    const table = rows
      ? '<div class="table-scroll"><table class="admin-table"><thead><tr><th>№</th><th>День</th><th>Пара</th><th>Поток и группы</th><th>Дисциплина и преподаватель</th><th>Тип</th><th>Аудитория</th><th><span class="sr-only">Действия</span></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      : '<div class="empty"><p class="empty__title">В расписании группы пока нет пар</p><p class="empty__text">Нажмите «Добавить пару», чтобы поставить поток в сетку.</p></div>';

    return (
      '<section class="sheet admin-sheet" aria-label="Расписание группы">' +
        '<div class="sheet__top">' +
          '<div class="sheet__title"><span class="sheet__name">Расписание группы</span><span class="sheet__sub">' + slots.length + ' ' + J.plural(slots.length, 'пара', 'пары', 'пар') + ' в неделю</span></div>' +
          '<button type="button" class="btn btn--primary" data-admin-add="schedule" data-group-id="' + esc(groupId) + '">' + icon('plus') + 'Добавить пару</button>' +
        '</div>' +
        '<div class="admin-toolbar">' +
          '<div class="field field--group"><label class="field__label" for="adminScheduleGroup">Группа</label><div class="select-wrap"><select class="input" id="adminScheduleGroup">' + groupOptions + '</select></div></div>' +
        '</div>' +
        table +
      '</section>'
    );
  }

  function renderAdminStreamsSectionHtml() {
    const streams = (DATA.STREAMS || []).slice().sort(function (a, b) {
      return a.name.localeCompare(b.name, 'ru');
    });
    const rows = streams.map(function (stream, index) {
      const discipline = J.getDiscipline(stream.disciplineId);
      const teacher = J.getTeacher(stream.teacherId);
      const groups = (stream.groups || []).map(function (id) {
        const group = J.getGroup(id);
        return group ? group.code : id;
      }).join(', ');
      const students = (stream.groups || []).reduce(function (sum, id) {
        const group = J.getGroup(id);
        return sum + (group ? group.students.length : 0);
      }, 0);
      return (
        '<tr>' +
          '<td class="admin-table__num">' + (index + 1) + '</td>' +
          '<td><div class="admin-item-title">' + esc(stream.name) + '</div></td>' +
          '<td>' + esc(discipline ? discipline.name : '—') + '</td>' +
          '<td>' + esc(teacher ? teacher.name : '—') + '</td>' +
          '<td>' + esc(groups || '—') + '</td>' +
          '<td class="nowrap">' + students + ' ' + J.plural(students, 'студент', 'студента', 'студентов') + '</td>' +
          '<td class="admin-table__actions"><button type="button" class="btn btn--outline btn--sm" data-admin-edit="stream" data-id="' + esc(stream.id) + '">Изменить</button></td>' +
        '</tr>'
      );
    }).join('');

    return (
      '<section class="sheet admin-sheet" aria-label="Потоки">' +
        '<div class="sheet__top">' +
          '<div class="sheet__title"><span class="sheet__name">Потоки</span><span class="sheet__sub">' + streams.length + ' ' + J.plural(streams.length, 'поток', 'потока', 'потоков') + ' · несколько групп на одной паре</span></div>' +
          '<button type="button" class="btn btn--primary" data-admin-add="stream">' + icon('plus') + 'Добавить поток</button>' +
        '</div>' +
        (rows
          ? '<div class="table-scroll"><table class="admin-table"><thead><tr><th>№</th><th>Поток</th><th>Дисциплина</th><th>Преподаватель</th><th>Группы</th><th>Студентов</th><th><span class="sr-only">Действия</span></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
          : '<div class="empty"><p class="empty__title">Потоков пока нет</p><p class="empty__text">Добавьте поток, чтобы объединить группы на одной паре.</p></div>') +
        '<div class="admin-footnote">Поток объединяет одну или несколько групп у одного преподавателя. Вместимость аудитории проверяется при постановке пары в расписание и при добавлении занятия.</div>' +
      '</section>'
    );
  }

  function renderAdminRoomsSectionHtml() {
    const rooms = DATA.ROOMS || [];
    const rows = rooms.map(function (room, index) {
      const usedSlots = DATA.GROUPS.reduce(function (sum, group) {
        return sum + (DATA.SCHEDULE[group.id] || []).filter(function (slot) { return slot.room === room.name; }).length;
      }, 0);
      return (
        '<tr>' +
          '<td class="admin-table__num">' + (index + 1) + '</td>' +
          '<td class="admin-item-title">' + esc(room.name) + '</td>' +
          '<td>' + room.capacity + ' мест</td>' +
          '<td class="nowrap">' + usedSlots + '</td>' +
          '<td class="admin-table__actions"><button type="button" class="btn btn--outline btn--sm" data-admin-edit="room" data-name="' + esc(room.name) + '">Изменить</button></td>' +
        '</tr>'
      );
    }).join('');

    return (
      '<section class="sheet admin-sheet" aria-label="Аудитории">' +
        '<div class="sheet__top">' +
          '<div class="sheet__title"><span class="sheet__name">Аудитории</span><span class="sheet__sub">' + rooms.length + ' ' + J.plural(rooms.length, 'аудитория', 'аудитории', 'аудиторий') + ' · вместимость для проверки потока</span></div>' +
          '<button type="button" class="btn btn--primary" data-admin-add="room">' + icon('plus') + 'Добавить аудиторию</button>' +
        '</div>' +
        (rows
          ? '<div class="table-scroll"><table class="admin-table"><thead><tr><th>№</th><th>Аудитория</th><th>Вместимость</th><th>Пар в неделю</th><th><span class="sr-only">Действия</span></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
          : '<div class="empty"><p class="empty__title">Аудиторий пока нет</p><p class="empty__text">Добавьте первую аудиторию.</p></div>') +
      '</section>'
    );
  }

  function renderAdminDepartmentsSectionHtml() {
    const rows = DATA.DEPARTMENTS.map(function (dept, index) {
      return (
        '<tr>' +
          '<td class="admin-table__num">' + (index + 1) + '</td>' +
          '<td class="nowrap"><strong>' + esc(dept.short) + '</strong></td>' +
          '<td>' + esc(dept.name) + '</td>' +
          '<td>' + esc(dept.head || '—') + '</td>' +
          '<td class="nowrap">' + esc(dept.room || '—') + '</td>' +
          '<td class="admin-table__actions"><button type="button" class="btn btn--outline btn--sm" data-admin-edit="department" data-id="' + esc(dept.id) + '">Изменить</button></td>' +
        '</tr>'
      );
    }).join('');

    return (
      '<section class="sheet admin-sheet" aria-label="Кафедры">' +
        '<div class="sheet__top">' +
          '<div class="sheet__title"><span class="sheet__name">Кафедры</span><span class="sheet__sub">' + DATA.DEPARTMENTS.length + ' ' + J.plural(DATA.DEPARTMENTS.length, 'кафедра', 'кафедры', 'кафедр') + '</span></div>' +
          '<button type="button" class="btn btn--primary" data-admin-add="department">' + icon('plus') + 'Добавить кафедру</button>' +
        '</div>' +
        (rows
          ? '<div class="table-scroll"><table class="admin-table"><thead><tr><th>№</th><th>Кратко</th><th>Название</th><th>Заведующий</th><th>Кабинет</th><th><span class="sr-only">Действия</span></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
          : '<div class="empty"><p class="empty__title">Кафедр пока нет</p><p class="empty__text">Добавьте первую кафедру.</p></div>') +
      '</section>'
    );
  }

  function renderAdminTeachersSectionHtml() {
    const rows = DATA.TEACHERS.map(function (teacher, index) {
      const depts = (teacher.departments || []).map(function (id) {
        const dept = J.getDepartment(id);
        return dept ? dept.short : id;
      }).join(', ');
      const degree = [teacher.degree, teacher.title].filter(Boolean).join(', ') || '—';
      return (
        '<tr>' +
          '<td class="admin-table__num">' + (index + 1) + '</td>' +
          '<td><div class="admin-item-title">' + esc(teacher.name) + '</div>' + (teacher.practice ? '<div class="admin-item-sub">практик</div>' : '') + '</td>' +
          '<td>' + esc(formatPosition(teacher.position)) + '</td>' +
          '<td>' + esc(degree) + '</td>' +
          '<td class="nowrap">' + esc(depts) + '</td>' +
          '<td>' + (teacher.email ? '<a class="email-link" href="mailto:' + esc(teacher.email) + '">' + esc(teacher.email) + '</a>' : '<span class="muted">не указан</span>') + '</td>' +
          '<td class="admin-table__actions"><button type="button" class="btn btn--outline btn--sm" data-admin-edit="teacher" data-id="' + esc(teacher.id) + '">Изменить</button></td>' +
        '</tr>'
      );
    }).join('');

    return (
      '<section class="sheet admin-sheet" aria-label="Преподаватели">' +
        '<div class="sheet__top">' +
          '<div class="sheet__title"><span class="sheet__name">Преподаватели</span><span class="sheet__sub">' + DATA.TEACHERS.length + ' ' + J.plural(DATA.TEACHERS.length, 'человек', 'человека', 'человек') + '</span></div>' +
          '<button type="button" class="btn btn--primary" data-admin-add="teacher">' + icon('plus') + 'Добавить преподавателя</button>' +
        '</div>' +
        (rows
          ? '<div class="table-scroll"><table class="admin-table admin-table--teachers"><thead><tr><th>№</th><th>ФИО</th><th>Должность</th><th>Степень и звание</th><th>Кафедры</th><th>E-mail</th><th><span class="sr-only">Действия</span></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
          : '<div class="empty"><p class="empty__title">Преподавателей пока нет</p><p class="empty__text">Добавьте первого преподавателя.</p></div>') +
      '</section>'
    );
  }

  function renderAdminGroupsSectionHtml() {
    const totalStudents = DATA.GROUPS.reduce(function (sum, group) { return sum + group.students.length; }, 0);
    const blocks = DATA.GROUPS.map(function (group) {
      const dept = J.getDepartment(group.departmentId);
      const studentRows = group.students.map(function (student, studentIndex) {
        return (
          '<tr>' +
            '<td class="admin-table__num">' + (studentIndex + 1) + '</td>' +
            '<td>' + esc(student.name) + '</td>' +
            '<td class="nowrap">' + (student.starosta ? '<span class="status-text status-text--ok">староста</span>' : '—') + '</td>' +
            '<td class="admin-table__actions"><button type="button" class="btn btn--outline btn--sm" data-admin-edit="student" data-group-id="' + esc(group.id) + '" data-id="' + esc(student.id) + '">Изменить</button></td>' +
          '</tr>'
        );
      }).join('');

      return (
        '<div class="admin-group">' +
          '<div class="admin-group__head">' +
            '<div>' +
              '<div class="admin-group__code">' + esc(group.code) + '</div>' +
              '<div class="admin-group__meta">' + esc(group.programCode) + ' · ' + esc(group.programName) + ' · ' + group.course + ' курс · кафедра ' + esc(dept ? dept.short : '—') + '</div>' +
            '</div>' +
            '<div class="admin-row-actions">' +
              '<button type="button" class="btn btn--outline btn--sm" data-admin-add="student" data-group-id="' + esc(group.id) + '">' + icon('plus') + 'Студент</button>' +
              '<button type="button" class="btn btn--outline btn--sm" data-admin-edit="group" data-id="' + esc(group.id) + '">Изменить группу</button>' +
            '</div>' +
          '</div>' +
          (studentRows
            ? '<div class="table-scroll"><table class="admin-table"><thead><tr><th>№</th><th>Студент</th><th>Староста</th><th><span class="sr-only">Действия</span></th></tr></thead><tbody>' + studentRows + '</tbody></table></div>'
            : '<p class="admin-empty-row">В группе пока нет студентов.</p>') +
        '</div>'
      );
    }).join('');

    return (
      '<section class="sheet admin-sheet" aria-label="Группы и студенты">' +
        '<div class="sheet__top">' +
          '<div class="sheet__title"><span class="sheet__name">Группы и студенты</span><span class="sheet__sub">' + DATA.GROUPS.length + ' ' + J.plural(DATA.GROUPS.length, 'группа', 'группы', 'групп') + ' · ' + totalStudents + ' ' + J.plural(totalStudents, 'студент', 'студента', 'студентов') + '</span></div>' +
          '<button type="button" class="btn btn--primary" data-admin-add="group">' + icon('plus') + 'Добавить группу</button>' +
        '</div>' +
        (blocks || '<div class="empty"><p class="empty__title">Групп пока нет</p><p class="empty__text">Добавьте первую учебную группу.</p></div>') +
      '</section>'
    );
  }

  function renderAdminDisciplinesSectionHtml() {
    const rows = DATA.DISCIPLINES.map(function (discipline, index) {
      const teacherNames = J.getDisciplineTeachers(discipline).map(function (t) { return t.name; }).join(', ');
      const dept = J.getDepartment(discipline.departmentId);
      const groups = (discipline.groups || []).map(function (id) {
        const group = J.getGroup(id);
        return group ? group.code : id;
      }).join(', ');
      return (
        '<tr>' +
          '<td class="admin-table__num">' + (index + 1) + '</td>' +
          '<td><div class="admin-item-title">' + esc(discipline.name) + '</div>' + (discipline.shortName && discipline.shortName !== discipline.name ? '<div class="admin-item-sub">' + esc(discipline.shortName) + '</div>' : '') + '</td>' +
          '<td>' + esc(teacherNames || '—') + '</td>' +
          '<td class="nowrap">' + esc(dept ? dept.short : '—') + '</td>' +
          '<td>' + esc(groups || '—') + '</td>' +
          '<td class="nowrap">' + esc(discipline.control || '—') + '</td>' +
          '<td class="admin-table__actions"><button type="button" class="btn btn--outline btn--sm" data-admin-edit="discipline" data-id="' + esc(discipline.id) + '">Изменить</button></td>' +
        '</tr>'
      );
    }).join('');

    return (
      '<section class="sheet admin-sheet" aria-label="Дисциплины">' +
        '<div class="sheet__top">' +
          '<div class="sheet__title"><span class="sheet__name">Дисциплины</span><span class="sheet__sub">' + DATA.DISCIPLINES.length + ' ' + J.plural(DATA.DISCIPLINES.length, 'дисциплина', 'дисциплины', 'дисциплин') + '</span></div>' +
          '<button type="button" class="btn btn--primary" data-admin-add="discipline">' + icon('plus') + 'Добавить дисциплину</button>' +
        '</div>' +
        (rows
          ? '<div class="table-scroll"><table class="admin-table admin-table--disciplines"><thead><tr><th>№</th><th>Дисциплина</th><th>Преподаватели</th><th>Кафедра</th><th>Группы</th><th>Контроль</th><th><span class="sr-only">Действия</span></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
          : '<div class="empty"><p class="empty__title">Дисциплин пока нет</p><p class="empty__text">Добавьте первую дисциплину.</p></div>') +
      '</section>'
    );
  }

  function renderAdminBellsSectionHtml() {
    const rows = DATA.BELLS.map(function (bell) {
      return (
        '<tr>' +
          '<td class="admin-table__num">' + esc(bell.roman) + '</td>' +
          '<td class="admin-item-title">' + esc(bell.start) + '–' + esc(bell.end) + '</td>' +
          '<td>' + (bell.breakMinutes ? bell.breakMinutes + ' мин' : '—') + '</td>' +
          '<td class="admin-table__actions"><button type="button" class="btn btn--outline btn--sm" data-admin-edit="bell" data-pair="' + bell.pair + '">Изменить</button></td>' +
        '</tr>'
      );
    }).join('');

    return (
      '<section class="sheet admin-sheet" aria-label="Звонки">' +
        '<div class="sheet__top">' +
          '<div class="sheet__title"><span class="sheet__name">Звонки</span><span class="sheet__sub">во все дни недели — ' + DATA.BELLS.length + ' ' + J.plural(DATA.BELLS.length, 'пара', 'пары', 'пар') + '</span></div>' +
        '</div>' +
        '<div class="table-scroll"><table class="admin-table admin-table--bells"><thead><tr><th>Пара</th><th>Время</th><th>Перерыв после пары</th><th><span class="sr-only">Действия</span></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<div class="admin-footnote">Время звонков одинаково для всех дней недели (пн–сб). Сервер проверяет отсутствие пересечений между соседними парами.</div>' +
      '</section>'
    );
  }

  function renderAdminHtml() {
    if (!ui.adminLoggedIn) return renderAdminLoginHtml();

    const tab = ui.route.adminTab || 'schedule';
    let sectionHtml;
    if (tab === 'streams') sectionHtml = renderAdminStreamsSectionHtml();
    else if (tab === 'departments') sectionHtml = renderAdminDepartmentsSectionHtml();
    else if (tab === 'teachers') sectionHtml = renderAdminTeachersSectionHtml();
    else if (tab === 'groups') sectionHtml = renderAdminGroupsSectionHtml();
    else if (tab === 'disciplines') sectionHtml = renderAdminDisciplinesSectionHtml();
    else if (tab === 'rooms') sectionHtml = renderAdminRoomsSectionHtml();
    else if (tab === 'bells') sectionHtml = renderAdminBellsSectionHtml();
    else sectionHtml = renderAdminScheduleSectionHtml();

    const headAside =
      '<button type="button" class="btn btn--outline" id="adminBackupBtn">' + icon('download') + 'Бэкап JSON</button>' +
      '<button type="button" class="btn btn--outline" id="adminRestoreBtn">Импорт JSON</button>' +
      '<button type="button" class="btn btn--outline" id="adminResetDataBtn">Сбросить всё</button>' +
      '<button type="button" class="btn btn--outline" id="adminLogoutBtn">Выйти</button>';

    const userName = ui.adminUser ? ui.adminUser.username : 'admin';

    return (
      pageHeadHtml('Админ-панель', 'Админ-панель', 'Расписание групп, кафедры, преподаватели, студенты, дисциплины и звонки. Все изменения сохраняются в базе данных SQLite на сервере.', headAside) +
      renderAdminTabsHtml(tab) +
      '<div class="notice">Вы вошли как <strong>' + esc(userName) + '</strong> (серверная сессия). Удаление группы или дисциплины каскадно очищает связанные пары и занятия в БД.</div>' +
      sectionHtml +
      pageFooterHtml()
    );
  }

  /* --- открытие и заполнение общей формы (по id) --- */

  function getFirstFreeAdminPair(groupId, dayId, excludeSlotId) {
    const pairs = J.getDayPairs(dayId);
    const slots = DATA.SCHEDULE[groupId] || [];
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i];
      const busy = slots.some(function (slot) {
        return slot.id !== excludeSlotId && slot.day === dayId && slot.pair === pair;
      });
      if (!busy) return pair;
    }
    return pairs.length ? pairs[0] : 1;
  }

  function collectAllScheduleSlots() {
    const seen = {};
    const list = [];
    DATA.GROUPS.forEach(function (group) {
      (DATA.SCHEDULE[group.id] || []).forEach(function (slot) {
        if (seen[slot.id]) return;
        seen[slot.id] = true;
        list.push(slot);
      });
    });
    return list;
  }

  function refreshAdminSchedulePairOptions(preferredPair) {
    if (!adminModalState || adminModalState.type !== 'schedule') return;
    const pairSelect = document.getElementById('af-pair');
    if (!pairSelect) return;
    const streamId = adminFieldValue('af-stream');
    const stream = J.getStream(streamId);
    const day = Number(adminFieldValue('af-day'));
    const roomName = adminFieldValue('af-room');
    const room = (DATA.ROOMS || []).find(function (r) { return r.name === roomName; });
    if (!stream) return;

    const busy = {};
    collectAllScheduleSlots().forEach(function (slot) {
      if (slot.id === adminModalState.id || slot.day !== day) return;
      let reason = '';
      if (slot.streamId === streamId) reason = 'поток уже занят';
      else if (slot.teacherId === stream.teacherId) reason = 'занят преподаватель';
      else if ((slot.groupIds || []).some(function (id) { return stream.groups.indexOf(id) !== -1; })) reason = 'занята группа';
      else if (roomName && String(slot.room || '').toLowerCase() === String(roomName).toLowerCase()) reason = 'занята аудитория';
      if (reason) busy[slot.pair] = reason;
    });

    const freePairs = DATA.BELLS.filter(function (bell) { return !busy[bell.pair]; });
    const allowed = DATA.BELLS.map(function (bell) { return bell.pair; });
    const preferred = Number(preferredPair);
    let chosen;
    if (preferred && allowed.indexOf(preferred) !== -1 && !busy[preferred]) chosen = preferred;
    else if (freePairs.length) chosen = freePairs[0].pair;
    else if (preferred && allowed.indexOf(preferred) !== -1) chosen = preferred;
    else chosen = allowed[0];

    pairSelect.innerHTML = DATA.BELLS.map(function (bell) {
      const reason = busy[bell.pair];
      const disabled = Boolean(reason) && freePairs.length > 0 && bell.pair !== chosen;
      return '<option value="' + bell.pair + '"' + (disabled ? ' disabled' : '') + '>' +
        bell.roman + ' пара · ' + bell.start + '–' + bell.end + (reason ? ' — занято (' + reason + ')' : '') +
        '</option>';
    }).join('');
    pairSelect.value = String(chosen);

    const hint = document.getElementById('af-schedule-hint');
    if (hint) {
      const students = stream.groups.reduce(function (sum, id) {
        const group = J.getGroup(id);
        return sum + (group ? group.students.length : 0);
      }, 0);
      const groupsText = stream.groups.map(function (id) {
        const group = J.getGroup(id);
        return group ? group.code : id;
      }).join(', ');
      const teacher = J.getTeacher(stream.teacherId);
      let text = 'Поток: группы ' + groupsText + ' · студентов: ' + students +
        (room ? ' · мест в аудитории ' + room.name + ': ' + room.capacity : '') +
        (teacher ? ' · преподаватель: ' + shortPersonName(teacher.name).replace(/\.$/, '') : '');
      if (room && students > room.capacity) {
        text += '. Внимание: студентов больше, чем мест в аудитории!';
      }
      hint.textContent = text;
      hint.className = 'field-hint' + (room && students > room.capacity ? ' field-hint--warn' : '');
    }
  }

  function streamAutoName(discipline, groupIds) {
    if (!discipline) return '';
    const codes = groupIds.map(function (id) {
      const group = J.getGroup(id);
      return group ? group.code : id;
    }).sort(function (a, b) { return a.localeCompare(b, 'ru'); });
    return (discipline.shortName || discipline.name) + ' — ' + codes.join(', ');
  }

  function getSelectedStreamGroupIds() {
    return DATA.GROUPS.map(function (g) { return g.id; }).filter(function (id) {
      return adminFieldChecked('af-stream-group-' + id);
    });
  }

  function refreshAdminStreamNameField() {
    if (!adminModalState || adminModalState.type !== 'stream' || adminModalState.streamNameTouched) return;
    const input = document.getElementById('af-stream-name');
    if (!input) return;
    const discipline = J.getDiscipline(adminFieldValue('af-stream-disc'));
    const groupIds = getSelectedStreamGroupIds();
    if (!discipline || !groupIds.length) return;
    input.value = streamAutoName(discipline, groupIds);
  }

  function refreshAdminStreamTeacherSelect(preferredTeacherId) {
    if (!adminModalState || adminModalState.type !== 'stream') return;
    const select = document.getElementById('af-stream-teacher');
    if (!select) return;
    const discipline = J.getDiscipline(adminFieldValue('af-stream-disc'));
    const teachers = J.getDisciplineTeachers(discipline);
    const current = preferredTeacherId || select.value;
    select.innerHTML = teachers.map(function (teacher) {
      return '<option value="' + esc(teacher.id) + '">' + esc(teacher.name) + '</option>';
    }).join('');
    if (teachers.some(function (t) { return t.id === current; })) select.value = current;
    else if (teachers[0]) select.value = teachers[0].id;
  }

  function updateAdminStreamHint() {
    if (!adminModalState || adminModalState.type !== 'stream') return;
    const hint = document.getElementById('af-stream-hint');
    if (!hint) return;
    const groups = DATA.GROUPS.map(function (g) { return g.id; }).filter(function (id) {
      return adminFieldChecked('af-stream-group-' + id);
    });
    const students = groups.reduce(function (sum, id) {
      const group = J.getGroup(id);
      return sum + (group ? group.students.length : 0);
    }, 0);
    const discipline = J.getDiscipline(adminFieldValue('af-stream-disc'));
    const teachers = J.getDisciplineTeachers(discipline);
    hint.textContent = 'Групп: ' + groups.length + ' · студентов в потоке: ' + students +
      (teachers.length > 1 ? ' · у дисциплины ' + teachers.length + ' преподавателя' : '');
  }

  function handleAdminFormChange(event) {
    const id = event.target && event.target.id;
    if (!adminModalState || !id) return;
    if (adminModalState.type === 'schedule' && (id === 'af-stream' || id === 'af-day' || id === 'af-room')) {
      refreshAdminSchedulePairOptions(Number(adminFieldValue('af-pair')) || null);
    } else if (adminModalState.type === 'stream') {
      if (id === 'af-stream-disc') {
        refreshAdminStreamTeacherSelect();
        updateAdminStreamHint();
        refreshAdminStreamNameField();
      } else if (id.indexOf('af-stream-group-') === 0) {
        updateAdminStreamHint();
        refreshAdminStreamNameField();
      }
    }
  }

  function handleAdminFormInput(event) {
    if (adminModalState && adminModalState.type === 'stream' &&
        event && event.target && event.target.id === 'af-stream-name') {
      adminModalState.streamNameTouched = event.target.value.trim() !== '';
    }
  }

  function openAdminModal(type, mode, payload, trigger) {
    const data = payload || {};
    const ctx = {
      type: type,
      mode: mode,
      id: data.id || null,
      pair: data.pair || null,
      name: data.name || null,
      groupId: data.groupId || ui.adminScheduleGroup || (DATA.GROUPS[0] ? DATA.GROUPS[0].id : null)
    };

    let eyebrow = 'Админ-панель';
    let title = '';
    let sub = '';
    let fields = '';

    if (type === 'schedule') {
      if (!DATA.DISCIPLINES.length) { showToast('Сначала добавьте хотя бы одну дисциплину', 'warn'); return; }
      if (!(DATA.STREAMS || []).length) { showToast('Сначала создайте поток в разделе «Потоки»', 'warn'); return; }
      const group = J.getGroup(ctx.groupId);
      if (!group) return;
      const slots = collectAllScheduleSlots();
      const existing = mode === 'edit' ? slots.find(function (s) { return s.id === ctx.id; }) : null;
      if (mode === 'edit' && !existing) return;

      const streamsForGroup = (DATA.STREAMS || []).filter(function (stream) {
        return stream.groups.indexOf(group.id) !== -1;
      });
      const editableStreams = existing
        ? DATA.STREAMS.filter(function (s) { return s.id === existing.streamId || s.groups.indexOf(group.id) !== -1; })
        : streamsForGroup;
      if (!editableStreams.length) {
        showToast('У группы нет потоков. Создайте поток в разделе «Потоки».', 'warn');
        return;
      }

      const day = existing ? existing.day : 1;
      const streamId = existing ? existing.streamId : editableStreams[0].id;
      const typeValue = existing ? existing.type : 'lecture';
      const room = existing ? (existing.room || '') : ((DATA.ROOMS && DATA.ROOMS[0]) ? DATA.ROOMS[0].name : '');
      ctx.preferredPair = existing ? existing.pair : null;

      eyebrow = 'Расписание группы ' + group.code;
      title = existing ? 'Изменить пару' : 'Добавить пару';
      sub = group.programName;

      const streamOptions = editableStreams.map(function (stream) {
        const discipline = J.getDiscipline(stream.disciplineId);
        const teacher = J.getTeacher(stream.teacherId);
        const codes = stream.groups.map(function (id) {
          const g = J.getGroup(id);
          return g ? g.code : id;
        }).join(', ');
        return {
          value: stream.id,
          label: (discipline ? discipline.name : '—') + ' · ' + (teacher ? shortPersonName(teacher.name) : '—') + ' · ' + codes
        };
      });

      fields =
        afSelect('af-stream', 'Поток (дисциплина, преподаватель, группы)', streamId, streamOptions) +
        '<div class="form-row">' +
          afSelect('af-day', 'День недели', day, DATA.DAYS.map(function (d) { return { value: d.id, label: d.full }; })) +
          afSelect('af-pair', 'Пара', '', DATA.BELLS.map(function (bell) { return { value: bell.pair, label: bell.roman + ' пара · ' + bell.start + '–' + bell.end }; })) +
        '</div>' +
        '<div class="form-row">' +
          afSelect('af-room', 'Аудитория', room, (DATA.ROOMS || []).map(function (r) { return { value: r.name, label: r.name + ' · ' + r.capacity + ' мест' }; })) +
          afSelect('af-type', 'Тип занятия', typeValue, Object.keys(DATA.LESSON_TYPES).map(function (key) { return { value: key, label: DATA.LESSON_TYPES[key].label }; })) +
        '</div>' +
        '<p class="field-hint" id="af-schedule-hint"></p>';
    } else if (type === 'stream') {
      if (!DATA.DISCIPLINES.length) { showToast('Сначала добавьте дисциплину', 'warn'); return; }
      if (!DATA.GROUPS.length) { showToast('Сначала добавьте группу', 'warn'); return; }
      const existing = mode === 'edit' ? J.getStream(ctx.id) : null;
      if (mode === 'edit' && !existing) return;
      const disciplineId = existing && J.getDiscipline(existing.disciplineId)
        ? existing.disciplineId
        : DATA.DISCIPLINES[0].id;
      const discipline = J.getDiscipline(disciplineId);
      const teachers = J.getDisciplineTeachers(discipline);
      if (!teachers.length) { showToast('У дисциплины нет преподавателей', 'warn'); return; }
      const teacherId = existing && teachers.some(function (t) { return t.id === existing.teacherId; })
        ? existing.teacherId
        : teachers[0].id;
      const selectedGroups = existing ? existing.groups.slice() : [DATA.GROUPS[0].id];
      const oldAutoName = existing ? streamAutoName(discipline, existing.groups) : '';
      ctx.streamNameTouched = Boolean(existing && existing.name !== oldAutoName);
      eyebrow = 'Потоки';
      title = existing ? 'Изменить поток' : 'Добавить поток';
      sub = 'Несколько групп на одной паре у одного преподавателя';
      fields =
        afInput('af-stream-name', 'Название потока (необязательно)', existing ? existing.name : '', { placeholder: 'Например, Поток ПИ-24 + ЭЭ-24' }) +
        '<div class="form-row">' +
          afSelect('af-stream-disc', 'Дисциплина', disciplineId, DATA.DISCIPLINES.map(function (d) { return { value: d.id, label: d.name }; })) +
          afSelect('af-stream-teacher', 'Преподаватель', teacherId, teachers.map(function (t) { return { value: t.id, label: t.name }; })) +
        '</div>' +
        afChecks('af-stream-group', 'Группы в потоке', selectedGroups, DATA.GROUPS.map(function (g) { return { value: g.id, label: g.code + ' · ' + g.programName + ' (' + g.students.length + ' студ.)' }; })) +
        '<p class="field-hint" id="af-stream-hint"></p>';
    } else if (type === 'room') {
      const existing = mode === 'edit' ? (DATA.ROOMS || []).find(function (r) { return r.name === ctx.name; }) : null;
      if (mode === 'edit' && !existing) return;
      eyebrow = 'Аудитории';
      title = existing ? 'Изменить аудиторию' : 'Добавить аудиторию';
      sub = 'Номер аудитории и количество мест для проверки потока';
      fields =
        (existing
          ? '<div class="field"><div class="field__label">Аудитория</div><div class="admin-item-title">' + esc(existing.name) + '</div></div>'
          : afInput('af-room-name', 'Номер аудитории', '', { placeholder: 'Например, 310' })) +
        afInput('af-room-capacity', 'Количество мест', existing ? existing.capacity : 30, { type: 'number', min: 1, max: 500 });
    } else if (type === 'department') {
      const existing = mode === 'edit' ? J.getDepartment(ctx.id) : null;
      if (mode === 'edit' && !existing) return;
      eyebrow = 'Кафедры';
      title = existing ? 'Изменить кафедру' : 'Добавить кафедру';
      sub = 'Краткое и полное название, заведующий, кабинет';
      fields =
        '<div class="form-row">' +
          afInput('af-dept-short', 'Краткое название', existing ? existing.short : '', { placeholder: 'Например, МиЕ' }) +
          afInput('af-dept-room', 'Кабинет', existing ? existing.room : '', { placeholder: 'Например, 132а' }) +
        '</div>' +
        afInput('af-dept-name', 'Полное название', existing ? existing.name : '', { placeholder: 'Кафедра математики и естествознания' }) +
        afInput('af-dept-head', 'Заведующий кафедрой', existing ? existing.head : '', { placeholder: 'Фамилия Имя Отчество' });
    } else if (type === 'teacher') {
      const existing = mode === 'edit' ? J.getTeacher(ctx.id) : null;
      if (mode === 'edit' && !existing) return;
      eyebrow = 'Преподаватели';
      title = existing ? 'Изменить преподавателя' : 'Добавить преподавателя';
      sub = 'ФИО, должность, степень, звание и кафедры';
      fields =
        afInput('af-name', 'ФИО', existing ? existing.name : '', { placeholder: 'Фамилия Имя Отчество' }) +
        '<div class="form-row">' +
          afInput('af-position', 'Должность', existing ? existing.position : 'доцент') +
          afInput('af-email', 'E-mail', existing ? existing.email : '', { type: 'email', placeholder: 'name@example.ru' }) +
        '</div>' +
        '<div class="form-row">' +
          afInput('af-degree', 'Учёная степень', existing ? existing.degree : '', { placeholder: 'к.т.н.' }) +
          afInput('af-title', 'Учёное звание', existing ? existing.title : '', { placeholder: 'доцент' }) +
        '</div>' +
        afChecks('af-dept', 'Кафедры', existing ? existing.departments : [DATA.DEPARTMENTS[0].id], DATA.DEPARTMENTS.map(function (d) { return { value: d.id, label: d.short + ' — ' + d.name }; })) +
        afCheckbox('af-practice', 'Практик (представитель производства)', existing ? !!existing.practice : false);
    } else if (type === 'group') {
      const existing = mode === 'edit' ? J.getGroup(ctx.id) : null;
      if (mode === 'edit' && !existing) return;
      eyebrow = 'Группы и студенты';
      title = existing ? 'Изменить группу' : 'Добавить группу';
      sub = existing ? existing.code + ' · ' + existing.students.length + ' ' + J.plural(existing.students.length, 'студент', 'студента', 'студентов') : 'Новая учебная группа';
      fields =
        '<div class="form-row">' +
          afInput('af-code', 'Код группы', existing ? existing.code : '', { placeholder: 'Например, ИС-25' }) +
          afInput('af-course', 'Курс', existing ? existing.course : 1, { type: 'number', min: 1, max: 6 }) +
        '</div>' +
        '<div class="form-row">' +
          afInput('af-program-code', 'Код направления', existing ? existing.programCode : '', { placeholder: '09.03.03' }) +
          afInput('af-program-name', 'Направление подготовки', existing ? existing.programName : '', { placeholder: 'Прикладная информатика' }) +
        '</div>' +
        '<div class="form-row">' +
          afSelect('af-department', 'Кафедра', existing ? existing.departmentId : DATA.DEPARTMENTS[0].id, DATA.DEPARTMENTS.map(function (d) { return { value: d.id, label: d.short + ' — ' + d.name }; })) +
          afSelect('af-color', 'Цвет в расписании', existing ? existing.color : 'blue', ADMIN_TONES) +
        '</div>';
    } else if (type === 'student') {
      const group = J.getGroup(ctx.groupId);
      if (!group) return;
      const existing = mode === 'edit' ? group.students.find(function (s) { return s.id === ctx.id; }) : null;
      if (mode === 'edit' && !existing) return;
      eyebrow = 'Группа ' + group.code;
      title = existing ? 'Изменить студента' : 'Добавить студента';
      sub = group.programName + ' · ' + group.students.length + ' ' + J.plural(group.students.length, 'студент', 'студента', 'студентов');
      fields =
        afInput('af-student-name', 'ФИО студента', existing ? existing.name : '', { placeholder: 'Фамилия Имя Отчество' }) +
        afCheckbox('af-starosta', 'Староста группы', existing ? !!existing.starosta : false);
    } else if (type === 'discipline') {
      if (!DATA.TEACHERS.length) { showToast('Сначала добавьте преподавателя', 'warn'); return; }
      const existing = mode === 'edit' ? J.getDiscipline(ctx.id) : null;
      if (mode === 'edit' && !existing) return;
      eyebrow = 'Дисциплины';
      title = existing ? 'Изменить дисциплину' : 'Добавить дисциплину';
      sub = 'Название, преподаватели, кафедра, группы и форма контроля';
      const selectedTeachers = existing
        ? J.getDisciplineTeacherIds(existing).filter(function (id) { return Boolean(J.getTeacher(id)); })
        : [DATA.TEACHERS[0].id];
      const selectedGroups = existing ? existing.groups.slice() : (DATA.GROUPS[0] ? [DATA.GROUPS[0].id] : []);
      fields =
        '<div class="form-row">' +
          afInput('af-disc-name', 'Название дисциплины', existing ? existing.name : '', { placeholder: 'Например, Базы данных' }) +
          afInput('af-disc-short', 'Краткое название для расписания', existing ? existing.shortName : '', { placeholder: 'Необязательно' }) +
        '</div>' +
        '<div class="form-row">' +
          afSelect('af-disc-department', 'Кафедра', existing ? existing.departmentId : DATA.DEPARTMENTS[0].id, DATA.DEPARTMENTS.map(function (d) { return { value: d.id, label: d.short + ' — ' + d.name }; })) +
          afSelect('af-disc-color', 'Цвет в расписании', existing ? existing.color : 'blue', ADMIN_TONES) +
        '</div>' +
        afSelect('af-disc-control', 'Форма контроля', existing ? existing.control : 'Экзамен', ADMIN_CONTROLS.map(function (c) { return { value: c, label: c }; })) +
        afChecks('af-disc-teacher', 'Преподаватели дисциплины (можно несколько)', selectedTeachers, DATA.TEACHERS.map(function (t) { return { value: t.id, label: t.name + (t.position ? ' · ' + formatPosition(t.position) : '') }; })) +
        afChecks('af-disc-group', 'Группы, в которых ведётся дисциплина', selectedGroups, DATA.GROUPS.map(function (g) { return { value: g.id, label: g.code + ' · ' + g.programName }; })) +
        afTextarea('af-disc-topics', 'Темы занятий (по одной в строке, необязательно)', existing && existing.topics ? existing.topics.join('\n') : '', 4);
    } else if (type === 'bell') {
      const existing = DATA.BELLS.find(function (b) { return b.pair === Number(ctx.pair); });
      if (!existing) return;
      eyebrow = 'Звонки · ' + existing.roman + ' пара';
      title = 'Изменить время пары';
      sub = 'Время действует во все дни недели (пн–сб)';
      fields =
        '<div class="form-row">' +
          afInput('af-bell-start', 'Начало пары', existing.start, { type: 'time' }) +
          afInput('af-bell-end', 'Конец пары', existing.end, { type: 'time' }) +
        '</div>' +
        afInput('af-bell-break', 'Перерыв после пары, минут', existing.breakMinutes, { type: 'number', min: 0, max: 180 });
    } else {
      return;
    }

    adminModalState = ctx;
    adminDeleteArmed = false;

    els.adminModalEyebrow.textContent = eyebrow;
    els.adminModalTitle.textContent = title;
    els.adminModalSub.textContent = sub;
    els.adminFormFields.innerHTML = fields;
    els.adminFormError.hidden = true;
    els.adminFormError.textContent = '';
    els.adminSubmitBtn.textContent = mode === 'edit' ? 'Сохранить' : 'Добавить';
    els.adminDeleteBtn.hidden = !(mode === 'edit' && type !== 'bell');
    resetAdminDeleteButton();

    if (type === 'schedule') refreshAdminSchedulePairOptions(ctx.preferredPair);
    else if (type === 'stream') {
      updateAdminStreamHint();
      refreshAdminStreamNameField();
    }

    openModal('adminModal', trigger);
  }

  /* --- сохранение формы (через API) --- */

  function adminFieldValue(id) {
    const el = document.getElementById(id);
    return el ? el.value : '';
  }

  function adminFieldChecked(id) {
    const el = document.getElementById(id);
    return !!(el && el.checked);
  }

  async function handleAdminSubmit(event) {
    event.preventDefault();
    if (!adminModalState) return;
    const ctx = adminModalState;

    try {
      if (ctx.type === 'schedule') {
        const body = {
          streamId: adminFieldValue('af-stream'),
          day: Number(adminFieldValue('af-day')),
          pair: Number(adminFieldValue('af-pair')),
          type: adminFieldValue('af-type'),
          room: adminFieldValue('af-room').trim()
        };
        if (ctx.mode === 'edit') await API.updateScheduleSlot(ctx.id, body);
        else await API.createScheduleSlot(body);
        return await finishAdminChange(ctx.mode === 'edit' ? 'Пара в расписании изменена' : 'Пара добавлена в расписание');
      }

      if (ctx.type === 'stream') {
        const groups = DATA.GROUPS.map(function (g) { return g.id; }).filter(function (id) {
          return adminFieldChecked('af-stream-group-' + id);
        });
        const body = {
          name: adminFieldValue('af-stream-name').trim(),
          disciplineId: adminFieldValue('af-stream-disc'),
          teacherId: adminFieldValue('af-stream-teacher'),
          groups: groups
        };
        if (ctx.mode === 'edit') await API.updateStream(ctx.id, body);
        else await API.createStream(body);
        return await finishAdminChange(ctx.mode === 'edit' ? 'Поток сохранён' : 'Поток добавлен');
      }

      if (ctx.type === 'room') {
        const body = { capacity: Number(adminFieldValue('af-room-capacity')) };
        if (ctx.mode === 'edit') {
          await API.updateRoom(ctx.name, body);
        } else {
          body.name = adminFieldValue('af-room-name').trim();
          await API.createRoom(body);
        }
        return await finishAdminChange(ctx.mode === 'edit' ? 'Аудитория сохранена' : 'Аудитория добавлена');
      }

      if (ctx.type === 'department') {
        const body = {
          short: adminFieldValue('af-dept-short').trim(),
          name: adminFieldValue('af-dept-name').trim(),
          head: adminFieldValue('af-dept-head').trim(),
          room: adminFieldValue('af-dept-room').trim()
        };
        if (ctx.mode === 'edit') await API.updateDepartment(ctx.id, body);
        else await API.createDepartment(body);
        return await finishAdminChange(ctx.mode === 'edit' ? 'Данные кафедры сохранены' : 'Кафедра добавлена');
      }

      if (ctx.type === 'teacher') {
        const departments = DATA.DEPARTMENTS.map(function (d) { return d.id; }).filter(function (id) { return adminFieldChecked('af-dept-' + id); });
        const body = {
          name: adminFieldValue('af-name').trim(),
          departments: departments,
          position: adminFieldValue('af-position').trim() || 'преподаватель',
          degree: adminFieldValue('af-degree').trim(),
          title: adminFieldValue('af-title').trim(),
          email: adminFieldValue('af-email').trim(),
          practice: adminFieldChecked('af-practice')
        };
        if (ctx.mode === 'edit') await API.updateTeacher(ctx.id, body);
        else await API.createTeacher(body);
        return await finishAdminChange(ctx.mode === 'edit' ? 'Данные преподавателя сохранены' : 'Преподаватель добавлен');
      }

      if (ctx.type === 'group') {
        const body = {
          code: adminFieldValue('af-code').trim(),
          programCode: adminFieldValue('af-program-code').trim(),
          programName: adminFieldValue('af-program-name').trim() || 'Направление не указано',
          course: Number(adminFieldValue('af-course')),
          departmentId: adminFieldValue('af-department'),
          color: adminFieldValue('af-color') || 'blue'
        };
        if (ctx.mode === 'edit') await API.updateGroup(ctx.id, body);
        else await API.createGroup(body);
        return await finishAdminChange(ctx.mode === 'edit' ? 'Данные группы сохранены' : 'Группа добавлена');
      }

      if (ctx.type === 'student') {
        const body = {
          name: adminFieldValue('af-student-name').trim(),
          starosta: adminFieldChecked('af-starosta')
        };
        if (ctx.mode === 'edit') await API.updateStudent(ctx.id, body);
        else await API.createStudent(ctx.groupId, body);
        return await finishAdminChange(ctx.mode === 'edit' ? 'Данные студента сохранены' : 'Студент добавлен');
      }

      if (ctx.type === 'discipline') {
        const groupIds = DATA.GROUPS.map(function (g) { return g.id; }).filter(function (id) { return adminFieldChecked('af-disc-group-' + id); });
        const teacherIds = DATA.TEACHERS.map(function (t) { return t.id; }).filter(function (id) { return adminFieldChecked('af-disc-teacher-' + id); });
        const topics = adminFieldValue('af-disc-topics').split(/\r?\n/).map(function (line) { return line.trim(); }).filter(Boolean);
        const body = {
          name: adminFieldValue('af-disc-name').trim(),
          shortName: adminFieldValue('af-disc-short').trim(),
          teacherIds: teacherIds,
          teacherId: teacherIds[0] || '',
          departmentId: adminFieldValue('af-disc-department'),
          groups: groupIds,
          color: adminFieldValue('af-disc-color') || 'blue',
          control: adminFieldValue('af-disc-control') || 'Экзамен',
          topics: topics
        };
        if (ctx.mode === 'edit') await API.updateDiscipline(ctx.id, body);
        else await API.createDiscipline(body);
        return await finishAdminChange(ctx.mode === 'edit' ? 'Дисциплина сохранена' : 'Дисциплина добавлена');
      }

      if (ctx.type === 'bell') {
        const body = {
          start: adminFieldValue('af-bell-start'),
          end: adminFieldValue('af-bell-end'),
          breakMinutes: Number(adminFieldValue('af-bell-break'))
        };
        await API.updateBell(ctx.pair, body);
        return await finishAdminChange('Время пары сохранено');
      }
    } catch (error) {
      if (error && error.status === 401) {
        handleApiError(error);
        return;
      }
      showAdminError((error && error.message) || 'Не удалось сохранить изменения.');
    }
  }

  /* --- удаление из формы редактирования --- */

  function handleAdminDelete() {
    if (!adminModalState || adminModalState.mode !== 'edit') return;
    if (!adminDeleteArmed) {
      adminDeleteArmed = true;
      els.adminDeleteBtn.classList.add('is-armed');
      els.adminDeleteBtn.innerHTML = icon('trash') + 'Нажмите ещё раз, чтобы удалить';
      return;
    }
    performAdminDelete();
  }

  async function performAdminDelete() {
    const ctx = adminModalState;
    if (!ctx) return;

    try {
      if (ctx.type === 'schedule') {
        await API.deleteScheduleSlot(ctx.id);
        return await finishAdminChange('Пара удалена из расписания');
      }
      if (ctx.type === 'stream') {
        await API.deleteStream(ctx.id);
        return await finishAdminChange('Поток удалён вместе с его парами и занятиями');
      }
      if (ctx.type === 'room') {
        await API.deleteRoom(ctx.name);
        return await finishAdminChange('Аудитория удалена');
      }
      if (ctx.type === 'department') {
        await API.deleteDepartment(ctx.id);
        return await finishAdminChange('Кафедра удалена');
      }
      if (ctx.type === 'teacher') {
        await API.deleteTeacher(ctx.id);
        return await finishAdminChange('Преподаватель удалён');
      }
      if (ctx.type === 'group') {
        await API.deleteGroup(ctx.id);
        if (ui.adminScheduleGroup === ctx.id) ui.adminScheduleGroup = null;
        return await finishAdminChange('Группа и её данные удалены');
      }
      if (ctx.type === 'student') {
        await API.deleteStudent(ctx.id);
        return await finishAdminChange('Студент удалён');
      }
      if (ctx.type === 'discipline') {
        await API.deleteDiscipline(ctx.id);
        return await finishAdminChange('Дисциплина и связанные занятия удалены');
      }
    } catch (error) {
      resetAdminDeleteButton();
      if (error && error.status === 401) {
        handleApiError(error);
        return;
      }
      showAdminError((error && error.message) || 'Не удалось удалить запись.');
    }
  }

  /* --- резервная копия JSON --- */

  async function handleBackupDownload() {
    try {
      const backup = await API.downloadBackup();
      const stamp = new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'ejournal-backup-' + stamp + '.json';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast('Резервная копия JSON скачана');
    } catch (error) {
      handleApiError(error, 'Не удалось скачать резервную копию.');
    }
  }

  async function handleRestoreFileSelected(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;

    const confirmed = window.confirm('Восстановить базу данных из выбранного JSON-файла? Текущие данные в SQLite будут полностью заменены.');
    if (!confirmed) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const snapshot = await API.restoreBackup(parsed);
      applyBootstrap(snapshot);
      ui.adminScheduleGroup = null;
      render();
      showToast('База данных восстановлена из резервной копии');
    } catch (error) {
      if (error instanceof SyntaxError) {
        showToast('Не удалось прочитать JSON-файл: проверьте формат.', 'warn');
        return;
      }
      handleApiError(error, 'Не удалось восстановить данные из файла.');
    }
  }

  /* --- события админ-раздела --- */

  function bindAdminEvents() {
    if (!ui.adminLoggedIn) {
      const loginForm = document.getElementById('adminLoginForm');
      if (loginForm) loginForm.addEventListener('submit', handleAdminLogin);
      return;
    }

    const logoutBtn = document.getElementById('adminLogoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async function () {
        try {
          await API.logout();
        } catch {
          // очистим состояние на клиенте в любом случае
        }
        ui.adminLoggedIn = false;
        ui.adminUser = null;
        render();
        showToast('Вы вышли из админ-панели');
      });
    }

    const backupBtn = document.getElementById('adminBackupBtn');
    if (backupBtn) backupBtn.addEventListener('click', handleBackupDownload);

    const restoreBtn = document.getElementById('adminRestoreBtn');
    if (restoreBtn && els.restoreBackupInput) {
      restoreBtn.addEventListener('click', function () {
        els.restoreBackupInput.click();
      });
    }

    const resetBtn = document.getElementById('adminResetDataBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', async function () {
        const confirmed = window.confirm('Сбросить справочники, расписание и журнал в SQLite к исходным демонстрационным данным? Все изменения будут потеряны.');
        if (!confirmed) return;
        try {
          const snapshot = await API.resetAll();
          applyBootstrap(snapshot);
          ui.teacherDept = 'all';
          ui.teacherSearch = '';
          ui.analyticsOnlyRisk = false;
          ui.adminScheduleGroup = null;
          render();
          showToast('База данных сброшена к исходным данным');
        } catch (error) {
          handleApiError(error, 'Не удалось сбросить базу данных.');
        }
      });
    }

    const groupSelect = document.getElementById('adminScheduleGroup');
    if (groupSelect) {
      groupSelect.addEventListener('change', function () {
        ui.adminScheduleGroup = groupSelect.value;
        render();
      });
    }

    els.page.querySelectorAll('[data-admin-add]').forEach(function (button) {
      button.addEventListener('click', function () {
        const type = button.getAttribute('data-admin-add');
        openAdminModal(type, 'add', {
          groupId: button.getAttribute('data-group-id') || ui.adminScheduleGroup
        }, button);
      });
    });

    els.page.querySelectorAll('[data-admin-edit]').forEach(function (button) {
      button.addEventListener('click', function () {
        const type = button.getAttribute('data-admin-edit');
        const pairAttr = button.getAttribute('data-pair');
        openAdminModal(type, 'edit', {
          id: button.getAttribute('data-id'),
          name: button.getAttribute('data-name') || null,
          pair: pairAttr !== null ? Number(pairAttr) : null,
          groupId: button.getAttribute('data-group-id') || ui.adminScheduleGroup
        }, button);
      });
    });
  }

  /* ================================================================== */
  /* Отрисовка и запуск                                                  */
  /* ================================================================== */

  function renderServerErrorHtml() {
    return (
      '<section class="sheet">' +
        '<div class="empty">' +
          '<p class="empty__title">Не удалось подключиться к серверу</p>' +
          '<p class="empty__text">' + esc(bootError || 'Запустите бэкенд командой npm start и обновите страницу.') + '</p>' +
          '<button type="button" class="btn btn--primary" id="retryBootBtn">Повторить подключение</button>' +
        '</div>' +
      '</section>'
    );
  }

  function render() {
    destroyCharts();
    updateNav(ui.route.page);

    if (!bootstrapped) {
      els.page.innerHTML = bootError ? renderServerErrorHtml() : '<section class="sheet"><div class="empty"><p class="empty__title">Загрузка данных…</p></div></section>';
      const retryBtn = document.getElementById('retryBootBtn');
      if (retryBtn) retryBtn.addEventListener('click', bootstrapAndRender);
      return;
    }

    let html = '';
    if (ui.route.page === 'journal') html = renderJournalHtml();
    else if (ui.route.page === 'schedule') html = renderScheduleHtml();
    else if (ui.route.page === 'analytics') html = renderAnalyticsHtml();
    else if (ui.route.page === 'directory') html = renderDirectoryHtml();
    else html = renderAdminHtml();

    els.page.innerHTML = html;

    if (ui.route.page === 'journal') bindJournalEvents();
    else if (ui.route.page === 'schedule') bindScheduleEvents();
    else if (ui.route.page === 'analytics') { bindAnalyticsEvents(); initAnalyticsCharts(); }
    else if (ui.route.page === 'directory') bindDirectoryEvents();
    else bindAdminEvents();
  }

  async function handleReset() {
    const confirmed = window.confirm('Сбросить занятия и отметки журнала к исходным демонстрационным данным? Изменения расписания и справочников сохранятся.');
    if (!confirmed) return;
    try {
      const result = await API.resetJournal();
      state = result.state;
      serverOnline = true;
      updateStorageIndicator();
      render();
      showToast('Журнал восстановлен по исходным данным');
    } catch (error) {
      handleApiError(error, 'Не удалось сбросить журнал.');
    }
  }

  async function bootstrapAndRender() {
    bootError = '';
    render();
    try {
      await refreshFromServer();
      if (!location.hash || location.hash.indexOf('#overview') === 0) {
        try { history.replaceState(null, '', '#journal'); } catch (error) { location.hash = '#journal'; }
      }
      applyRoute(normalizeRoute(parseHash()), { initial: true });
    } catch (error) {
      serverOnline = false;
      bootstrapped = false;
      bootError = (error && error.message) || 'Не удалось загрузить данные с сервера.';
      updateStorageIndicator();
      render();
    }
  }

  function init() {
    const period = getAcademicPeriod(new Date());
    if (els.headerPeriod) els.headerPeriod.textContent = period.yearLabel + ' · ' + period.semester;
    updateStorageIndicator();

    bindModalEvents();
    document.addEventListener('keydown', handleGlobalKeydown);

    if (els.resetDataBtn) els.resetDataBtn.addEventListener('click', handleReset);
    if (els.restoreBackupInput) els.restoreBackupInput.addEventListener('change', handleRestoreFileSelected);
    window.addEventListener('hashchange', handleRouteChange);

    bootstrapAndRender();
  }

  init();
})();
