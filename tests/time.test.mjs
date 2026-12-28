import assert from 'node:assert/strict';
import test from 'node:test';
import {
  diffDateKeys, formatCountdown, formatRemaining, jstMidnightMs, todayKey, weatherWindow,
} from '../js/time.js';

const jst = (iso) => Date.parse(`${iso}+09:00`);

test('暦日差は時刻によらず日付だけで決まる', () => {
  assert.equal(diffDateKeys('2026-12-26', '2026-12-26'), 0);
  assert.equal(diffDateKeys('2026-12-26', '2026-12-27'), 1);
  assert.equal(diffDateKeys('2026-12-31', '2027-01-03'), 3);
});

test('日までカウントダウンは当日0日で、日付を跨ぐと減る', () => {
  const target = {
    startMs: jst('2026-12-28T09:00:00'),
    endMs: jst('2026-12-28T17:00:00'),
    startKey: '2026-12-28',
    pointInTime: false,
  };
  assert.equal(formatCountdown(jst('2026-12-26T23:59:59'), target, 'day').text, 'あと2日');
  assert.equal(formatCountdown(jst('2026-12-27T00:00:00'), target, 'day').text, 'あと1日');
  assert.equal(formatCountdown(jst('2026-12-28T08:00:00'), target, 'day').text, 'あと0日');
});

test('表示単位ごとの整形（切り捨て）', () => {
  const ms = ((2 * 24 + 3) * 3600 + 14 * 60 + 5) * 1000 + 999;
  assert.equal(formatRemaining(ms, 'hour'), '2日3時間');
  assert.equal(formatRemaining(ms, 'minute'), '2日3時間14分');
  assert.equal(formatRemaining(ms, 'second'), '2日 03:14:05');
  assert.equal(formatRemaining(3 * 3600 * 1000 + 14 * 60 * 1000, 'minute'), '3時間14分');
  assert.equal(formatRemaining(14 * 60 * 1000 + 5000, 'second'), '14:05');
  assert.equal(formatRemaining(59 * 60 * 1000, 'hour'), '0時間');
});

test('進行中と終了後の表示', () => {
  const target = {
    startMs: jst('2026-12-26T09:00:00'),
    endMs: jst('2026-12-26T17:00:00'),
    startKey: '2026-12-26',
    pointInTime: false,
  };
  assert.equal(formatCountdown(jst('2026-12-26T12:00:00'), target, 'hour').text, '進行中・終了まであと5時間');
  assert.equal(formatCountdown(jst('2026-12-26T17:00:00'), target, 'hour').text, '終了しました');
  const point = { ...target, endMs: target.startMs, pointInTime: true };
  assert.equal(formatCountdown(jst('2026-12-26T09:00:01'), point, 'second').state, 'after');
});

test('天気の表示範囲は現在いる3時間区分から24時間', () => {
  const win = weatherWindow(jst('2026-12-26T18:53:00'));
  assert.equal(win.startMs, jst('2026-12-26T18:00:00'));
  assert.equal(win.endMs, jst('2026-12-27T18:00:00'));
  assert.equal(win.segments.length, 8);
  assert.equal(win.boundaries.length, 9);
  const late = weatherWindow(jst('2026-12-26T21:10:00'));
  assert.equal(late.startMs, jst('2026-12-26T21:00:00'));
  assert.equal(late.endMs, jst('2026-12-27T21:00:00'));
  const early = weatherWindow(jst('2026-12-27T00:10:00'));
  assert.equal(early.startMs, jst('2026-12-27T00:00:00'));
});

test('日本時間の日付判定', () => {
  assert.equal(todayKey(jst('2026-12-26T23:59:59')), '2026-12-26');
  assert.equal(todayKey(jst('2026-12-27T00:00:00')), '2026-12-27');
  assert.equal(jstMidnightMs('2026-12-27'), jst('2026-12-27T00:00:00'));
});
