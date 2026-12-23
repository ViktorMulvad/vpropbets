// Dates are stored as UTC milliseconds and always shown in the site's time zone.
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const cache = new Map();
function formatter(tz) {
  if (!cache.has(tz)) {
    cache.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric',
    }));
  }
  return cache.get(tz);
}

export function validZone(tz) {
  try { formatter(tz); return true; } catch { return false; }
}

export function parts(ms, tz) {
  const p = {};
  for (const x of formatter(tz).formatToParts(ms)) p[x.type] = Number(x.value);
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return { y: p.year, m: p.month, d: p.day, h: p.hour, mi: p.minute, weekday };
}

export function toUtc(y, m, d, h, mi, tz) {
  const wall = Date.UTC(y, m - 1, d, h, mi);
  const offset = (ms) => {
    const p = parts(ms, tz);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - ms;
  };
  // Two passes settle the offset on days when the clocks change.
  const guess = wall - offset(wall);
  return wall - offset(guess);
}

const two = (n) => String(n).padStart(2, '0');

export function fmtShortDay(ms, tz) {
  const p = parts(ms, tz);
  return `${p.d} ${MONTHS[p.m - 1]}`;
}
export function fmtMonth(ms, tz) {
  const p = parts(ms, tz);
  return `${MONTHS[p.m - 1]} ${p.y}`;
}
export function fmtDate(ms, tz) {
  const p = parts(ms, tz);
  return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
}
export const fmtDay = (ms, tz) => `${DAYS[parts(ms, tz).weekday]} ${fmtDate(ms, tz)}`;
export function fmtKickoff(ms, tz, withYear = false) {
  const p = parts(ms, tz);
  return `${DAYS[p.weekday]} ${p.d} ${MONTHS[p.m - 1]}${withYear ? ` ${p.y}` : ''}, ${two(p.h)}:${two(p.mi)}`;
}
// Value for <input type="datetime-local">, and back.
export function toLocalInput(ms, tz) {
  const p = parts(ms, tz);
  return `${p.y}-${two(p.m)}-${two(p.d)}T${two(p.h)}:${two(p.mi)}`;
}
export function fromLocalInput(value, tz) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(value || '');
  return m ? toUtc(+m[1], +m[2], +m[3], +m[4], +m[5], tz) : null;
}
