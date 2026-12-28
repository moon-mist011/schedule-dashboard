// 気象庁JSONの取得と整形。将来、裏側（Cloudflare Workers等）経由に
// 差し替える場合は fetchWeather の中身だけを置き換えればよい。

import { addDaysToKey, jstParts, todayKey, weatherWindow } from './time.js';

export const REGIONS = [
  { id: 'hiratsuka', name: '平塚市', officeCode: '140000', class10Code: '140010', areaLabel: '神奈川県東部' },
  { id: 'yokohama', name: '横浜市', officeCode: '140000', class10Code: '140010', areaLabel: '神奈川県東部' },
  { id: 'tsukuba', name: 'つくば市', officeCode: '080000', class10Code: '080020', areaLabel: '茨城県南部' },
  { id: 'isehara', name: '伊勢原市', officeCode: '140000', class10Code: '140020', areaLabel: '神奈川県西部' },
  { id: 'chiyoda', name: '東京都千代田区', officeCode: '130000', class10Code: '130010', areaLabel: '東京地方' },
  { id: 'osaka', name: '大阪市', officeCode: '270000', class10Code: '270000', areaLabel: '大阪府' },
  { id: 'nagoya', name: '名古屋市', officeCode: '230000', class10Code: '230010', areaLabel: '愛知県西部' },
  { id: 'sapporo', name: '札幌市', officeCode: '016000', class10Code: '016010', areaLabel: '石狩地方' },
  { id: 'fukuoka', name: '福岡市', officeCode: '400000', class10Code: '400010', areaLabel: '福岡地方' },
  { id: 'sendai', name: '仙台市', officeCode: '040000', class10Code: '040010', areaLabel: '宮城県東部' },
];

export function regionById(id) {
  return REGIONS.find((r) => r.id === id) || REGIONS[0];
}

export function vpfdUrl(region) {
  return `https://www.jma.go.jp/bosai/jmatile/data/wdist/VPFD/${region.class10Code}.json`;
}

export function forecastUrl(region) {
  return `https://www.jma.go.jp/bosai/forecast/data/forecast/${region.officeCode}.json`;
}

/** 天気文・天気コードからアイコン種別を決める。雨は傘マークにする前提で 'rain' を返す。 */
export function weatherKindFromText(text) {
  if (!text) return 'unknown';
  if (text.includes('雷')) return 'thunder';
  const keywords = [
    ['晴', 'sunny'], ['くもり', 'cloudy'], ['曇', 'cloudy'],
    ['雨', 'rain'], ['雪', 'snow'], ['霧', 'cloudy'],
  ];
  let best = null;
  for (const [word, kind] of keywords) {
    const idx = text.indexOf(word);
    if (idx >= 0 && (best === null || idx < best.idx)) best = { idx, kind };
  }
  return best ? best.kind : 'unknown';
}

export function weatherKindFromCode(code) {
  if (!code) return 'unknown';
  const head = String(code)[0];
  if (head === '1') return 'sunny';
  if (head === '2') return 'cloudy';
  if (head === '3') return 'rain';
  if (head === '4') return 'snow';
  return 'unknown';
}

const toNumberOrNull = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** VPFD（地域時系列予報）を表示範囲の8区間に対応付ける。欠けた区間は null。 */
export function parseVpfd(json, window) {
  const areaSeries = json?.areaTimeSeries || {};
  const weatherByStart = new Map();
  (areaSeries.timeDefines || []).forEach((def, i) => {
    weatherByStart.set(Date.parse(def.dateTime), areaSeries.weather?.[i] ?? null);
  });
  const pointSeries = json?.pointTimeSeries || {};
  const tempByStart = new Map();
  (pointSeries.timeDefines || []).forEach((def, i) => {
    tempByStart.set(Date.parse(def.dateTime), toNumberOrNull(pointSeries.temperature?.[i]));
  });
  const segments = window.segments.map((seg) => {
    const text = weatherByStart.get(seg.startMs) ?? null;
    return {
      ...seg,
      text,
      kind: weatherKindFromText(text),
      temp: tempByStart.has(seg.startMs) ? tempByStart.get(seg.startMs) : null,
    };
  });
  return {
    reportMs: json?.reportDateTime ? Date.parse(json.reportDateTime) : null,
    pointName: pointSeries.pointNameJP || null,
    segments,
  };
}

/** 府県予報から6時間区間の降水確率を取り出す。 */
export function parsePops(forecastJson, region) {
  const series = forecastJson?.[0]?.timeSeries?.[1];
  if (!series) return [];
  const area = (series.areas || []).find((a) => a.area?.code === region.class10Code)
    || (series.areas || [])[0];
  if (!area) return [];
  return (series.timeDefines || []).map((define, i) => {
    const startMs = Date.parse(define);
    return { startMs, endMs: startMs + 6 * 60 * 60 * 1000, value: toNumberOrNull(area.pops?.[i]) };
  });
}

/**
 * 降水確率（6時間区間）と表示範囲（24時間）の重なりを、表示幅の割合で返す。
 * 区間の途中から始まる場合は最初の幅が狭くなる。データのない部分は value=null。
 */
