/*
 * api.js — клиент REST API для работы с Node.js + Express + SQLite бэкендом.
 *
 * Все сетевые запросы проходят через этот модуль:
 *   • авторизация администратора (HttpOnly cookie-сессия);
 *   • загрузка полного снимка данных (/api/bootstrap);
 *   • операции с занятиями и отметками;
 *   • CRUD-операции админ-панели по стабильным id;
 *   • резервное копирование и восстановление JSON.
 *
 * Наружу отдаётся объект window.JOURNAL_API.
 */
(function () {
  'use strict';

  function ApiRequestError(status, message, code) {
    this.name = 'ApiRequestError';
    this.status = status;
    this.message = message || 'Ошибка запроса к серверу.';
    this.code = code || 'REQUEST_ERROR';
  }
  ApiRequestError.prototype = Object.create(Error.prototype);
  ApiRequestError.prototype.constructor = ApiRequestError;

  async function request(url, options) {
    const opts = Object.assign({ credentials: 'same-origin', headers: {} }, options || {});
    if (opts.body !== undefined && typeof opts.body !== 'string') {
      opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers);
      opts.body = JSON.stringify(opts.body);
    }

    let response;
    try {
      response = await fetch(url, opts);
    } catch (error) {
      throw new ApiRequestError(0, 'Нет связи с сервером. Убедитесь, что запущен npm start.', 'NETWORK_ERROR');
    }

    let payload = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const msg = payload && payload.error ? payload.error : `Ошибка сервера (${response.status}).`;
      const code = payload && payload.code ? payload.code : 'HTTP_ERROR';
      throw new ApiRequestError(response.status, msg, code);
    }

    return payload;
  }

  function enc(value) {
    return encodeURIComponent(String(value));
  }

  window.JOURNAL_API = {
    ApiRequestError: ApiRequestError,

    /* Загрузка и здоровье */
    health: function () { return request('/api/health'); },
    bootstrap: function () { return request('/api/bootstrap'); },

    /* Авторизация */
    me: function () { return request('/api/auth/me'); },
    login: function (username, password) {
      return request('/api/auth/login', { method: 'POST', body: { username: username, password: password } });
    },
    logout: function () {
      return request('/api/auth/logout', { method: 'POST' });
    },

    /* Журнал */
    createLesson: function (payload) {
      return request('/api/lessons', { method: 'POST', body: payload });
    },
    updateLesson: function (id, payload) {
      return request('/api/lessons/' + enc(id), { method: 'PUT', body: payload });
    },
    deleteLesson: function (id) {
      return request('/api/lessons/' + enc(id), { method: 'DELETE' });
    },
    upsertRecord: function (lessonId, studentId, payload) {
      return request('/api/lessons/' + enc(lessonId) + '/records/' + enc(studentId), {
        method: 'PUT',
        body: payload
      });
    },
    resetJournal: function () {
      return request('/api/journal/reset', { method: 'POST' });
    },

    /* Админ: кафедры */
    createDepartment: function (payload) {
      return request('/api/admin/departments', { method: 'POST', body: payload });
    },
    updateDepartment: function (id, payload) {
      return request('/api/admin/departments/' + enc(id), { method: 'PUT', body: payload });
    },
    deleteDepartment: function (id) {
      return request('/api/admin/departments/' + enc(id), { method: 'DELETE' });
    },

    /* Админ: преподаватели */
    createTeacher: function (payload) {
      return request('/api/admin/teachers', { method: 'POST', body: payload });
    },
    updateTeacher: function (id, payload) {
      return request('/api/admin/teachers/' + enc(id), { method: 'PUT', body: payload });
    },
    deleteTeacher: function (id) {
      return request('/api/admin/teachers/' + enc(id), { method: 'DELETE' });
    },

    /* Админ: группы и студенты */
    createGroup: function (payload) {
      return request('/api/admin/groups', { method: 'POST', body: payload });
    },
    updateGroup: function (id, payload) {
      return request('/api/admin/groups/' + enc(id), { method: 'PUT', body: payload });
    },
    deleteGroup: function (id) {
      return request('/api/admin/groups/' + enc(id), { method: 'DELETE' });
    },
    createStudent: function (groupId, payload) {
      return request('/api/admin/groups/' + enc(groupId) + '/students', { method: 'POST', body: payload });
    },
    updateStudent: function (id, payload) {
      return request('/api/admin/students/' + enc(id), { method: 'PUT', body: payload });
    },
    deleteStudent: function (id) {
      return request('/api/admin/students/' + enc(id), { method: 'DELETE' });
    },

    /* Админ: дисциплины */
    createDiscipline: function (payload) {
      return request('/api/admin/disciplines', { method: 'POST', body: payload });
    },
    updateDiscipline: function (id, payload) {
      return request('/api/admin/disciplines/' + enc(id), { method: 'PUT', body: payload });
    },
    deleteDiscipline: function (id) {
      return request('/api/admin/disciplines/' + enc(id), { method: 'DELETE' });
    },

    /* Админ: потоки */
    createStream: function (payload) {
      return request('/api/admin/streams', { method: 'POST', body: payload });
    },
    updateStream: function (id, payload) {
      return request('/api/admin/streams/' + enc(id), { method: 'PUT', body: payload });
    },
    deleteStream: function (id) {
      return request('/api/admin/streams/' + enc(id), { method: 'DELETE' });
    },

    /* Админ: аудитории */
    createRoom: function (payload) {
      return request('/api/admin/rooms', { method: 'POST', body: payload });
    },
    updateRoom: function (name, payload) {
      return request('/api/admin/rooms/' + enc(name), { method: 'PUT', body: payload });
    },
    deleteRoom: function (name) {
      return request('/api/admin/rooms/' + enc(name), { method: 'DELETE' });
    },

    /* Админ: расписание и звонки */
    createScheduleSlot: function (payload) {
      return request('/api/admin/schedule', { method: 'POST', body: payload });
    },
    updateScheduleSlot: function (id, payload) {
      return request('/api/admin/schedule/' + enc(id), { method: 'PUT', body: payload });
    },
    deleteScheduleSlot: function (id) {
      return request('/api/admin/schedule/' + enc(id), { method: 'DELETE' });
    },
    updateBell: function (pair, payload) {
      return request('/api/admin/bells/' + enc(pair), { method: 'PUT', body: payload });
    },

    /* Админ: резервная копия и полный сброс */
    downloadBackup: function () {
      return request('/api/admin/backup');
    },
    restoreBackup: function (snapshot) {
      return request('/api/admin/restore', { method: 'POST', body: snapshot });
    },
    resetAll: function () {
      return request('/api/admin/reset-all', { method: 'POST' });
    }
  };
})();
