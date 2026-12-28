import assert from 'node:assert/strict';
import test from 'node:test';
import { weatherWindow } from '../js/time.js';
import {
  parsePops, parseVpfd, parseWeekly, popOverlaps, regionById,
  weatherKindFromCode, weatherKindFromText,
} from '../js/weather.js';

const jst = (iso) => Date.parse(`${iso}+09:00`);
const hiratsuka = regionById('hiratsuka');

test('降水確率の重なり: 18時開始は25%ずつ4区間', () => {
  const win = weatherWindow(jst('2026-12-26T18:53:00'));
  const pops = [
    { startMs: jst('2026-12-26T18:00:00'), endMs: jst('2026-12-27T00:00:00'), value: 0 },
    { startMs: jst('2026-12-27T00:00:00'), endMs: jst('2026-12-27T06:00:00'), value: 20 },
    { startMs: jst('2026-12-27T06:00:00'), endMs: jst('2026-12-27T12:00:00'), value: 90 },
    { startMs: jst('2026-12-27T12:00:00'), endMs: jst('2026-12-27T18:00:00'), value: 90 },
  ];
  const result = popOverlaps(win, pops);
  assert.deepEqual(result.map((s) => s.value), [0, 20, 90, 90]);
  assert.deepEqual(result.map((s) => s.widthPct), [25, 25, 25, 25]);
});

test('降水確率の重なり: 21時開始は両端が半分の幅になる', () => {
  const win = weatherWindow(jst('2026-12-26T21:10:00'));
  const pops = [
    { startMs: jst('2026-12-26T18:00:00'), endMs: jst('2026-12-27T00:00:00'), value: 0 },
    { startMs: jst('2026-12-27T00:00:00'), endMs: jst('2026-12-27T06:00:00'), value: 20 },
    { startMs: jst('2026-12-27T06:00:00'), endMs: jst('2026-12-27T12:00:00'), value: 90 },
    { startMs: jst('2026-12-27T12:00:00'), endMs: jst('2026-12-27T18:00:00'), value: 90 },
    { startMs: jst('2026-12-27T18:00:00'), endMs: jst('2026-12-28T00:00:00'), value: 20 },
  ];
  const result = popOverlaps(win, pops);
  assert.deepEqual(result.map((s) => s.value), [0, 20, 90, 90, 20]);
  assert.deepEqual(result.map((s) => s.widthPct), [12.5, 25, 25, 25, 12.5]);
});

test('降水確率が欠けた部分は null になる', () => {
  const win = weatherWindow(jst('2026-12-26T18:00:00'));
  const result = popOverlaps(win, [
    { startMs: jst('2026-12-26T18:00:00'), endMs: jst('2026-12-27T00:00:00'), value: 30 },
  ]);
  assert.equal(result[0].value, 30);
  assert.equal(result[1].value, null);
  assert.equal(result[1].widthPct, 75);
});

test('VPFDの8区間対応付けと欠けた区間', () => {
  const win = weatherWindow(jst('2026-12-26T18:53:00'));
  const json = {
    reportDateTime: '2026-12-26T17:00:00+09:00',
    areaTimeSeries: {
      timeDefines: [
        { dateTime: '2026-12-26T18:00:00+09:00', duration: 'PT3H' },
        { dateTime: '2026-12-26T21:00:00+09:00', duration: 'PT3H' },
      ],
      weather: ['晴れ', 'くもり時々雨'],
    },
    pointTimeSeries: {
      pointNameJP: '横浜',
      timeDefines: [
        { dateTime: '2026-12-26T18:00:00+09:00' },
        { dateTime: '2026-12-26T21:00:00+09:00' },
      ],
      temperature: [13, 11],
    },
  };
  const parsed = parseVpfd(json, win);
  assert.equal(parsed.pointName, '横浜');
  assert.equal(parsed.segments.length, 8);
  assert.equal(parsed.segments[0].kind, 'sunny');
  assert.equal(parsed.segments[0].temp, 13);
  assert.equal(parsed.segments[1].temp, 11);
  assert.equal(parsed.segments[2].text, null);
  assert.equal(parsed.segments[2].temp, null);
});

