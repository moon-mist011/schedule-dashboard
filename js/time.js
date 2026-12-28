// 日付・時刻計算（Asia/Tokyo 固定）。DOM に依存しない純粋関数だけを置く。

export const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const partsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23',
});

/** Date / epoch ms を日本時間の年月日時分秒に分解する。 */
export function jstParts(input) {
  const date = input instanceof Date ? input : new Date(input);
  const parts = {};
  for (const part of partsFormatter.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year, month: parts.month, day: parts.day,
    hour: parts.hour % 24, minute: parts.minute, second: parts.second,
  };
}

export function dateKeyFromParts({ year, month, day }) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function todayKey(now = Date.now()) {
  return dateKeyFromParts(jstParts(now));
}

export function parseDateKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  return { year, month, day };
}

/** 日付キー同士の暦日差（b - a）。時刻は関係しない。 */
export function diffDateKeys(aKey, bKey) {
  const a = parseDateKey(aKey);
  const b = parseDateKey(bKey);
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS);
}

export function addDaysToKey(key, days) {
  const { year, month, day } = parseDateKey(key);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return dateKeyFromParts({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() });
}

/** 日本時間でその日の 0 時の epoch ms。 */
export function jstMidnightMs(key) {
  const { year, month, day } = parseDateKey(key);
  return Date.UTC(year, month - 1, day) - JST_OFFSET_MS;
}

export function weekdayOfKey(key) {
  const { year, month, day } = parseDateKey(key);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=日
}

export const WEEKDAY_JA = ['日', '月', '火', '水', '木', '金', '土'];

export function formatDateLong(key) {
  const { year, month, day } = parseDateKey(key);
  return `${year}年${month}月${day}日（${WEEKDAY_JA[weekdayOfKey(key)]}）`;
}

export function formatDateShort(key) {
  const { month, day } = parseDateKey(key);
  return `${month}/${day}（${WEEKDAY_JA[weekdayOfKey(key)]}）`;
}

export function formatMonthDay(key) {
  const { month, day } = parseDateKey(key);
  return `${month}/${day}`;
}

export function formatTimeHM(ms) {
  const p = jstParts(ms);
  return `${p.hour}:${String(p.minute).padStart(2, '0')}`;
}

export function formatDateTime(ms) {
  return `${formatDateShort(todayKey(ms))} ${formatTimeHM(ms)}`;
}

/** 予定の日時表示。終日・時刻のみ・日またぎを正確に表す。 */
export function formatEventWhen(event) {
  if (event.allDay) {
    const lastKey = addDaysToKey(event.endKey, -1);
    if (lastKey === event.startKey) return `${formatDateShort(event.startKey)} 終日`;
    return `${formatDateShort(event.startKey)}〜${formatDateShort(lastKey)} 終日`;
  }
  if (event.pointInTime) return `${formatDateTime(event.startMs)}（時刻指定）`;
  const startKey = todayKey(event.startMs);
  const endKey = todayKey(event.endMs);
  if (startKey === endKey) {
    return `${formatDateShort(startKey)} ${formatTimeHM(event.startMs)}〜${formatTimeHM(event.endMs)}`;
  }
  // 終了がちょうど翌日0時の場合は日付をまたいで見せない
  if (event.endMs === jstMidnightMs(endKey)) {
    return `${formatDateShort(startKey)} ${formatTimeHM(event.startMs)}〜24:00`;
  }
  return `${formatDateTime(event.startMs)}〜${formatDateTime(event.endMs)}`;
}

/** 一覧用の短い時刻表示（その日の範囲で切り取る）。 */
export function formatEventTimeOnDate(event, key) {
  if (event.allDay) return '終日';
  if (event.pointInTime) return formatTimeHM(event.startMs);
  const dayStart = jstMidnightMs(key);
  const dayEnd = dayStart + DAY_MS;
  const start = Math.max(event.startMs, dayStart);
  const end = Math.min(event.endMs, dayEnd);
  const startLabel = event.startMs < dayStart ? '0:00' : formatTimeHM(start);
  const endLabel = event.endMs > dayEnd || end === dayEnd ? '24:00' : formatTimeHM(end);
  return `${startLabel}〜${endLabel}`;
}

/**
 * 現在いる3時間区分の開始から24時間分の天気表示範囲。
 * 戻り値: { startMs, endMs, boundaries: [9個の境界ms], segments: [{startMs,endMs}] }
 */
export function weatherWindow(now = Date.now()) {
  const p = jstParts(now);
  const startHour = Math.floor(p.hour / 3) * 3;
  const startMs = jstMidnightMs(dateKeyFromParts(p)) + startHour * 60 * 60 * 1000;
  const boundaries = [];
  for (let i = 0; i <= 8; i += 1) boundaries.push(startMs + i * 3 * 60 * 60 * 1000);
  const segments = [];
  for (let i = 0; i < 8; i += 1) segments.push({ startMs: boundaries[i], endMs: boundaries[i + 1] });
  return { startMs, endMs: boundaries[8], boundaries, segments };
}

/** 残り時間（ms）を表示単位に合わせて整形する。切り捨てで実際より長く見せない。 */
export function formatRemaining(ms, unit) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  switch (unit) {
    case 'day':
      return `${days}日`;
    case 'hour':
      return days > 0 ? `${days}日${hours}時間` : `${hours}時間`;
    case 'minute':
      if (days > 0) return `${days}日${hours}時間${minutes}分`;
      if (hours > 0) return `${hours}時間${minutes}分`;
      return `${minutes}分`;
    case 'second':
    default:
      if (days > 0) return `${days}日 ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
      if (hours > 0) return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
      return `${pad(minutes)}:${pad(seconds)}`;
  }
}

/**
 * カウントダウン表示。
 * unit='day' は暦日差で数え、日付を跨いだときに減る。当日は「あと0日」。
 * それ以外は実際の残り時間を切り捨て表示する。
 */
export function formatCountdown(nowMs, target, unit) {
  const { startMs, endMs, startKey, pointInTime } = target;
  if (nowMs < startMs) {
    if (unit === 'day') {
      const diff = diffDateKeys(todayKey(nowMs), startKey);
      return { state: 'before', text: `あと${diff}日` };
    }
    return { state: 'before', text: `あと${formatRemaining(startMs - nowMs, unit)}` };
  }
  if (pointInTime) {
    return { state: 'after', text: '開始時刻を過ぎました' };
  }
  if (nowMs < endMs) {
    if (unit === 'day') {
      const diff = diffDateKeys(todayKey(nowMs), todayKey(endMs - 1));
      return { state: 'during', text: diff > 0 ? `進行中・あと${diff}日` : '進行中' };
    }
    return { state: 'during', text: `進行中・終了まであと${formatRemaining(endMs - nowMs, unit)}` };
  }
  return { state: 'after', text: '終了しました' };
}
