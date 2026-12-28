// 設定の保存（localStorage）。アクセストークンはここに保存しない。

import { REGIONS } from './weather.js';

const STORAGE_KEY = 'schedule-dashboard-settings-v1';

export const DEFAULT_SETTINGS = {
  settingsVersion: 2,
  regionIds: ['yokohama'],
  currentRegionId: 'yokohama',
  homeRegionId: 'yokohama',
  // null = まだ選んでいない（接続後にメイン＋祝日を初期選択する）。[] = 全部外した状態。
  selectedCalendarIds: null,
  googleClientId: '',
  countdown: {
    enabled: false,
    mode: 'none', // 'none' | 'auto' | 'event'
    eventId: null,
    snapshot: null,
    unit: 'second', // 'day' | 'hour' | 'minute' | 'second'
  },
};

export function sanitizeSettings(raw) {
  const settings = structuredClone(DEFAULT_SETTINGS);
  if (!raw || typeof raw !== 'object') return settings;
  const validRegionIds = new Set(REGIONS.map((r) => r.id));
  if (Array.isArray(raw.regionIds)) {
    let ids = raw.regionIds.filter((id) => validRegionIds.has(id));
    // v1 の初期登録だった平塚・つくばは、v2 への移行時に一度だけ外す。
    // 移行後に設定画面から自分で登録し直した場合は、そのまま保持する。
    if (raw.settingsVersion !== 2) {
      ids = ids.filter((id) => id !== 'hiratsuka' && id !== 'tsukuba');
    }
    if (ids.length) settings.regionIds = [...new Set(ids)];
  }
  if (validRegionIds.has(raw.currentRegionId) && settings.regionIds.includes(raw.currentRegionId)) {
    settings.currentRegionId = raw.currentRegionId;
  } else {
    settings.currentRegionId = settings.regionIds[0];
  }
  if (validRegionIds.has(raw.homeRegionId) && settings.regionIds.includes(raw.homeRegionId)) {
    settings.homeRegionId = raw.homeRegionId;
  } else {
    settings.homeRegionId = settings.regionIds[0];
  }
  if (Array.isArray(raw.selectedCalendarIds)) {
    settings.selectedCalendarIds = raw.selectedCalendarIds.filter((id) => typeof id === 'string');
  }
  if (typeof raw.googleClientId === 'string') settings.googleClientId = raw.googleClientId.trim();
  const cd = raw.countdown;
  if (cd && typeof cd === 'object') {
    settings.countdown.enabled = cd.enabled === true;
    if (['none', 'auto', 'event'].includes(cd.mode)) settings.countdown.mode = cd.mode;
    if (typeof cd.eventId === 'string') settings.countdown.eventId = cd.eventId;
    if (cd.snapshot && typeof cd.snapshot === 'object') settings.countdown.snapshot = cd.snapshot;
    if (['day', 'hour', 'minute', 'second'].includes(cd.unit)) settings.countdown.unit = cd.unit;
  }
  return settings;
}

export function loadSettings(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return sanitizeSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return sanitizeSettings(null);
  }
}

export function saveSettings(settings, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 保存できなくても画面は動かす
  }
}
