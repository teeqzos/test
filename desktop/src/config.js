'use strict';

/**
 * Чистые функции без Electron — их проще проверять тестами.
 */

/** Приводит ввод пользователя к адресу сервера (origin). Возвращает null, если адрес недопустим. */
function normalizeServerUrl(input) {
  if (typeof input !== 'string') return null;
  let text = input.trim();
  if (!text || text.length > 300 || /\s/.test(text)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|$)/i.test(text);
    text = (local ? 'http://' : 'https://') + text;
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;
  // Незащищённый http разрешаем только для локальной разработки.
  const local = url.hostname === 'localhost' || /^127\./.test(url.hostname) || url.hostname === '[::1]';
  if (url.protocol === 'http:' && !local) return null;
  return url.origin;
}

/** true, если адрес принадлежит тому же сайту (по origin). */
function isSameOrigin(candidate, serverUrl) {
  try {
    return new URL(candidate).origin === new URL(serverUrl).origin;
  } catch {
    return false;
  }
}

const ROOM_RE = /^[A-Za-z0-9_-]{3,64}$/;

/** meetspace://room/abc-defg-hij → /room/abc-defg-hij (или null, если ссылка некорректна). */
function parseDeepLink(link) {
  if (typeof link !== 'string' || !link.toLowerCase().startsWith('meetspace://')) return null;
  // Идентификатор комнаты состоит только из латиницы, цифр, «-» и «_»: любые «..», «\\» и «%» — признак подделки.
  if (/\.\.|\\|%/.test(link)) return null;
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  // meetspace://room/abc → hostname "room", pathname "/abc"
  const parts = [url.hostname, ...url.pathname.split('/')].filter(Boolean);
  if (parts[0] !== 'room' || parts.length !== 2) return null;
  let room;
  try {
    room = decodeURIComponent(parts[1]);
  } catch {
    return null;
  }
  return ROOM_RE.test(room) ? `/room/${room}` : null;
}

/** Ссылка из аргументов командной строки (так Windows передаёт глубокую ссылку). */
function findDeepLink(argv) {
  return (argv || []).find((a) => typeof a === 'string' && a.toLowerCase().startsWith('meetspace://')) || null;
}

/** Внешние ссылки открываем в браузере только если это http(s). */
function isSafeExternal(url) {
  try {
    const p = new URL(url).protocol;
    return p === 'http:' || p === 'https:';
  } catch {
    return false;
  }
}

module.exports = { normalizeServerUrl, isSameOrigin, parseDeepLink, findDeepLink, isSafeExternal, ROOM_RE };
