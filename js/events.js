// 予定データの正規化と配置計算。取得元（Google / デモ / 将来の裏側）に依存しない。

import { addDaysToKey, jstMidnightMs, todayKey } from './time.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// Googleカレンダーのイベント個別色（colorId 1〜11）
export const GOOGLE_EVENT_COLORS = {
  1: '#a4bdfc', 2: '#7ae7bf', 3: '#dbadff', 4: '#ff887c', 5: '#fbd75b',
  6: '#ffb878', 7: '#46d6db', 8: '#e1e1e1', 9: '#5484ed', 10: '#51b749', 11: '#dc2127',
};

export function isHolidayCalendar(calendar) {
  return /祝日/.test(calendar?.name || '');
}

/** 予定を追加できるカレンダーか（祝日などの読み取り専用を除く）。 */
export function isWritableCalendar(calendar) {
  return ['owner', 'writer'].includes(calendar?.accessRole);
}

export const AUTO_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

/**
 * 自動更新してよいか。接続中・表示中・前回更新から5分以上で更新し、
 * 画面復帰時（force）は直近30秒以内の試行だけ避けて更新する。
 * 認証切れで勝手にログイン画面を出さないよう、未接続では更新しない。
 */
export function shouldAutoRefreshCalendar({
  now, lastUpdated, lastAttempt = 0, connected, status, visible = true, force = false,
}) {
  if (!connected || status !== 'ready' || !visible) return false;
  if (now - lastAttempt < 30 * 1000) return false;
  if (force) return true;
  return !lastUpdated || now - lastUpdated >= AUTO_REFRESH_INTERVAL_MS;
}

/**
 * 追加フォームの入力から Google Calendar API のイベント本文を作る。
 * 日時は日本時間（Asia/Tokyo）として扱い、終日は排他的終了日（翌日）にする。
 */
export function buildGoogleEventPayload({ title, dateKey, startTime, endTime, allDay, location, description }) {
  const payload = { summary: String(title || '').trim() };
  const place = String(location || '').trim();
  const desc = String(description || '').trim();
  if (place) payload.location = place;
  if (desc) payload.description = desc;
  if (allDay) {
    payload.start = { date: dateKey };
    payload.end = { date: addDaysToKey(dateKey, 1) };
  } else {
    payload.start = { dateTime: `${dateKey}T${startTime}:00+09:00`, timeZone: 'Asia/Tokyo' };
    payload.end = { dateTime: `${dateKey}T${endTime}:00+09:00`, timeZone: 'Asia/Tokyo' };
  }
  return payload;
}

/** 初期表示はメイン（primary）＋日本の祝日だけ。 */
export function defaultSelectedCalendarIds(calendars) {
  return calendars
    .filter((c) => c.primary || isHolidayCalendar(c))
    .map((c) => c.id);
}

function parseGoogleDateTime(value) {
  if (!value) return null;
  // オフセットなしの日時文字列は日本時間として読む
  const normalized = /([+-]\d{2}:?\d{2}|Z)$/.test(value) ? value : `${value}+09:00`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

/** Google Calendar API のイベント1件を表示用に正規化する。キャンセル済みは null。 */
export function normalizeGoogleEvent(raw, calendar) {
  if (!raw || raw.status === 'cancelled') return null;
  const base = {
    id: `${calendar.id}:${raw.id}`,
    eventId: raw.id,
    calendarId: calendar.id,
    calendarName: calendar.name,
    calendarColor: calendar.color || '#5f6660',
    color: GOOGLE_EVENT_COLORS[raw.colorId] || calendar.color || '#5f6660',
    title: raw.summary || '（タイトルなし）',
    location: raw.location || '',
    description: raw.description || '',
    isHoliday: isHolidayCalendar(calendar),
  };
  if (raw.start?.date) {
    const startKey = raw.start.date;
    const endKey = raw.end?.date && raw.end.date > startKey ? raw.end.date : addDaysToKey(startKey, 1);
    return {
      ...base,
      allDay: true,
      pointInTime: false,
      startKey,
      endKey, // 排他的終了日
      startMs: jstMidnightMs(startKey),
      endMs: jstMidnightMs(endKey),
    };
  }
  const startMs = parseGoogleDateTime(raw.start?.dateTime);
  if (startMs === null) return null;
  const endMs = parseGoogleDateTime(raw.end?.dateTime) ?? startMs;
  return {
    ...base,
    allDay: false,
    pointInTime: endMs <= startMs,
    startKey: todayKey(startMs),
    endKey: todayKey(Math.max(endMs, startMs)),
    startMs,
    endMs: Math.max(endMs, startMs),
  };
}

/** その日にかかる予定（終日・日またぎ・複数日を含む）。 */
export function eventsOnDate(events, key) {
  const dayStart = jstMidnightMs(key);
  const dayEnd = dayStart + DAY_MS;
  return events.filter((event) => {
    if (event.allDay) return event.startKey <= key && key < event.endKey;
    if (event.pointInTime) return event.startMs >= dayStart && event.startMs < dayEnd;
    return event.startMs < dayEnd && event.endMs > dayStart;
  });
}

export function sortEvents(events) {
  return [...events].sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    if (a.endMs !== b.endMs) return a.endMs - b.endMs;
    return a.title.localeCompare(b.title, 'ja');
  });
}

