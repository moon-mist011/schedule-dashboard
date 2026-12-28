// Googleカレンダー取得（静的版: Google Identity Services のトークン方式）。
// アクセストークンはメモリのみに保持し、localStorage へ保存しない。
// 将来、裏側（Cloudflare Workers等）で更新トークンを保持する形に替える場合は、
// このファイルと同じ形（listCalendars / listEvents）を持つ実装に差し替える。

import { normalizeGoogleEvent } from './events.js';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  // 予定の表示と追加に使う（編集・削除の画面は出していない）
  'https://www.googleapis.com/auth/calendar.events',
].join(' ');
const API_BASE = 'https://www.googleapis.com/calendar/v3';

let gisPromise = null;
function loadGis() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GIS_SRC;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Googleのログイン用スクリプトを読み込めませんでした'));
      document.head.appendChild(script);
    });
  }
  return gisPromise;
}

export class CalendarAuthError extends Error {
  constructor(message) {
    super(message);
    this.code = 'AUTH_EXPIRED';
  }
}

export class GoogleCalendarProvider {
  constructor(getClientId) {
    this.getClientId = getClientId;
    this.accessToken = null;
    this.tokenExpiresAt = 0;
  }

  get connected() {
    return Boolean(this.accessToken) && Date.now() < this.tokenExpiresAt;
  }

  async connect() {
    const clientId = this.getClientId();
    if (!clientId) throw new Error('Google クライアント ID が未設定です。設定画面で入力してください。');
    await loadGis();
    const token = await new Promise((resolve, reject) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPES,
        callback: (response) => {
          if (response.error) {
            reject(new Error(`Googleへの接続に失敗しました（${response.error}）`));
          } else {
            resolve(response);
          }
        },
        error_callback: (error) => {
          reject(new Error(`Googleへの接続が中断されました（${error?.type || 'unknown'}）`));
        },
      });
      client.requestAccessToken({ prompt: '' });
    });
    this.accessToken = token.access_token;
    this.tokenExpiresAt = Date.now() + (Number(token.expires_in) || 3600) * 1000;
  }

  disconnect() {
    if (this.accessToken && globalThis.google?.accounts?.oauth2) {
      google.accounts.oauth2.revoke(this.accessToken, () => {});
    }
    this.accessToken = null;
    this.tokenExpiresAt = 0;
  }

  async api(path, { method = 'GET', body = null } = {}) {
    if (!this.connected) throw new CalendarAuthError('Googleカレンダーの認証が切れています。再接続してください。');
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
    });
    if (response.status === 401) {
      this.accessToken = null;
      this.tokenExpiresAt = 0;
      throw new CalendarAuthError('Googleカレンダーの認証が切れています。再接続してください。');
    }
    if (!response.ok) {
      throw new Error(`Googleカレンダーの${method === 'POST' ? '予定追加' : '取得'}に失敗しました（${response.status}）`);
    }
    return response.json();
  }

  async listCalendars() {
    const calendars = [];
    let pageToken = '';
    do {
      const query = new URLSearchParams({ maxResults: '250', showHidden: 'true' });
      if (pageToken) query.set('pageToken', pageToken);
      const data = await this.api(`/users/me/calendarList?${query}`);
      for (const item of data.items || []) {
        calendars.push({
          id: item.id,
          name: item.summaryOverride || item.summary || item.id,
          color: item.backgroundColor || '#5f6660',
          primary: item.primary === true,
          accessRole: item.accessRole || '',
        });
      }
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    return calendars;
  }

  async listEvents(calendars, rangeStartMs, rangeEndMs) {
    const perCalendar = await Promise.all(calendars.map(async (calendar) => {
      const events = [];
      let pageToken = '';
      do {
        const query = new URLSearchParams({
          singleEvents: 'true',
          orderBy: 'startTime',
          timeMin: new Date(rangeStartMs).toISOString(),
          timeMax: new Date(rangeEndMs).toISOString(),
          timeZone: 'Asia/Tokyo',
          maxResults: '2500',
        });
        if (pageToken) query.set('pageToken', pageToken);
        const data = await this.api(`/calendars/${encodeURIComponent(calendar.id)}/events?${query}`);
        for (const raw of data.items || []) {
          const event = normalizeGoogleEvent(raw, calendar);
          if (event) events.push(event);
        }
        pageToken = data.nextPageToken || '';
      } while (pageToken);
      return events;
    }));
    return perCalendar.flat();
  }

  async createEvent(calendarId, payload) {
    return this.api(`/calendars/${encodeURIComponent(calendarId)}/events`, {
      method: 'POST',
      body: payload,
    });
  }
}
