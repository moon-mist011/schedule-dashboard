import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGoogleEventPayload, defaultSelectedCalendarIds, eventsOnDate, isWritableCalendar,
  layoutDayBars, nextEvent, normalizeGoogleEvent, shouldAutoRefreshCalendar,
} from '../js/events.js';

const calendar = { id: 'main', name: 'メイン', color: '#247a6d', primary: true };
const holiday = { id: 'hol', name: '日本の祝日', color: '#8a5a44', primary: false };
const classroom = { id: 'cls', name: 'Classroom', color: '#999999', primary: false };

const timed = (id, title, start, end) => normalizeGoogleEvent({
  id, summary: title, status: 'confirmed',
  start: { dateTime: start }, end: { dateTime: end },
}, calendar);

test('初期選択はメイン＋日本の祝日だけ', () => {
  assert.deepEqual(
    defaultSelectedCalendarIds([calendar, holiday, classroom]),
    ['main', 'hol'],
  );
});

test('予定追加の本文と書き込み可否', () => {
  assert.deepEqual(buildGoogleEventPayload({
    title: '  練習  ', dateKey: '2026-12-29', startTime: '09:00', endTime: '12:00',
    allDay: false, location: ' 体育館 ', description: '',
  }), {
    summary: '練習',
    location: '体育館',
    start: { dateTime: '2026-12-29T09:00:00+09:00', timeZone: 'Asia/Tokyo' },
    end: { dateTime: '2026-12-29T12:00:00+09:00', timeZone: 'Asia/Tokyo' },
  });
  assert.deepEqual(buildGoogleEventPayload({
    title: '合宿', dateKey: '2026-12-31', allDay: true, location: '', description: 'メモ',
  }), {
    summary: '合宿',
    description: 'メモ',
    start: { date: '2026-12-31' },
    end: { date: '2027-01-01' },
  });
  assert.equal(isWritableCalendar({ accessRole: 'owner' }), true);
  assert.equal(isWritableCalendar({ accessRole: 'writer' }), true);
  assert.equal(isWritableCalendar({ accessRole: 'reader' }), false);
  assert.equal(isWritableCalendar({}), false);
});

test('自動更新は接続中・表示中に5分ごと、復帰時はすぐ', () => {
  const now = 1_000_000_000;
  const base = { now, connected: true, status: 'ready', visible: true };
  assert.equal(shouldAutoRefreshCalendar({ ...base, lastUpdated: now - 4 * 60 * 1000 }), false);
  assert.equal(shouldAutoRefreshCalendar({ ...base, lastUpdated: now - 5 * 60 * 1000 }), true);
  assert.equal(shouldAutoRefreshCalendar({ ...base, lastUpdated: now, force: true }), true);
  assert.equal(shouldAutoRefreshCalendar({
    ...base, lastUpdated: now, lastAttempt: now - 10 * 1000, force: true,
  }), false);
  assert.equal(shouldAutoRefreshCalendar({
    ...base, lastUpdated: now - 60 * 60 * 1000, connected: false,
  }), false);
  assert.equal(shouldAutoRefreshCalendar({
    ...base, lastUpdated: now - 60 * 60 * 1000, visible: false,
  }), false);
  assert.equal(shouldAutoRefreshCalendar({
    ...base, lastUpdated: now - 60 * 60 * 1000, status: 'loading',
  }), false);
});

test('終日予定は排他的終了日で扱う', () => {
  const event = normalizeGoogleEvent({
    id: 'a', summary: '合宿', start: { date: '2026-12-26' }, end: { date: '2026-12-29' },
  }, calendar);
  assert.equal(event.allDay, true);
  assert.equal(eventsOnDate([event], '2026-12-26').length, 1);
  assert.equal(eventsOnDate([event], '2026-12-28').length, 1);
  assert.equal(eventsOnDate([event], '2026-12-29').length, 0);
});

test('キャンセル済みと時刻のみ予定', () => {
  assert.equal(normalizeGoogleEvent({
    id: 'x', status: 'cancelled',
    start: { dateTime: '2026-12-26T09:00:00+09:00' }, end: { dateTime: '2026-12-26T10:00:00+09:00' },
  }, calendar), null);
  const point = timed('p', '荷物受け取り', '2026-12-26T19:00:00+09:00', '2026-12-26T19:00:00+09:00');
  assert.equal(point.pointInTime, true);
});