export function popOverlaps(window, pops) {
  const { startMs, endMs } = window;
  const total = endMs - startMs;
  const clipped = pops
    .map((p) => ({ startMs: Math.max(p.startMs, startMs), endMs: Math.min(p.endMs, endMs), value: p.value }))
    .filter((p) => p.endMs > p.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const result = [];
  let cursor = startMs;
  for (const seg of clipped) {
    if (seg.startMs > cursor) {
      result.push({ startMs: cursor, endMs: seg.startMs, value: null });
    }
    result.push(seg);
    cursor = Math.max(cursor, seg.endMs);
  }
  if (cursor < endMs) result.push({ startMs: cursor, endMs, value: null });
  return result.map((seg) => ({
    ...seg,
    leftPct: ((seg.startMs - startMs) / total) * 100,
    widthPct: ((seg.endMs - seg.startMs) / total) * 100,
  }));
}

function pickArea(areas, codes) {
  if (!areas?.length) return null;
  for (const code of codes) {
    const found = areas.find((a) => a.area?.code === code);
    if (found) return found;
  }
  return areas.length === 1 ? areas[0] : areas[0];
}

function pickPointArea(areas, pointName) {
  if (!areas?.length) return null;
  if (pointName) {
    const found = areas.find((a) => a.area?.name === pointName);
    if (found) return found;
  }
  return areas[0];
}

/** 短期予報と週間予報を組み合わせて今日から7日分にする。 */
export function parseWeekly(forecastJson, region, pointName, fromKey) {
  const byDate = new Map();
  const ensure = (key) => {
    if (!byDate.has(key)) {
      byDate.set(key, { key, code: null, text: null, pop: null, tempMin: null, tempMax: null });
    }
    return byDate.get(key);
  };

  const short = forecastJson?.[0];
  const weekly = forecastJson?.[1];

  // 週間（先に入れて、短期で上書きする）
  const weeklyWeather = weekly?.timeSeries?.[0];
  if (weeklyWeather) {
    const area = pickArea(weeklyWeather.areas, [region.officeCode, region.class10Code]);
    (weeklyWeather.timeDefines || []).forEach((define, i) => {
      const day = ensure(todayKey(Date.parse(define)));
      day.code = area?.weatherCodes?.[i] || null;
      day.pop = toNumberOrNull(area?.pops?.[i]);
    });
  }
  const weeklyTemps = weekly?.timeSeries?.[1];
  if (weeklyTemps) {
    const area = pickPointArea(weeklyTemps.areas, pointName);
    (weeklyTemps.timeDefines || []).forEach((define, i) => {
      const day = ensure(todayKey(Date.parse(define)));
      day.tempMin = toNumberOrNull(area?.tempsMin?.[i]);
      day.tempMax = toNumberOrNull(area?.tempsMax?.[i]);
    });
  }

  // 短期の天気（今日〜明後日）。同じ日に複数あれば最初のものを採る。
  const shortWeather = short?.timeSeries?.[0];
  if (shortWeather) {
    const area = pickArea(shortWeather.areas, [region.class10Code, region.officeCode]);
    const seen = new Set();
    (shortWeather.timeDefines || []).forEach((define, i) => {
      const key = todayKey(Date.parse(define));
      if (seen.has(key)) return;
      seen.add(key);
      const day = ensure(key);
      if (area?.weatherCodes?.[i]) day.code = area.weatherCodes[i];
      if (area?.weathers?.[i]) day.text = area.weathers[i];
    });
  }

  // 短期の降水確率（6時間区間）を日ごとに最大値へ。週間が欠けた日を補う。
  const pops = parsePops(forecastJson, region);
  const shortPopByDate = new Map();
  for (const pop of pops) {
    if (pop.value === null) continue;
    const key = todayKey(pop.startMs);
    shortPopByDate.set(key, Math.max(shortPopByDate.get(key) ?? -1, pop.value));
  }
  for (const [key, value] of shortPopByDate) {
    const day = ensure(key);
    if (day.pop === null) day.pop = value;
  }

  // 短期の気温。0時の定義はその日の最低、9時の定義はその日の最高。
  const shortTemps = short?.timeSeries?.[2];
  if (shortTemps) {
    const area = pickPointArea(shortTemps.areas, pointName);
    (shortTemps.timeDefines || []).forEach((define, i) => {
      const ms = Date.parse(define);
      const { hour } = jstParts(ms);
      const value = toNumberOrNull(area?.temps?.[i]);
      if (value === null) return;
      const day = ensure(todayKey(ms));
      if (hour === 0) day.tempMin = value;
      else if (hour === 9) day.tempMax = value;
    });
  }

  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const key = addDaysToKey(fromKey, i);
    const day = byDate.get(key) || { key, code: null, text: null, pop: null, tempMin: null, tempMax: null };
    days.push({ ...day, kind: day.code ? weatherKindFromCode(day.code) : weatherKindFromText(day.text) });
  }
  return days;
}

/** 気象庁JSONを取得して表示用データに整える。失敗したら例外を投げる（ダミーで埋めない）。 */
export async function fetchWeather(region, now = Date.now(), fetchFn = fetch) {
  const [vpfdRes, forecastRes] = await Promise.all([
    fetchFn(vpfdUrl(region), { cache: 'no-store' }),
    fetchFn(forecastUrl(region), { cache: 'no-store' }),
  ]);
  if (!vpfdRes.ok) throw new Error(`気象庁の地域時系列予報を取得できませんでした（${vpfdRes.status}）`);
  if (!forecastRes.ok) throw new Error(`気象庁の府県予報を取得できませんでした（${forecastRes.status}）`);
  const [vpfdJson, forecastJson] = await Promise.all([vpfdRes.json(), forecastRes.json()]);
  const window = weatherWindow(now);
  const vpfd = parseVpfd(vpfdJson, window);
  const pops = parsePops(forecastJson, region);
  return {
    region,
    window,
    reportMs: vpfd.reportMs,
    pointName: vpfd.pointName,
    segments: vpfd.segments,
    popSegments: popOverlaps(window, pops),
    weekly: parseWeekly(forecastJson, region, vpfd.pointName, todayKey(now)),
    fetchedAt: Date.now(),
  };
}
