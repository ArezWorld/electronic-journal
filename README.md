# Электронный журнал

Веб-приложение электронного журнала с **настоящим бэкендом** на **Node.js + Express + SQLite** и чистым фронтендом на **HTML / CSS / JS** (без сборщика).

## Что улучшено по сравнению с демо-версией

- **Реальный сервер и БД (`SQLite`)**: вместо `localStorage` данные хранятся в нормализованной реляционной базе (`departments`, `teachers`, `teacher_departments`, `groups`, `students`, `disciplines`, `discipline_groups`, `bells`, `schedule_slots`, `lessons`, `records`, `users`, `sessions`) с `FOREIGN KEY`, `UNIQUE` и `CHECK` ограничениями.
- **Серверная авторизация**: пароли хешируются через `crypto.scrypt` с солью (`timingSafeEqual`), сессии хранятся в SQLite в виде SHA-256 хешей и передаются через `HttpOnly; SameSite=Lax` cookie. Добавлено ограничение попыток входа (rate limiting).
- **Чистый API-слой (`js/api.js`)**: все сетевые вызовы вынесены в `window.JOURNAL_API`; `js/journal.js` содержит только чистые расчёты и форматирование без DOM и без `localStorage`.
- **Работа по стабильным `id`**: админ-панель больше не зависит от индексов массивов.
- **Кафедры в админ-панели**: добавлен полный CRUD для кафедр (с защитой от удаления, если к кафедре привязаны преподаватели, группы или дисциплины).
- **Проверка пересечений звонков**: сервер не даст сохранить время пары, если оно пересекается с соседней парой.
- **Резервное копирование JSON**: в админ-панели есть выгрузка полного бэкапа (`GET /api/admin/backup`) и атомарное восстановление в транзакции (`POST /api/admin/restore`).
- **Исправлены мелкие баги**: единая строгая валидация оценок (`2 | 3 | 4 | 5`) в `getLessonStats`, проверка принадлежности студента группе при выставлении оценки, безопасная раздача статики (только `/assets`, `/css`, `/js`, `/`).
- **Автотесты**: интеграционные тесты API и БД на встроенном `node:test`.

## Требования

- **Node.js >= 22.13** (рекомендуется **Node.js 24**, где `node:sqlite` встроен без нативной компиляции).

## Запуск

```bash
npm install
npm start
```

Открыть в браузере: `http://127.0.0.1:3000`.

### Переменные окружения (`.env`)

Скопируйте `.env.example` в `.env` при необходимости:

```env
PORT=3000
HOST=127.0.0.1
DB_PATH=./data/journal.sqlite
ADMIN_LOGIN=admin
ADMIN_PASSWORD=change-me-in-production
SESSION_TTL_HOURS=24
COOKIE_SECURE=false
```

По умолчанию (если `.env` не задан) создаётся администратор `admin` / `admin2026`. **Для продакшена обязательно задайте свой `ADMIN_PASSWORD`.**

### Команды

- `npm start` — запуск сервера
- `npm run dev` — запуск с автоперезагрузкой (`node --watch`)
- `npm test` — прогон интеграционных тестов (`node --test`)
- `npm run reset-db` — сброс SQLite-базы к исходным данным из `js/data.js`

## Структура проекта

```text
server/
  index.js       точка входа, запуск HTTP-сервера и флаг --reset
  app.js         фабрика Express-приложения и REST-маршруты
  config.js      чтение .env и конфигурации
  db.js          инициализация SQLite-схемы, WAL, транзакции
  auth.js        scrypt-хеширование, cookie-сессии, requireAdmin, rate limit
  repo.js        репозиторий CRUD-операций и бэкап/восстановление
  seed.js        загрузка исходных справочников из js/data.js и генерация занятий
  validators.js  валидация дат, времени, пересечений звонков, оценок, отметок
js/
  api.js         клиент REST API (window.JOURNAL_API)
  data.js        исходные справочные данные и константы
  journal.js     чистые расчёты, индексы по id и форматирование
  app.js         UI и обработчики событий (работают через API и стабильные id)
tests/
  api.test.js    интеграционные тесты REST API + SQLite
```

## Основные API-эндпоинты

### Публичные
- `GET /api/health` — статус сервера и SQLite
- `GET /api/bootstrap` — полный снимок справочников, журнала и текущей сессии
- `GET /api/auth/me` — проверка текущей сессии
- `POST /api/auth/login` — вход администратора
- `POST /api/auth/logout` — выход и отзыв сессии в БД
- `POST /api/lessons`, `PUT /api/lessons/:id`, `DELETE /api/lessons/:id`
- `PUT /api/lessons/:lessonId/records/:studentId`
- `POST /api/journal/reset` — сброс только занятий и отметок

### Защищённые (только для администратора, `401` без сессии)
- `POST/PUT/DELETE /api/admin/departments`
- `POST/PUT/DELETE /api/admin/teachers`
- `POST/PUT/DELETE /api/admin/groups`
- `POST /api/admin/groups/:groupId/students`, `PUT/DELETE /api/admin/students/:id`
- `POST/PUT/DELETE /api/admin/disciplines`
- `POST/PUT/DELETE /api/admin/schedule`
- `PUT /api/admin/bells/:pair`
- `GET /api/admin/backup` — скачать JSON-бэкап
- `POST /api/admin/restore` — восстановить БД из JSON-бэкапа
- `POST /api/admin/reset-all` — сбросить всё к исходным данным