test('バー位置と幅は実際の時刻・所要時間に比例する', () => {
  const school = timed('s', '学校', '2026-12-26T08:00:00+09:00', '2026-12-26T16:00:00+09:00');
  const { items } = layoutDayBars([school], '2026-12-26');
  assert.ok(Math.abs(items[0].leftPct - (8 / 24) * 100) < 0.001);
  assert.ok(Math.abs(items[0].widthPct - (8 / 24) * 100) < 0.001);
  assert.equal(items[0].showTitle, true);
});

test('時刻のみ予定は指定時刻中心に1時間分の帯になる', () => {
  const point = timed('p', '荷物受け取り', '2026-12-26T19:00:00+09:00', '2026-12-26T19:00:00+09:00');
  const { items } = layoutDayBars([point], '2026-12-26');
  assert.ok(Math.abs(items[0].widthPct - (1 / 24) * 100) < 0.001);
  assert.ok(Math.abs(items[0].centerPct - (19 / 24) * 100) < 0.001);
  assert.equal(items[0].showTitle, false);
});

test('短い予定は最小幅まで広げ、端では寄せる', () => {
  const short = timed('a', '短い', '2026-12-26T10:00:00+09:00', '2026-12-26T10:15:00+09:00');
  const edge = timed('b', '深夜', '2026-12-26T23:50:00+09:00', '2026-12-26T23:55:00+09:00');
  const { items } = layoutDayBars([short, edge], '2026-12-26');
  assert.ok(Math.abs(items[0].widthPct - (1 / 24) * 100) < 0.001);
  assert.ok(items[1].leftPct + items[1].widthPct <= 100.001);
});

test('重なる予定と広げた帯は段を分ける', () => {
  const a = timed('a', 'A', '2026-12-26T10:00:00+09:00', '2026-12-26T11:00:00+09:00');
  const b = timed('b', 'B', '2026-12-26T10:30:00+09:00', '2026-12-26T10:40:00+09:00');
  const c = timed('c', 'C', '2026-12-26T12:00:00+09:00', '2026-12-26T13:00:00+09:00');
  const { items, laneCount } = layoutDayBars([a, b, c], '2026-12-26');
  assert.notEqual(items[0].lane, items[1].lane);
  assert.equal(items[2].lane, 0);
  assert.equal(laneCount, 2);
});

test('日をまたぐ予定はその日の範囲で切り取る', () => {
  const overnight = timed('n', '夜行', '2026-12-26T22:00:00+09:00', '2026-12-27T02:00:00+09:00');
  assert.equal(eventsOnDate([overnight], '2026-12-26').length, 1);
  assert.equal(eventsOnDate([overnight], '2026-12-27').length, 1);
  const { items } = layoutDayBars([overnight], '2026-12-27');
  assert.equal(items[0].leftPct, 0);
  assert.ok(Math.abs(items[0].widthPct - (2 / 24) * 100) < 0.001);
});

test('番号は開始時刻順で、2桁番号は最小幅が広い', () => {
  const events = [];
  for (let i = 0; i < 10; i += 1) {
    const hour = String(i).padStart(2, '0');
    events.push(timed(`e${i}`, `予定${i}`, `2026-12-26T${hour}:00:00+09:00`, `2026-12-26T${hour}:10:00+09:00`));
  }
  const { items } = layoutDayBars(events, '2026-12-26');
  assert.equal(items[9].number, 10);
  assert.ok(Math.abs(items[9].widthPct - (1.5 / 24) * 100) < 0.001);
});

test('次の予定は開始時刻順で選ぶ（遠い終日予定に引っ張られない）', () => {
  const allDayLater = normalizeGoogleEvent({
    id: 'camp', summary: '合宿', start: { date: '2027-01-15' }, end: { date: '2027-01-18' },
  }, calendar);
  const exam = timed('exam', '模試', '2026-12-31T09:00:00+09:00', '2026-12-31T15:00:00+09:00');
  const now = Date.parse('2026-12-26T18:00:00+09:00');
  assert.equal(nextEvent([allDayLater, exam], now).title, '模試');
});
