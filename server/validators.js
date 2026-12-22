export const VALID_MARKS = new Set(['present', 'absent', 'excused', 'late']);
export const VALID_GRADES = new Set([2, 3, 4, 5]);
export const VALID_LESSON_TYPES = new Set(['lecture', 'practice', 'lab']);
export const VALID_TONES = new Set(['blue', 'cyan', 'amber', 'green', 'violet', 'rose']);
export const VALID_DAYS = new Set([1, 2, 3, 4, 5, 6]);

export class ApiError extends Error {
  constructor(status, message, code = 'BAD_REQUEST') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function cleanString(value, maxLength = 200) {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, maxLength);
}

export function requireNonEmptyString(value, label, maxLength = 200) {
  const cleaned = cleanString(value, maxLength);
  if (!cleaned) {
    throw new ApiError(400, `Укажите поле «${label}».`);
  }
  return cleaned;
}

export function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidTime(value) {
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return false;
  const [h, m] = value.split(':').map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

export function timeToMinutes(value) {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

export function normalizeMark(value) {
  if (value === null || value === undefined || value === '') return null;
  if (!VALID_MARKS.has(value)) {
    throw new ApiError(400, `Недопустимая отметка посещаемости: ${String(value)}.`);
  }
  return value;
}

export function normalizeGrade(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isInteger(num) || !VALID_GRADES.has(num)) {
    throw new ApiError(400, 'Оценка должна быть целым числом от 2 до 5.');
  }
  return num;
}

export function normalizeEmail(value) {
  const email = cleanString(value, 120);
  if (!email) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, 'Укажите корректный e-mail.');
  }
  return email;
}

export function validateBellSchedule(bells) {
  const sorted = [...bells].sort((a, b) => a.pair - b.pair);
  for (const bell of sorted) {
    if (!isValidTime(bell.start) || !isValidTime(bell.end)) {
      throw new ApiError(400, `Укажите время пары ${bell.roman || bell.pair} в формате ЧЧ:ММ.`);
    }
    if (timeToMinutes(bell.end) <= timeToMinutes(bell.start)) {
      throw new ApiError(400, `Конец пары ${bell.roman || bell.pair} должен быть позже начала.`);
    }
    if (!Number.isInteger(bell.breakMinutes) || bell.breakMinutes < 0 || bell.breakMinutes > 180) {
      throw new ApiError(400, 'Перерыв должен быть целым числом от 0 до 180 минут.');
    }
  }
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (timeToMinutes(curr.start) < timeToMinutes(prev.end)) {
      throw new ApiError(
        400,
        `Время ${curr.roman || curr.pair} пары (${curr.start}) пересекается с концом ${prev.roman || prev.pair} пары (${prev.end}).`
      );
    }
  }
}

export function slugifyId(prefix, text) {
  const ascii = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const rand = Math.random().toString(36).slice(2, 7);
  return ascii ? `${prefix}-${ascii}-${rand}` : `${prefix}-${Date.now().toString(36)}-${rand}`;
}