test('府県予報から降水確率を取り出す', () => {
  const forecast = [{
    timeSeries: [
      {},
      {
        timeDefines: ['2026-12-26T18:00:00+09:00', '2026-12-27T00:00:00+09:00'],
        areas: [
          { area: { name: '東部', code: '140010' }, pops: ['30', '10'] },
          { area: { name: '西部', code: '140020' }, pops: ['40', '20'] },
        ],
      },
    ],
  }];
  const pops = parsePops(forecast, hiratsuka);
  assert.deepEqual(pops.map((p) => p.value), [30, 10]);
  assert.equal(pops[0].endMs - pops[0].startMs, 6 * 3600 * 1000);
});

test('週間天気は短期と週間を組み合わせて7日分', () => {
  const forecast = [
    {
      timeSeries: [
        {
          timeDefines: ['2026-12-26T17:00:00+09:00', '2026-12-27T00:00:00+09:00', '2026-12-28T00:00:00+09:00'],
          areas: [{
            area: { name: '東部', code: '140010' },
            weatherCodes: ['371', '100', '100'],
            weathers: ['雪か雨　夜　くもり', '晴れ', '晴れ'],
          }],
        },
        {
          timeDefines: ['2026-12-26T18:00:00+09:00', '2026-12-27T00:00:00+09:00', '2026-12-27T06:00:00+09:00'],
          areas: [{ area: { name: '東部', code: '140010' }, pops: ['30', '10', '0'] }],
        },
        {
          timeDefines: ['2026-12-27T00:00:00+09:00', '2026-12-27T09:00:00+09:00'],
          areas: [{ area: { name: '横浜', code: '46106' }, temps: ['2', '9'] }],
        },
      ],
    },
    {
      timeSeries: [
        {
          timeDefines: ['2026-12-27T00:00:00+09:00', '2026-12-28T00:00:00+09:00', '2026-12-29T00:00:00+09:00',
            '2026-12-30T00:00:00+09:00', '2026-12-31T00:00:00+09:00', '2027-01-01T00:00:00+09:00', '2027-01-02T00:00:00+09:00'],
          areas: [{
            area: { name: '神奈川県', code: '140000' },
            weatherCodes: ['100', '100', '101', '101', '200', '202', '101'],
            pops: ['', '10', '10', '10', '40', '60', '20'],
          }],
        },
        {
          timeDefines: ['2026-12-27T00:00:00+09:00', '2026-12-28T00:00:00+09:00', '2026-12-29T00:00:00+09:00',
            '2026-12-30T00:00:00+09:00', '2026-12-31T00:00:00+09:00', '2027-01-01T00:00:00+09:00', '2027-01-02T00:00:00+09:00'],
          areas: [{
            area: { name: '横浜', code: '46106' },
            tempsMin: ['', '2', '5', '4', '4', '5', '3'],
            tempsMax: ['', '11', '13', '10', '10', '15', '10'],
          }],
        },
      ],
    },
  ];
  const weekly = parseWeekly(forecast, hiratsuka, '横浜', '2026-12-26');
  assert.equal(weekly.length, 7);
  assert.equal(weekly[0].key, '2026-12-26');
  assert.equal(weekly[0].pop, 30); // 今日は短期の最大値で補う
  assert.equal(weekly[1].key, '2026-12-27');
  assert.equal(weekly[1].kind, 'sunny');
  assert.equal(weekly[1].tempMin, 2); // 短期の気温を優先
  assert.equal(weekly[1].tempMax, 9);
  assert.equal(weekly[1].pop, 10); // 週間が空欄なので短期で補う
  assert.equal(weekly[6].key, '2027-01-01');
  assert.equal(weekly[6].kind, 'cloudy');
  assert.equal(weekly[6].pop, 60);
});

test('天気アイコン種別の判定', () => {
  assert.equal(weatherKindFromText('晴れ'), 'sunny');
  assert.equal(weatherKindFromText('くもり時々雨'), 'cloudy');
  assert.equal(weatherKindFromText('雨'), 'rain');
  assert.equal(weatherKindFromText('雪'), 'snow');
  assert.equal(weatherKindFromText('くもり　所により雷'), 'thunder');
  assert.equal(weatherKindFromCode('100'), 'sunny');
  assert.equal(weatherKindFromCode('200'), 'cloudy');
  assert.equal(weatherKindFromCode('300'), 'rain');
  assert.equal(weatherKindFromCode('400'), 'snow');
});
