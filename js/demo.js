// ?demo=1 のときだけ使うサンプル予定。通常表示では絶対に使わない。

import { addDaysToKey, jstMidnightMs, todayKey } from './time.js';

export function demoCalendars() {
  return [
    { id: 'demo-main', name: 'メイン（デモ）', color: '#247a6d', primary: true, accessRole: 'owner' },
    { id: 'demo-club', name: '部活（デモ）', color: '#b7791f', primary: false, accessRole: 'writer' },
    { id: 'demo-holiday', name: '日本の祝日（デモ）', color: '#8a5a44', primary: false, accessRole: 'reader' },
  ];
}

function timed(calendar, id, title, dayOffset, startH, startM, endH, endM, location = '') {
  const key = addDaysToKey(todayKey(), dayOffset);
  const base = jstMidnightMs(key);
  const startMs = base + (startH * 60 + startM) * 60000;
  const endMs = base + (endH * 60 + endM) * 60000;
  return {
    id: `${calendar.id}:${id}`, eventId: id,
    calendarId: calendar.id, calendarName: calendar.name,
    calendarColor: calendar.color, color: calendar.color,
    title, location, description: 'デモ用のサンプル予定です。',
    isHoliday: calendar.id === 'demo-holiday',
    allDay: false, pointInTime: endMs <= startMs,
    startKey: key, endKey: key, startMs, endMs,
  };
}

function allDay(calendar, id, title, startOffset, lengthDays) {
  const startKey = addDaysToKey(todayKey(), startOffset);
  const endKey = addDaysToKey(startKey, lengthDays);
  return {
    id: `${calendar.id}:${id}`, eventId: id,
    calendarId: calendar.id, calendarName: calendar.name,
    calendarColor: calendar.color, color: calendar.color,
    title, location: '', description: 'デモ用のサンプル予定です。',
    isHoliday: calendar.id === 'demo-holiday',
    allDay: true, pointInTime: false,
    startKey, endKey,
    startMs: jstMidnightMs(startKey), endMs: jstMidnightMs(endKey),
  };
}

export function demoEvents() {
  const [main, club, holiday] = demoCalendars();
  return [
    allDay(holiday, 'h1', 'サンプル祝日', 0, 1),
    allDay(main, 'a1', '提出物（終日）', 0, 1),
    timed(main, 't1', '学校', 0, 8, 0, 16, 0, '学校'),
    timed(club, 't2', '部活', 0, 16, 30, 18, 30, '体育館'),
    timed(main, 't3', '短い用事', 0, 17, 0, 17, 20),
    timed(main, 't4', '荷物受け取り', 0, 19, 0, 19, 0, '自宅'),
    timed(club, 't5', '練習試合', 2, 8, 30, 13, 0, '金井高校'),
    timed(main, 't6', '模試', 5, 9, 0, 15, 0),
    timed(club, 't7', '大会', 12, 9, 0, 17, 0, '体育館'),
    allDay(main, 'a2', '合宿', 20, 3),
  ];
}