/**
 * 今日の時間軸（0時〜24時固定）へのバー配置。
 * - 位置と幅は実際の時刻・所要時間に比例させる
 * - 短い予定・時刻のみ予定は番号が読める最小幅まで中心を保って広げる（端では寄せる）
 * - 広げた帯同士が重なる場合も段を分ける
 * - 長い予定（3時間以上）だけバー内にタイトルを入れる
 */
export function layoutDayBars(events, key) {
  const dayStart = jstMidnightMs(key);
  const dayEnd = dayStart + DAY_MS;
  const timed = sortEvents(eventsOnDate(events, key).filter((e) => !e.allDay));
  const items = timed.map((event, index) => {
    const number = index + 1;
    const clipStart = Math.max(event.startMs, dayStart);
    const clipEnd = event.pointInTime ? clipStart : Math.min(event.endMs, dayEnd);
    const actualLeftMin = (clipStart - dayStart) / 60000;
    const actualWidthMin = Math.max(0, (clipEnd - clipStart) / 60000);
    const minWidthMin = number >= 10 ? 90 : 60;
    let displayLeftMin = actualLeftMin;
    let displayWidthMin = actualWidthMin;
    if (displayWidthMin < minWidthMin) {
      const centerMin = actualLeftMin + actualWidthMin / 2;
      displayWidthMin = minWidthMin;
      displayLeftMin = centerMin - minWidthMin / 2;
      displayLeftMin = Math.max(0, Math.min(displayLeftMin, 1440 - minWidthMin));
    }
    return {
      event,
      number,
      lane: 0,
      leftPct: (displayLeftMin / 1440) * 100,
      widthPct: (displayWidthMin / 1440) * 100,
      actualLeftPct: (actualLeftMin / 1440) * 100,
      actualWidthPct: (actualWidthMin / 1440) * 100,
      centerPct: ((actualLeftMin + actualWidthMin / 2) / 1440) * 100,
      widened: displayWidthMin > actualWidthMin,
      showTitle: actualWidthMin >= 180,
    };
  });
  // 段分け（表示上の帯が重なったら次の段へ）
  const laneEnds = [];
  for (const item of items) {
    let lane = laneEnds.findIndex((end) => item.leftPct >= end - 0.001);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    item.lane = lane;
    laneEnds[lane] = item.leftPct + item.widthPct;
  }
  return { items, laneCount: Math.max(1, laneEnds.length) };
}

/** カウントダウン候補・次の予定の探索対象（祝日を除く今後の予定）。 */
export function futureEvents(events, nowMs) {
  return events
    .filter((e) => !e.isHoliday && (e.pointInTime ? e.startMs > nowMs : e.endMs > nowMs))
    .sort((a, b) => (a.startMs - b.startMs) || (a.endMs - b.endMs));
}

export function nextEvent(events, nowMs) {
  const upcoming = futureEvents(events, nowMs).filter((e) => e.startMs > nowMs);
  return upcoming[0] || null;
}

/** 背景色に対して読みやすい文字色（黒／白）を選ぶ。 */
export function readableTextColor(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!match) return '#ffffff';
  const value = parseInt(match[1], 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#2f3330' : '#ffffff';
}
