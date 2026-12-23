/*
 * data.js — справочные данные приложения.
 *
 * Что здесь лежит:
 *   1. Кафедры.
 *   2. Преподаватели: ФИО, должность, учёная степень, звание, e-mail.
 *   3. Учебные группы и студенты — вымышленные, для демонстрации.
 *   4. Дисциплины, учебный план групп и темы занятий — демонстрационные.
 *   5. Расписание звонков — 8 пар во все дни недели.
 *   6. Сетка занятий групп — демонстрационная.
 *
 * Файл ничего не вычисляет и не меняет: только хранит данные в window.JOURNAL_DATA.
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Кафедры                                                             */
  /* ------------------------------------------------------------------ */

  const DEPARTMENTS = [
    {
      id: 'mtio',
      short: 'МТиО',
      name: 'Кафедра металлургических технологий и оборудования',
      head: 'Нефёдов Андрей Викторович',
      room: '209 (корпус 2)'
    },
    {
      id: 'mie',
      short: 'МиЕ',
      name: 'Кафедра математики и естествознания',
      head: 'Швалёва Анна Викторовна',
      room: '132а'
    },
    {
      id: 'eie',
      short: 'ЭиЭ',
      name: 'Кафедра электроэнергетики и электротехники',
      head: 'Мажирина Раиса Евгеньевна',
      room: '135'
    },
    {
      id: 'gisen',
      short: 'ГиСЭН',
      name: 'Кафедра гуманитарных и социально-экономических наук',
      head: 'Измайлова Анна Сергеевна',
      room: '137'
    }
  ];

  /* ------------------------------------------------------------------ */
  /* Преподаватели                                                       */
  /*                                                                     */
  /* 50 записей на страницах кафедр, 49 уникальных преподавателей:       */
  /* Бажуков Д.О. указан и на МиЕ, и на ГиСЭН — объединён в одну карточку. */
  /* ------------------------------------------------------------------ */

  const TEACHERS = [
    // МТиО — 15 человек
    { id: 'bratkovsky', name: 'Братковский Евгений Владимирович', departments: ['mtio'], position: 'доцент', degree: 'к.т.н.', title: 'доцент', email: 'bratkovskii.ev.2@misis.ru' },
    { id: 'gavrish', name: 'Гавриш Петр Владимирович', departments: ['mtio'], position: 'старший преподаватель', degree: '', title: '', email: 'gavrish.pv@misis.ru' },
    { id: 'ganin', name: 'Ганин Дмитрий Рудольфович', departments: ['mtio'], position: 'доцент', degree: 'к.т.н.', title: '', email: 'ganin.dr@misis.ru' },
    { id: 'dema', name: 'Дёма Роман Рафаэлевич', departments: ['mtio'], position: 'профессор', degree: 'д.т.н.', title: 'доцент', email: 'dema.rr@misis.ru' },
    { id: 'zhenin', name: 'Женин Евгений Вячеславович', departments: ['mtio'], position: 'доцент', degree: 'к.т.н.', title: 'представитель производства', email: 'zhenin.ev@misis.ru' },
    { id: 'kitanov', name: 'Китанов Алексей Алексеевич', departments: ['mtio'], position: 'доцент', degree: '', title: 'представитель производства', email: 'kitanov.aa@misis.ru' },
    { id: 'kuznetsov', name: 'Кузнецов Максим Сергеевич', departments: ['mtio'], position: 'доцент', degree: 'к.т.н.', title: 'представитель производства', email: 'kuznetsov.ms@misis.ru' },
    { id: 'kunitsina', name: 'Куницина Наталья Геннадьевна', departments: ['mtio'], position: 'старший преподаватель', degree: '', title: '', email: 'kunitsina.ng@misis.ru' },
    { id: 'laktyushin', name: 'Лактюшин Алексей Андреевич', departments: ['mtio'], position: 'доцент', degree: '', title: 'представитель производства', email: '' },
    { id: 'nefedov', name: 'Нефёдов Андрей Викторович', departments: ['mtio'], position: 'зав. кафедрой', degree: 'к.п.н.', title: 'доцент', email: 'nefedov@misis.ru' },
    { id: 'nefedev', name: 'Нефедьев Сергей Павлович', departments: ['mtio'], position: 'профессор', degree: 'к.т.н.', title: 'представитель производства', email: 'nefedev.sp@misis.ru' },
    { id: 'stepyko', name: 'Степыко Татьяна Владимировна', departments: ['mtio'], position: 'старший преподаватель', degree: '', title: '', email: 'stepyko.tv@misis.ru' },
    { id: 'tabelskaya', name: 'Табельская Вера Николаевна', departments: ['mtio'], position: 'старший преподаватель', degree: '', title: '', email: 'tabelskaia.vn@misis.ru' },
    { id: 'harchenko', name: 'Харченко Максим Викторович', departments: ['mtio'], position: 'доцент', degree: 'к.т.н.', title: '', email: 'kharchenko.mv@misis.ru' },
    { id: 'shapovalov', name: 'Шаповалов Алексей Николаевич', departments: ['mtio'], position: 'доцент', degree: 'к.т.н.', title: 'доцент', email: 'alshapo@misis.ru' },

    // МиЕ — 18 человек
    { id: 'abdulveleeva', name: 'Абдулвелеева Роза Рашитовна', departments: ['mie'], position: 'доцент', degree: 'к.п.н.', title: 'доцент', email: 'abdulveleeva.rr@misis.ru' },
    { id: 'alekseev', name: 'Алексеев Данил Игоревич', departments: ['mie'], position: 'доцент', degree: 'к.т.н.', title: '', email: 'alekseev.di@misis.ru' },
    { id: 'bazhukov', name: 'Бажуков Дмитрий Олегович', departments: ['mie', 'gisen'], position: 'старший преподаватель', degree: '', title: '', email: 'bazhukov.do@misis.ru' },
    { id: 'belova', name: 'Белова Марина Николаевна', departments: ['mie'], position: 'старший преподаватель', degree: '', title: '', email: 'm.belova@misis.ru' },
    { id: 'varganova', name: 'Варганова Александра Владимировна', departments: ['mie'], position: 'доцент', degree: 'к.т.н.', title: 'доцент', email: 'varganova.av@misis.ru' },
    { id: 'kosenok', name: 'Косенок Евгений Сергеевич', departments: ['mie'], position: 'доцент', degree: '', title: '', practice: true, email: 'kosenok.es@misis.ru' },
    { id: 'kotov', name: 'Котов Илья Вячеславович', departments: ['mie'], position: 'старший преподаватель', degree: '', title: '', email: 'kotov.iv@misis.ru' },
    { id: 'lednov', name: 'Леднов Анатолий Викторович', departments: ['mie'], position: 'доцент', degree: 'к.т.н.', title: '', email: 'av.lednov@misis.ru' },
    { id: 'masalimov', name: 'Масалимов Алексей Валерьевич', departments: ['mie'], position: 'доцент', degree: 'к.т.н.', title: '', email: 'masalimov.av@misis.ru' },
    { id: 'nefedova', name: 'Нефедова Евгения Викторовна', departments: ['mie'], position: 'доцент', degree: 'к.п.н.', title: '', email: 'nefedova.ev@misis.ru' },
    { id: 'novikova', name: 'Новикова Татьяна Борисовна', departments: ['mie'], position: 'доцент', degree: 'к.п.н.', title: '', email: 'novikova.tb@misis.ru' },
    { id: 'rybikov', name: 'Рыбиков Евгений Владимирович', departments: ['mie'], position: 'доцент', degree: '', title: '', practice: true, email: 'rybikov.ev@misis.ru' },
    { id: 'tkacheva', name: 'Ткачева Ирина Александровна', departments: ['mie'], position: 'доцент', degree: 'к.п.н.', title: '', email: 'tkacheva.ia@misis.ru' },
    { id: 'tober', name: 'Тобер Сергей Геннадьевич', departments: ['mie'], position: 'доцент', degree: '', title: '', practice: true, email: '' },
    { id: 'filippov', name: 'Филиппов Евгений Георгиевич', departments: ['mie'], position: 'доцент', degree: 'к.ф.-м.н.', title: 'доцент', email: 'filippov.eg@misis.ru' },
    { id: 'filonenko', name: 'Филоненко Татьяна Павловна', departments: ['mie'], position: 'старший преподаватель', degree: '', title: '', email: 'filonenko.tp@misis.ru' },
    { id: 'shvaleva', name: 'Швалёва Анна Викторовна', departments: ['mie'], position: 'заведующий кафедрой, доцент', degree: 'к.п.н.', title: 'доцент', email: 'shvaleva.av@misis.ru' },
    { id: 'yachikov', name: 'Ячиков Игорь Михайлович', departments: ['mie'], position: 'профессор', degree: 'д.т.н.', title: 'профессор', email: 'im.iachikov@misis.ru' },

    // ЭиЭ — 6 человек
    { id: 'baskov', name: 'Басков Сергей Николаевич', departments: ['eie'], position: 'доцент', degree: 'к.т.н.', title: 'доцент', email: 'sbaskov@mail.ru' },
    { id: 'belykh', name: 'Белых Дарья Васильевна', departments: ['eie'], position: 'старший преподаватель', degree: '', title: '', email: 'belykh.dv@misis.ru' },
    { id: 'bushuev', name: 'Бушуев Антон Николаевич', departments: ['eie'], position: 'доцент', degree: 'к.т.н.', title: '', email: 'bushuev.an@misis.ru' },
    { id: 'kosachenko', name: 'Косаченко Виктор Петрович', departments: ['eie'], position: 'доцент', degree: '', title: '', email: '' },
    { id: 'litsin', name: 'Лицин Константин Владимирович', departments: ['eie'], position: 'доцент', degree: 'к.т.н.', title: 'доцент', email: 'litsin.kv@misis.ru' },
    { id: 'mazhirina', name: 'Мажирина Раиса Евгеньевна', departments: ['eie'], position: 'зав. кафедрой', degree: 'к.п.н.', title: 'доцент', email: 'mazhirina.re@misis.ru' },

    // ГиСЭН — 10 уникальных (11 записей: Бажуков Д.О. уже учтён в МиЕ)
    { id: 'izmailova', name: 'Измайлова Анна Сергеевна', departments: ['gisen'], position: 'Заведующий кафедрой', degree: 'к.э.н.', title: 'доцент', email: 'izmailova.as@misis.ru' },
    { id: 'eliseeva', name: 'Елисеева Ирина Александровна', departments: ['gisen'], position: 'доцент', degree: 'к.ф.н.', title: 'доцент', email: 'eliseeva.ia@misis.ru' },
    { id: 'kiseleva', name: 'Киселева Ольга Вячеславовна', departments: ['gisen'], position: 'доцент', degree: 'к.э.н.', title: 'доцент', email: 'kiseleva.ov@misis.ru' },
    { id: 'nechetov', name: 'Нечетов Василий Геннадьевич', departments: ['gisen'], position: 'старший преподаватель', degree: '', title: '', email: 'nechetov.vg@misis.ru' },
    { id: 'torshina', name: 'Торшина Анна Вячеславовна', departments: ['gisen'], position: 'доцент', degree: 'к.п.н.', title: '', email: 'torshina.av@misis.ru' },
    { id: 'svechnikova', name: 'Свечникова Виктория Владимировна', departments: ['gisen'], position: 'доцент', degree: 'к.э.н.', title: 'доцент', email: 'svechnikova.vv@misis.ru' },
    { id: 'vyskrebtsov', name: 'Выскребцев Богдан Сергеевич', departments: ['gisen'], position: 'доцент', degree: 'к.юрид.н.', title: '', email: 'bogdannovoorsk@mail.ru' },
    { id: 'boldyreva', name: 'Болдырева Нина Павловна', departments: ['gisen'], position: 'доцент', degree: 'к.э.н.', title: 'доцент', email: 'boldyreva.np@misis.ru' },
    { id: 'zenchenko', name: 'Зенченко Ирина Владимировна', departments: ['gisen'], position: 'доцент', degree: 'к.э.н.', title: 'доцент', email: 'zenchenko.iv@misis.ru' },
    { id: 'musafirov', name: 'Мусафиров Михаил Константинович', departments: ['gisen'], position: 'доцент', degree: 'к.п.н.', title: 'доцент', email: 'musafirov.mk@misis.ru' }
  ];

  /* ------------------------------------------------------------------ */
  /* Учебные группы и студенты (вымышлены)                               */
  /* ------------------------------------------------------------------ */

  const GROUPS = [
    {
      id: 'pi-24',
      code: 'ПИ-24',
      programCode: '09.03.03',
      programName: 'Прикладная информатика',
      course: 2,
      departmentId: 'mie',
      color: 'blue',
      students: [
        { id: 'pi-01', name: 'Астафьев Матвей Денисович', starosta: true },
        { id: 'pi-02', name: 'Богданова Полина Андреевна' },
        { id: 'pi-03', name: 'Верещагин Никита Олегович' },
        { id: 'pi-04', name: 'Гриценко Алина Романовна' },
        { id: 'pi-05', name: 'Дроздов Кирилл Евгеньевич' },
        { id: 'pi-06', name: 'Ершова Валерия Максимовна' },
        { id: 'pi-07', name: 'Золотарев Артём Павлович' },
        { id: 'pi-08', name: 'Кабанова Дарья Ильинична' },
        { id: 'pi-09', name: 'Логинов Егор Витальевич' },
        { id: 'pi-10', name: 'Мирошниченко Софья Александровна' },
        { id: 'pi-11', name: 'Овчинников Даниил Сергеевич' },
        { id: 'pi-12', name: 'Пантелеева Ксения Артёмовна' }
      ]
    },
    {
      id: 'ee-24',
      code: 'ЭЭ-24',
      programCode: '13.03.02',
      programName: 'Электроэнергетика и электротехника',
      course: 2,
      departmentId: 'eie',
      color: 'amber',
      students: [
        { id: 'ee-01', name: 'Бобров Арсений Игоревич', starosta: true },
        { id: 'ee-02', name: 'Ветрова Мария Алексеевна' },
        { id: 'ee-03', name: 'Голованов Степан Юрьевич' },
        { id: 'ee-04', name: 'Демина Екатерина Павловна' },
        { id: 'ee-05', name: 'Жданов Роман Вадимович' },
        { id: 'ee-06', name: 'Игнатьева Ольга Сергеевна' },
        { id: 'ee-07', name: 'Карасёв Тимур Рустамович' },
        { id: 'ee-08', name: 'Лебедева Анна Витальевна' },
        { id: 'ee-09', name: 'Мартынов Владислав Андреевич' },
        { id: 'ee-10', name: 'Носова Виктория Ильинична' },
        { id: 'ee-11', name: 'Прохоров Илья Максимович' }
      ]
    },
    {
      id: 'mt-24',
      code: 'МТ-24',
      programCode: '22.03.02',
      programName: 'Металлургия',
      course: 2,
      departmentId: 'mtio',
      color: 'rose',
      students: [
        { id: 'mt-01', name: 'Балашов Григорий Алексеевич', starosta: true },
        { id: 'mt-02', name: 'Воронина Татьяна Сергеевна' },
        { id: 'mt-03', name: 'Гущин Денис Романович' },
        { id: 'mt-04', name: 'Евдокимов Павел Игоревич' },
        { id: 'mt-05', name: 'Завьялова Марина Олеговна' },
        { id: 'mt-06', name: 'Калугин Артём Вячеславович' },
        { id: 'mt-07', name: 'Лысенко Владислав Дмитриевич' },
        { id: 'mt-08', name: 'Матвеева Юлия Андреевна' },
        { id: 'mt-09', name: 'Плотников Семён Николаевич' },
        { id: 'mt-10', name: 'Романова Елизавета Павловна' }
      ]
    },
    {
      id: 'ek-24',
      code: 'ЭК-24',
      programCode: '38.03.01',
      programName: 'Экономика',
      course: 2,
      departmentId: 'gisen',
      color: 'teal',
      students: [
        { id: 'ek-01', name: 'Аверина Олеся Владимировна', starosta: true },
        { id: 'ek-02', name: 'Бирюков Максим Алексеевич' },
        { id: 'ek-03', name: 'Власенко Полина Сергеевна' },
        { id: 'ek-04', name: 'Гаврилова Ульяна Дмитриевна' },
        { id: 'ek-05', name: 'Дьяконов Иван Петрович' },
        { id: 'ek-06', name: 'Ефимова Арина Максимовна' },
        { id: 'ek-07', name: 'Захаров Тимофей Ильич' },
        { id: 'ek-08', name: 'Игнатова Кристина Олеговна' },
        { id: 'ek-09', name: 'Кравцов Николай Андреевич' },
        { id: 'ek-10', name: 'Лапшина Вероника Егоровна' }
      ]
    }
  ];

  /* ------------------------------------------------------------------ */
  /* Дисциплины                                                          */
  /*                                                                     */
  /* Преподаватели и названия дисциплин — справочные данные;            */
  /* распределение по вымышленным группам — демонстрационное.            */
  /* ------------------------------------------------------------------ */

  const DISCIPLINES = [
    {
      id: 'databases',
      name: 'Базы данных',
      shortName: 'Базы данных',
      teacherId: 'bazhukov',
      departmentId: 'mie',
      groups: ['pi-24'],
      color: 'blue',
      control: 'Экзамен',
      topics: [
        'Реляционная модель данных',
        'Проектирование схемы базы данных',
        'SQL: выборка и фильтрация данных',
        'Объединения таблиц и подзапросы',
        'Индексы, представления и транзакции',
        'Нормализация и защита данных'
      ]
    },
    {
      id: 'operating-systems',
      name: 'Операционные системы',
      shortName: 'Операционные системы',
      teacherId: 'lednov',
      departmentId: 'mie',
      groups: ['pi-24'],
      color: 'cyan',
      control: 'Экзамен',
      topics: [
        'Архитектура операционной системы',
        'Процессы и планирование',
        'Потоки и синхронизация',
        'Управление оперативной памятью',
        'Файловые системы',
        'Взаимодействие процессов: практикум'
      ]
    },
    {
      id: 'discrete-math',
      name: 'Дискретная математика',
      shortName: 'Дискретная математика',
      teacherId: 'filippov',
      departmentId: 'mie',
      groups: ['pi-24'],
      color: 'violet',
      control: 'Зачёт',
      topics: [
        'Множества и бинарные отношения',
        'Элементы комбинаторики',
        'Булевы функции и схемы',
        'Графы и деревья',
        'Конечные автоматы',
        'Алгоритмы на графах: практикум'
      ]
    },
    {
      id: 'english',
      name: 'Иностранный язык',
      shortName: 'Иностранный язык',
      teacherId: 'eliseeva',
      teacherIds: ['eliseeva', 'nechetov'],
      departmentId: 'gisen',
      groups: ['pi-24', 'ee-24', 'mt-24', 'ek-24'],
      color: 'amber',
      control: 'Зачёт',
      topics: [
        'Higher Education: Universities and Degrees',
        'Information Technology in Everyday Life',
        'My Future Profession',
        'Software and Hardware',
        'Academic Reading and Note-Taking',
        'Presenting a Project in English'
      ]
    },
    {
      id: 'history',
      name: 'История России',
      shortName: 'История России',
      teacherId: 'musafirov',
      teacherIds: ['musafirov'],
      departmentId: 'gisen',
      groups: ['pi-24', 'ee-24', 'mt-24', 'ek-24'],
      color: 'green',
      control: 'Зачёт',
      topics: [
        'Древнерусское государство',
        'Россия в эпоху реформ',
        'Промышленный переворот в России',
        'Россия в XX веке',
        'Великая Отечественная война',
        'Современная Россия'
      ]
    },
    {
      id: 'philosophy',
      name: 'Философия',
      shortName: 'Философия',
      teacherId: 'zenchenko',
      teacherIds: ['zenchenko'],
      departmentId: 'gisen',
      groups: ['pi-24', 'ee-24', 'mt-24', 'ek-24'],
      color: 'cyan',
      control: 'Диф. зачёт',
      topics: [
        'Античная философия',
        'Философия Нового времени',
        'Русская философия',
        'Бытие и сознание',
        'Познание и наука',
        'Этика и современное общество'
      ]
    },
    {
      id: 'electric-drive',
      name: 'Электрический привод и автоматика',
      shortName: 'Электропривод и автоматика',
      teacherId: 'litsin',
      departmentId: 'eie',
      groups: ['ee-24'],
      color: 'blue',
      control: 'Экзамен',
      topics: [
        'Механика электропривода',
        'Статические характеристики двигателя постоянного тока',
        'Асинхронный электропривод',
        'Переходные процессы в электроприводе',
        'Системы управления электроприводом',
        'Расчёт мощности электродвигателя'
      ]
    },
    {
      id: 'power-supply',
      name: 'Электроснабжение промышленных предприятий',
      shortName: 'Электроснабжение',
      teacherId: 'baskov',
      departmentId: 'eie',
      groups: ['ee-24'],
      color: 'teal',
      control: 'Экзамен',
      topics: [
        'Электрические нагрузки промышленных предприятий',
        'Графики нагрузки и расчёт потерь',
        'Выбор трансформаторов и подстанций',
        'Схемы распределительных сетей',
        'Токи короткого замыкания',
        'Компенсация реактивной мощности'
      ]
    },
    {
      id: 'thermal-plants',
      name: 'Тепловые электростанции',
      shortName: 'Тепловые электростанции',
      teacherId: 'bushuev',
      departmentId: 'eie',
      groups: ['ee-24'],
      color: 'rose',
      control: 'Экзамен',
      topics: [
        'Тепловые схемы электростанций',
        'Парогенераторы и паровые турбины',
        'Топливное хозяйство ТЭС',
        'Водоподготовка на ТЭС',
        'Конденсационные установки',
        'Экологические показатели ТЭС'
      ]
    },
    {
      id: 'materials-science',
      name: 'Материаловедение',
      shortName: 'Материаловедение',
      teacherId: 'bratkovsky',
      departmentId: 'mtio',
      groups: ['mt-24'],
      color: 'blue',
      control: 'Экзамен',
      topics: [
        'Строение металлов и сплавов',
        'Диаграммы состояния сплавов',
        'Термическая обработка стали',
        'Легированные стали',
        'Чугуны и цветные сплавы',
        'Методы исследования материалов'
      ]
    },
    {
      id: 'steel-production',
      name: 'Теория и технология производства стали',
      shortName: 'Производство стали',
      teacherId: 'shapovalov',
      departmentId: 'mtio',
      groups: ['mt-24'],
      color: 'amber',
      control: 'Экзамен',
      topics: [
        'Шихта и подготовка материалов к плавке',
        'Кислородно-конвертерный процесс',
        'Электродуговая плавка стали',
        'Внепечная обработка стали',
        'Непрерывная разливка стали',
        'Дефекты сталеплавильного производства'
      ]
    },
    {
      id: 'metallurgical-tech',
      name: 'Металлургические технологии',
      shortName: 'Металлургические технологии',
      teacherId: 'zhenin',
      departmentId: 'mtio',
      groups: ['mt-24'],
      color: 'rose',
      control: 'Зачёт',
      topics: [
        'Агломерационное производство',
        'Доменный процесс',
        'Литейное производство',
        'Прокатное производство',
        'Технологии глубокой переработки металлов',
        'Автоматизация металлургических процессов'
      ]
    },
    {
      id: 'industry-economics',
      name: 'Экономика отрасли',
      shortName: 'Экономика отрасли',
      teacherId: 'torshina',
      departmentId: 'gisen',
      groups: ['mt-24'],
      color: 'teal',
      control: 'Зачёт',
      topics: [
        'Отрасль и её структура',
        'Основные фонды предприятия',
        'Оборотные средства предприятия',
        'Себестоимость продукции',
        'Инвестиции в металлургии',
        'Экономическая эффективность производства'
      ]
    },
    {
      id: 'economics',
      name: 'Экономика',
      shortName: 'Экономика',
      teacherId: 'izmailova',
      departmentId: 'gisen',
      groups: ['ek-24'],
      color: 'blue',
      control: 'Экзамен',
      topics: [
        'Предмет и методы экономической науки',
        'Рыночный механизм: спрос и предложение',
        'Теория потребительского выбора',
        'Фирма и издержки производства',
        'Макроэкономическое равновесие',
        'Экономический рост и развитие'
      ]
    },
    {
      id: 'accounting',
      name: 'Бухгалтерский учет',
      shortName: 'Бухгалтерский учёт',
      teacherId: 'kiseleva',
      departmentId: 'gisen',
      groups: ['ek-24'],
      color: 'teal',
      control: 'Экзамен',
      topics: [
        'Основы бухгалтерского учёта',
        'Бухгалтерский баланс предприятия',
        'Счета и двойная запись',
        'Учёт основных средств',
        'Учёт заработной платы',
        'Бухгалтерская отчётность организации'
      ]
    },
    {
      id: 'statistics',
      name: 'Экономическая статистика',
      shortName: 'Экономическая статистика',
      teacherId: 'svechnikova',
      departmentId: 'gisen',
      groups: ['ek-24'],
      color: 'amber',
      control: 'Зачёт',
      topics: [
        'Статистическое наблюдение',
        'Сводка и группировка данных',
        'Средние величины',
        'Показатели вариации',
        'Ряды динамики',
        'Индексный метод анализа'
      ]
    },
    {
      id: 'law',
      name: 'Правоведение',
      shortName: 'Правоведение',
      teacherId: 'vyskrebtsov',
      departmentId: 'gisen',
      groups: ['ek-24'],
      color: 'violet',
      control: 'Зачёт',
      topics: [
        'Основы теории государства и права',
        'Конституционное право Российской Федерации',
        'Гражданское право и сделки',
        'Трудовой договор',
        'Юридическая ответственность',
        'Право в профессиональной деятельности'
      ]
    }
  ];

  /* ------------------------------------------------------------------ */
  /* Дни недели, типы занятий                                            */
  /* ------------------------------------------------------------------ */

  const DAYS = [
    { id: 1, short: 'Пн', full: 'Понедельник' },
    { id: 2, short: 'Вт', full: 'Вторник' },
    { id: 3, short: 'Ср', full: 'Среда' },
    { id: 4, short: 'Чт', full: 'Четверг' },
    { id: 5, short: 'Пт', full: 'Пятница' },
    { id: 6, short: 'Сб', full: 'Суббота' }
  ];

  const LESSON_TYPES = {
    lecture: { label: 'Лекция', short: 'Лекция', dotClass: 'type-dot--lecture' },
    practice: { label: 'Практическое занятие', short: 'Практика', dotClass: 'type-dot--practice' },
    lab: { label: 'Лабораторная работа', short: 'Лабораторная', dotClass: 'type-dot--lab' }
  };

  /* ------------------------------------------------------------------ */
  /* Расписание звонков: во все дни недели — 8 пар                       */
  /* Первые 7 пар — по фотографии расписания на 07.12–12.12.2026,        */
  /* 8-я пара добавлена продолжением: 21:10–22:40.                       */
  /* Времена можно менять в админ-панели (раздел «Звонки»).              */
  /* ------------------------------------------------------------------ */

  const BELLS = [
    { pair: 1, roman: 'I', start: '08:30', end: '10:05', breakMinutes: 20 },
    { pair: 2, roman: 'II', start: '10:25', end: '12:00', breakMinutes: 40 },
    { pair: 3, roman: 'III', start: '12:40', end: '14:15', breakMinutes: 15 },
    { pair: 4, roman: 'IV', start: '14:30', end: '16:05', breakMinutes: 15 },
    { pair: 5, roman: 'V', start: '16:20', end: '17:55', breakMinutes: 5 },
    { pair: 6, roman: 'VI', start: '18:00', end: '19:30', breakMinutes: 5 },
    { pair: 7, roman: 'VII', start: '19:35', end: '21:00', breakMinutes: 10 },
    { pair: 8, roman: 'VIII', start: '21:10', end: '22:40', breakMinutes: 0 }
  ];

  /* Во все дни недели (1 — Пн … 6 — Сб) доступны пары с 1-й по 8-ю. */
  const ALL_PAIRS = [1, 2, 3, 4, 5, 6, 7, 8];
  const DAY_PAIRS = {
    1: ALL_PAIRS.slice(),
    2: ALL_PAIRS.slice(),
    3: ALL_PAIRS.slice(),
    4: ALL_PAIRS.slice(),
    5: ALL_PAIRS.slice(),
    6: ALL_PAIRS.slice()
  };

  /* ------------------------------------------------------------------ */
  /* Демонстрационная сетка занятий групп                                */
  /*                                                                     */
  /* day: 1 — понедельник … 6 — суббота; pair: 1…8.                      */
  /* Сетка составлена для вымышленных групп. Время пар берётся из BELLS, */
  /* количество пар в день — из DAY_PAIRS.                               */
  /* ------------------------------------------------------------------ */

  const SCHEDULE = {
    'pi-24': [
      { day: 1, pair: 1, disciplineId: 'databases', type: 'lecture', room: '309' },
      { day: 1, pair: 2, disciplineId: 'operating-systems', type: 'lecture', room: '309' },
      { day: 1, pair: 4, streamId: 'stream-english-pi-ek', disciplineId: 'english', type: 'practice', room: '404' },
      { day: 2, pair: 2, disciplineId: 'discrete-math', type: 'practice', room: '214' },
      { day: 3, pair: 1, disciplineId: 'databases', type: 'lab', room: '305' },
      { day: 4, pair: 1, disciplineId: 'operating-systems', type: 'lab', room: '305' },
      { day: 4, pair: 2, disciplineId: 'discrete-math', type: 'lecture', room: '214' },
      { day: 4, pair: 4, streamId: 'stream-english-pi-ek', disciplineId: 'english', type: 'practice', room: '404' },
      { day: 6, pair: 1, streamId: 'stream-history-all', disciplineId: 'history', type: 'lecture', room: '101' },
      { day: 6, pair: 2, streamId: 'stream-history-all', disciplineId: 'history', type: 'practice', room: '101' },
      { day: 6, pair: 3, streamId: 'stream-philosophy-all', disciplineId: 'philosophy', type: 'lecture', room: '101' },
      { day: 6, pair: 4, streamId: 'stream-philosophy-all', disciplineId: 'philosophy', type: 'practice', room: '101' }
    ],
    'ee-24': [
      { day: 1, pair: 1, disciplineId: 'electric-drive', type: 'lecture', room: '128' },
      { day: 2, pair: 1, disciplineId: 'thermal-plants', type: 'lecture', room: '135' },
      { day: 2, pair: 2, disciplineId: 'electric-drive', type: 'lab', room: '128' },
      { day: 2, pair: 4, streamId: 'stream-english-ee-mt', disciplineId: 'english', type: 'practice', room: '404' },
      { day: 3, pair: 2, disciplineId: 'power-supply', type: 'lecture', room: '135' },
      { day: 4, pair: 2, disciplineId: 'thermal-plants', type: 'practice', room: '135' },
      { day: 5, pair: 1, disciplineId: 'power-supply', type: 'practice', room: '135' },
      { day: 5, pair: 4, streamId: 'stream-english-ee-mt', disciplineId: 'english', type: 'practice', room: '404' },
      { day: 6, pair: 1, streamId: 'stream-history-all', disciplineId: 'history', type: 'lecture', room: '101' },
      { day: 6, pair: 2, streamId: 'stream-history-all', disciplineId: 'history', type: 'practice', room: '101' },
      { day: 6, pair: 3, streamId: 'stream-philosophy-all', disciplineId: 'philosophy', type: 'lecture', room: '101' },
      { day: 6, pair: 4, streamId: 'stream-philosophy-all', disciplineId: 'philosophy', type: 'practice', room: '101' }
    ],
    'mt-24': [
      { day: 1, pair: 2, disciplineId: 'materials-science', type: 'lecture', room: '209' },
      { day: 1, pair: 3, disciplineId: 'steel-production', type: 'lecture', room: '201' },
      { day: 2, pair: 1, disciplineId: 'materials-science', type: 'lab', room: '209' },
      { day: 2, pair: 4, streamId: 'stream-english-ee-mt', disciplineId: 'english', type: 'practice', room: '404' },
      { day: 3, pair: 1, disciplineId: 'metallurgical-tech', type: 'lecture', room: '201' },
      { day: 3, pair: 3, disciplineId: 'industry-economics', type: 'lecture', room: '112' },
      { day: 4, pair: 2, disciplineId: 'steel-production', type: 'practice', room: '201' },
      { day: 5, pair: 1, disciplineId: 'metallurgical-tech', type: 'lab', room: '209' },
      { day: 5, pair: 2, disciplineId: 'industry-economics', type: 'practice', room: '112' },
      { day: 5, pair: 4, streamId: 'stream-english-ee-mt', disciplineId: 'english', type: 'practice', room: '404' },
      { day: 6, pair: 1, streamId: 'stream-history-all', disciplineId: 'history', type: 'lecture', room: '101' },
      { day: 6, pair: 2, streamId: 'stream-history-all', disciplineId: 'history', type: 'practice', room: '101' },
      { day: 6, pair: 3, streamId: 'stream-philosophy-all', disciplineId: 'philosophy', type: 'lecture', room: '101' },
      { day: 6, pair: 4, streamId: 'stream-philosophy-all', disciplineId: 'philosophy', type: 'practice', room: '101' }
    ],
    'ek-24': [
      { day: 1, pair: 1, disciplineId: 'economics', type: 'lecture', room: '112' },
      { day: 1, pair: 4, streamId: 'stream-english-pi-ek', disciplineId: 'english', type: 'practice', room: '404' },
      { day: 2, pair: 2, disciplineId: 'accounting', type: 'lecture', room: '404' },
      { day: 3, pair: 1, disciplineId: 'statistics', type: 'lecture', room: '404' },
      { day: 3, pair: 2, disciplineId: 'economics', type: 'practice', room: '112' },
      { day: 4, pair: 1, disciplineId: 'law', type: 'lecture', room: '406' },
      { day: 4, pair: 3, disciplineId: 'accounting', type: 'practice', room: '404' },
      { day: 4, pair: 4, streamId: 'stream-english-pi-ek', disciplineId: 'english', type: 'practice', room: '404' },
      { day: 5, pair: 2, disciplineId: 'statistics', type: 'practice', room: '404' },
      { day: 5, pair: 3, disciplineId: 'law', type: 'practice', room: '406' },
      { day: 6, pair: 1, streamId: 'stream-history-all', disciplineId: 'history', type: 'lecture', room: '101' },
      { day: 6, pair: 2, streamId: 'stream-history-all', disciplineId: 'history', type: 'practice', room: '101' },
      { day: 6, pair: 3, streamId: 'stream-philosophy-all', disciplineId: 'philosophy', type: 'lecture', room: '101' },
      { day: 6, pair: 4, streamId: 'stream-philosophy-all', disciplineId: 'philosophy', type: 'practice', room: '101' }
    ]
  };

  /* ------------------------------------------------------------------ */
  /* Аудитории и их вместимость                                          */
  /* Используются для проверки количества студентов в потоке.           */
  /* ------------------------------------------------------------------ */

  const ROOMS = [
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

  /* ------------------------------------------------------------------ */
  /* Потоки: одна или несколько учебных групп на одной паре             */
  /* у одного преподавателя.                                             */
  /* ------------------------------------------------------------------ */

  DISCIPLINES.forEach(function (discipline) {
    if (!Array.isArray(discipline.teacherIds) || !discipline.teacherIds.length) {
      discipline.teacherIds = [discipline.teacherId];
    }
    if (!discipline.teacherId || discipline.teacherIds.indexOf(discipline.teacherId) === -1) {
      discipline.teacherId = discipline.teacherIds[0];
    }
  });

  /* Общие потоки: несколько групп (в том числе разных направлений)
     занимаются вместе. Остальные дисциплины идут направленными потоками
     по одной группе. */
  const SHARED_STREAMS = [
    {
      id: 'stream-english-pi-ek',
      disciplineId: 'english',
      teacherId: 'eliseeva',
      groups: ['pi-24', 'ek-24']
    },
    {
      id: 'stream-english-ee-mt',
      disciplineId: 'english',
      teacherId: 'nechetov',
      groups: ['ee-24', 'mt-24']
    },
    {
      id: 'stream-history-all',
      disciplineId: 'history',
      teacherId: 'musafirov',
      groups: ['pi-24', 'ee-24', 'mt-24', 'ek-24']
    },
    {
      id: 'stream-philosophy-all',
      disciplineId: 'philosophy',
      teacherId: 'zenchenko',
      groups: ['pi-24', 'ee-24', 'mt-24', 'ek-24']
    }
  ];

  function streamDefaultName(discipline, groupIds) {
    const codes = groupIds.map(function (groupId) {
      const group = GROUPS.find(function (item) { return item.id === groupId; });
      return group ? group.code : groupId;
    }).sort(function (a, b) { return a.localeCompare(b, 'ru'); });
    return discipline.shortName + ' — ' + codes.join(', ');
  }

  const STREAMS = [];
  SHARED_STREAMS.forEach(function (definition) {
    const discipline = DISCIPLINES.find(function (item) { return item.id === definition.disciplineId; });
    if (!discipline) return;
    STREAMS.push({
      id: definition.id,
      name: streamDefaultName(discipline, definition.groups),
      disciplineId: definition.disciplineId,
      teacherId: definition.teacherId,
      groups: definition.groups.slice()
    });
  });

  DISCIPLINES.forEach(function (discipline) {
    const hasShared = SHARED_STREAMS.some(function (item) { return item.disciplineId === discipline.id; });
    if (hasShared) return;
    (discipline.groups || []).forEach(function (groupId) {
      const group = GROUPS.find(function (item) { return item.id === groupId; });
      const groupCode = group ? group.code : groupId;
      STREAMS.push({
        id: 'stream-' + discipline.id + '-' + groupId,
        name: discipline.shortName + ' — ' + groupCode,
        disciplineId: discipline.id,
        teacherId: discipline.teacherId,
        groups: [groupId]
      });
    });
  });

  Object.keys(SCHEDULE).forEach(function (groupId) {
    SCHEDULE[groupId].forEach(function (slot) {
      if (slot.streamId) return;
      const stream = STREAMS.find(function (item) {
        return item.disciplineId === slot.disciplineId && item.groups.indexOf(groupId) !== -1;
      });
      if (stream) slot.streamId = stream.id;
    });
  });

  window.JOURNAL_DATA = {
    DEPARTMENTS: DEPARTMENTS,
    TEACHERS: TEACHERS,
    GROUPS: GROUPS,
    DISCIPLINES: DISCIPLINES,
    ROOMS: ROOMS,
    STREAMS: STREAMS,
    DAYS: DAYS,
    LESSON_TYPES: LESSON_TYPES,
    BELLS: BELLS,
    DAY_PAIRS: DAY_PAIRS,
    SCHEDULE: SCHEDULE
  };
})();
