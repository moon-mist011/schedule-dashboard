// 画面表示と状態管理。データ取得は weather.js / google-calendar.js、
// 計算は time.js / events.js、設定保存は settings.js に分けてある。

import { APP_VERSION, DEFAULT_GOOGLE_CLIENT_ID } from '../config.js';
import {
  addDaysToKey, formatCountdown, formatDateLong, formatDateShort, formatEventTimeOnDate,
  formatEventWhen, formatMonthDay, formatTimeHM, jstMidnightMs, jstParts, parseDateKey,
  todayKey, weatherWindow, weekdayOfKey, WEEKDAY_JA,
} from './time.js';
import { fetchWeather, regionById, REGIONS } from './weather.js';
import {
  buildGoogleEventPayload, defaultSelectedCalendarIds, eventsOnDate, futureEvents,
  isHolidayCalendar, isWritableCalendar, layoutDayBars, nextEvent, normalizeGoogleEvent,
  readableTextColor, shouldAutoRefreshCalendar, sortEvents,
} from './events.js';
import { loadSettings, saveSettings } from './settings.js';
import { CalendarAuthError, GoogleCalendarProvider } from './google-calendar.js';
import { demoCalendars, demoEvents } from './demo.js';
import { weatherIcon } from './icons.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const demoMode = new URLSearchParams(location.search).get('demo') === '1';

const settings = loadSettings();
if (demoMode && settings.selectedCalendarIds === null) {
  // デモでは重なり表示も確認できるよう全サンプルカレンダーを表示する（保存はしない）
  settings.selectedCalendarIds = demoCalendars().map((c) => c.id);
}
if (!demoMode && settings.homeRegionId) {
  // 開くたびに「最初に開く地域」から始める
  settings.currentRegionId = settings.homeRegionId;
}

const state = {
  weather: { status: 'loading', data: null, error: null, seq: 0 },
  calendar: {
    status: demoMode ? 'ready' : 'disconnected', // disconnected | loading | ready | error
    calendars: demoMode ? demoCalendars() : [],
    events: demoMode ? demoEvents() : [],
    error: null,
    loadedRange: null,
    lastUpdated: demoMode ? Date.now() : null,
  },
  tab: 'week',
  monthCursor: todayKey().slice(0, 7), // yyyy-mm
  selectedDate: todayKey(),
  settingsCalendarQuery: '',
  settingsRegionQuery: '',
  countdownQuery: '',
};

const provider = new GoogleCalendarProvider(
  () => settings.googleClientId || DEFAULT_GOOGLE_CLIENT_ID,
);

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function persist() {
  saveSettings(settings);
}

function clientIdConfigured() {
  return Boolean(settings.googleClientId || DEFAULT_GOOGLE_CLIENT_ID);
}

function selectedCalendars() {
  const ids = settings.selectedCalendarIds;
  if (!ids) return state.calendar.calendars.filter(
    (c) => defaultSelectedCalendarIds(state.calendar.calendars).includes(c.id),
  );
  return state.calendar.calendars.filter((c) => ids.includes(c.id));
}

function visibleEvents() {
  const ids = new Set(selectedCalendars().map((c) => c.id));
  return state.calendar.events.filter((e) => ids.has(e.calendarId));
}

/* ---------------- 予定の追加 ---------------- */

function writableCalendars() {
  return state.calendar.calendars.filter(isWritableCalendar);
}

function renderAddEventForm(dateKey, error = '') {
  const calendars = writableCalendars();
  const selectedIds = new Set(selectedCalendars().map((c) => c.id));
  const defaultCalendar = calendars.find((c) => c.primary && selectedIds.has(c.id))
    || calendars.find((c) => selectedIds.has(c.id))
    || calendars.find((c) => c.primary)
    || calendars[0];
  const nowParts = jstParts(Date.now());
  const isToday = dateKey === todayKey();
  const startHour = isToday ? Math.min(nowParts.hour + 1, 22) : 9;
  const startTime = `${String(startHour).padStart(2, '0')}:00`;
  const endTime = `${String(startHour + 1).padStart(2, '0')}:00`;
  const options = calendars.map((c) => `
    <option value="${escapeHtml(c.id)}" ${c.id === defaultCalendar?.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
  $('add-event-body').innerHTML = `
    <form id="add-event-form" class="add-event-form">
      ${error ? `<p class="state-error">${escapeHtml(error)}</p>` : ''}
      <label class="form-field">
        <span>タイトル</span>
        <input id="add-event-title-input" class="text-input" type="text" required autocomplete="off" placeholder="予定のタイトル">
      </label>
      <label class="form-field">
        <span>カレンダー</span>
        <select id="add-event-calendar" class="text-input" required>${options}</select>
      </label>
      <label class="form-field">
        <span>日付</span>
        <input id="add-event-date" class="text-input" type="date" required value="${escapeHtml(dateKey)}">
      </label>
      <label class="switch-row">
        <input id="add-event-allday" type="checkbox"> 終日
      </label>
      <div class="form-time-row">
        <label class="form-field">
          <span>開始</span>
          <input id="add-event-start" class="text-input" type="time" required value="${startTime}">
        </label>
        <label class="form-field">
          <span>終了</span>
          <input id="add-event-end" class="text-input" type="time" required value="${endTime}">
        </label>
      </div>
      <label class="form-field">
        <span>場所（任意）</span>
        <input id="add-event-location" class="text-input" type="text" autocomplete="off">
      </label>
      <label class="form-field">
        <span>説明（任意）</span>
        <textarea id="add-event-description" class="text-input" rows="3"></textarea>
      </label>
      <div class="settings-actions">
        <button id="add-event-submit" class="button button-primary" type="submit">追加する</button>
      </div>
    </form>`;
  $('add-event-title-input').focus();
}

async function openAddEvent(dateKey = todayKey()) {
  if (!demoMode && state.calendar.status !== 'ready') {
    await loadCalendar({ connectFirst: true });
    if (state.calendar.status !== 'ready') return;
  }
  if (!writableCalendars().length) {
    $('add-event-body').innerHTML = '<p class="state-error">予定を追加できるカレンダーがありません。</p>';
    $('add-event-overlay').hidden = false;
    return;
  }
  renderAddEventForm(dateKey);
  $('add-event-overlay').hidden = false;
}

async function submitAddEvent() {
  const title = $('add-event-title-input').value.trim();
  const calendarId = $('add-event-calendar').value;
  const dateKey = $('add-event-date').value;
  const allDay = $('add-event-allday').checked;
  const startTime = $('add-event-start').value;
  const endTime = $('add-event-end').value;
  const showError = (message) => {
    $('add-event-form').insertAdjacentHTML('afterbegin', `<p class="state-error">${escapeHtml(message)}</p>`);
  };
  if (!title || !calendarId || !dateKey) {
    showError('タイトル、カレンダー、日付を入力してください。');
    return;
  }
  if (!allDay && (!startTime || !endTime || endTime <= startTime)) {
    showError('終了時刻は開始時刻より後にしてください。');
    return;
  }
  const payload = buildGoogleEventPayload({
    title,
    dateKey,
    startTime,
    endTime,
    allDay,
    location: $('add-event-location').value,
    description: $('add-event-description').value,
  });
  const submit = $('add-event-submit');
  submit.disabled = true;
  submit.textContent = '追加中…';
  try {
    if (demoMode) {
      const calendar = state.calendar.calendars.find((c) => c.id === calendarId);
      const created = normalizeGoogleEvent({ id: `demo-${Date.now()}`, ...payload }, calendar);
      if (created) state.calendar.events.push(created);
    } else {
      await provider.createEvent(calendarId, payload);
    }
    if (settings.selectedCalendarIds && !settings.selectedCalendarIds.includes(calendarId)) {
      settings.selectedCalendarIds = [...settings.selectedCalendarIds, calendarId];
      persist();
    }
    $('add-event-overlay').hidden = true;
    if (demoMode) {
      renderSchedule();
      renderCountdown();
    } else {
      await loadCalendar();
    }
  } catch (error) {
    submit.disabled = false;
    submit.textContent = '追加する';
    const form = $('add-event-form');
    form.insertAdjacentHTML('afterbegin', `<p class="state-error">${escapeHtml(error.message)}</p>`);
  }
}

/* ---------------- 天気 ---------------- */

async function loadWeather() {
  const region = regionById(settings.currentRegionId);
  const seq = ++state.weather.seq;
  state.weather = { status: 'loading', data: null, error: null, seq };
  renderWeather();
  renderWeeklyWeather();
  try {
    const data = await fetchWeather(region);
    if (seq !== state.weather.seq) return; // 遅い応答で上書きしない
    state.weather = { status: 'ready', data, error: null, seq };
  } catch (error) {
    if (seq !== state.weather.seq) return;
    state.weather = { status: 'error', data: null, error: error.message, seq };
  }
  renderWeather();
  renderWeeklyWeather();
  renderHeader();
}

function renderWeather() {
  const region = regionById(settings.currentRegionId);
  $('region-button').textContent = region.name;
  $('weekly-region').textContent = region.name;
  const body = $('weather-body');
  const { status, data, error } = state.weather;
  if (status === 'loading') {
    body.innerHTML = '<p class="state-message">天気を読み込み中…</p>';
    return;
  }
  if (status === 'error') {
    body.innerHTML = `
      <p class="state-error">天気を取得できませんでした。${escapeHtml(error || '')}</p>
      <div class="state-actions"><button class="button" type="button" data-action="retry-weather">再試行</button></div>`;
    return;
  }
  const { window: win, segments, popSegments, reportMs, pointName } = data;
  const rangeLabel = `${formatMonthDay(todayKey(win.startMs))} ${jstParts(win.startMs).hour}時〜${formatMonthDay(todayKey(win.endMs))} ${jstParts(win.endMs).hour}時`;
  const reportLabel = reportMs ? `${jstParts(reportMs).hour}時発表` : '';
  const areaLabel = `${region.areaLabel}${pointName ? `／気温：${pointName}` : ''}`;

  const popEdgeMs = new Set();
  for (const seg of popSegments) { popEdgeMs.add(seg.startMs); popEdgeMs.add(seg.endMs); }

  let chart = '';
  win.boundaries.forEach((boundaryMs, i) => {
    const leftPct = (i / 8) * 100;
    const parts = jstParts(boundaryMs);
    const edgeClass = i === 0 ? ' first' : i === 8 ? ' last' : '';
    if (parts.hour === 0) {
      chart += `<span class="wx-date-label${edgeClass}" style="left:${leftPct}%">${formatMonthDay(todayKey(boundaryMs))}</span>`;
    }
    chart += `<span class="wx-boundary-label${edgeClass}" style="left:${leftPct}%">${parts.hour}時</span>`;
    const extended = popEdgeMs.has(boundaryMs) ? ' extended' : '';
    chart += `<span class="wx-line${extended}" style="left:${leftPct}%"></span>`;
  });
  segments.forEach((seg, i) => {
    const centerPct = ((i + 0.5) / 8) * 100;
    const icon = seg.text
      ? weatherIcon(seg.kind, escapeHtml(seg.text))
      : '<span class="wx-missing">―</span>';
    const temp = seg.temp === null ? '―' : `${seg.temp}℃`;
    chart += `<span class="wx-cell" style="left:${centerPct}%" title="${escapeHtml(seg.text || '')}">${icon}<span class="wx-temp">${temp}</span></span>`;
  });
  for (const seg of popSegments) {
    const centerPct = seg.leftPct + seg.widthPct / 2;
    const label = seg.value === null ? '―' : `${seg.value}%`;
    chart += `<span class="wx-pop" style="left:${centerPct}%">${label}</span>`;
  }

  body.innerHTML = `
    <div class="weather-meta">
      <span>${escapeHtml(rangeLabel)}</span>
      <span>${escapeHtml(areaLabel)}</span>
      ${reportLabel ? `<span>${escapeHtml(reportLabel)}</span>` : ''}
    </div>
    <div class="wx-chart" role="img" aria-label="${escapeHtml(region.name)}の今後24時間の天気と降水確率">${chart}</div>
    <p class="weather-source">出典：<a href="https://www.jma.go.jp/bosai/forecast/" target="_blank" rel="noopener">気象庁ホームページ</a>（加工して表示）</p>`;
}

function renderWeeklyWeather() {
  const body = $('weekly-weather-body');
  const { status, data, error } = state.weather;
  if (status === 'loading') {
    body.innerHTML = '<p class="state-message">週間天気を読み込み中…</p>';
    return;
  }
  if (status === 'error') {
    body.innerHTML = `
      <p class="state-error">週間天気を取得できませんでした。</p>
      <div class="state-actions"><button class="button" type="button" data-action="retry-weather">再試行</button></div>`;
    return;
  }
  const today = todayKey();
  const rows = data.weekly.map((day) => {
    const label = day.text || '';
    const icon = day.code || day.text
      ? weatherIcon(day.kind, escapeHtml(label))
      : '<span class="wx-missing">―</span>';
    const max = day.tempMax === null ? '―' : `${day.tempMax}℃`;
    const min = day.tempMin === null ? '―' : `${day.tempMin}℃`;
    const pop = day.pop === null ? '降水 ―' : `降水 ${day.pop}%`;
    const todayClass = day.key === today ? ' today' : '';
    return `<li class="weekly-row">
      <span class="weekly-date${todayClass}">${formatDateShort(day.key)}</span>
      ${icon}
      <span class="weekly-temps"><span class="max">${max}</span> / <span class="min">${min}</span></span>
      <span class="weekly-pop">${pop}</span>
    </li>`;
  }).join('');
  body.innerHTML = `<ul class="weekly-list">${rows}</ul>`;
}

/* ---------------- カレンダー取得 ---------------- */

function requiredRange() {
  const today = todayKey();
  const monthStartKey = `${state.monthCursor}-01`;
  const { year, month } = parseDateKey(monthStartKey);
  const nextMonthKey = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  const startMs = Math.min(jstMidnightMs(today), jstMidnightMs(monthStartKey));
  const endMs = Math.max(
    jstMidnightMs(addDaysToKey(today, 91)),
    jstMidnightMs(nextMonthKey),
  );
  return { startMs, endMs };
}

async function loadCalendar({ connectFirst = false, silent = false } = {}) {
  if (demoMode) return;
  if (!silent) {
    state.calendar.status = 'loading';
    state.calendar.error = null;
    renderSchedule();
    renderCountdown();
  }
  try {
    if (connectFirst || !provider.connected) await provider.connect();
    if (!state.calendar.calendars.length || silent) {
      state.calendar.calendars = await provider.listCalendars();
      if (settings.selectedCalendarIds === null) {
        settings.selectedCalendarIds = defaultSelectedCalendarIds(state.calendar.calendars);
        persist();
      }
    }
    const range = requiredRange();
    const calendars = selectedCalendars();
    state.calendar.events = calendars.length
      ? await provider.listEvents(calendars, range.startMs, range.endMs)
      : [];
    state.calendar.loadedRange = range;
    state.calendar.lastUpdated = Date.now();
    state.calendar.error = null;
    state.calendar.status = 'ready';
  } catch (error) {
    if (silent && !(error instanceof CalendarAuthError)) {
      // 自動更新の失敗では、今出ている予定を消さずに次回へ回す
      state.calendar.error = error.message;
    } else {
      state.calendar.events = [];
      state.calendar.error = error.message;
      state.calendar.status = error instanceof CalendarAuthError ? 'disconnected' : 'error';
    }
  }
  renderHeader();
  renderSchedule();
  renderCountdown();
  if (!silent && !$('settings-overlay').hidden) renderSettings();
}

let lastAutoRefreshAttempt = 0;
async function autoRefreshCalendar(force = false) {
  const now = Date.now();
  if (demoMode || !shouldAutoRefreshCalendar({
    now,
    lastUpdated: state.calendar.lastUpdated,
    lastAttempt: lastAutoRefreshAttempt,
    connected: provider.connected,
    status: state.calendar.status,
    visible: document.visibilityState === 'visible',
    force,
  })) return;
  lastAutoRefreshAttempt = now;
  await loadCalendar({ silent: true });
}

async function ensureRangeLoaded() {
  if (demoMode || state.calendar.status !== 'ready') return;
  const range = requiredRange();
  const loaded = state.calendar.loadedRange;
  if (!loaded || range.startMs < loaded.startMs || range.endMs > loaded.endMs) {
    await loadCalendar();
  }
}

/* ---------------- 予定表示 ---------------- */

function connectBoxHtml() {
  if (!clientIdConfigured()) {
    return `<div class="connect-box">
      <p>Googleカレンダーはまだ接続されていません。<br>設定画面でクライアント ID を入力すると接続できます。</p>
      <button class="button button-primary" type="button" data-action="open-settings">設定を開く</button>
    </div>`;
  }
  return `<div class="connect-box">
    <p>Googleカレンダーに接続すると予定が表示されます。</p>
    <button class="button button-primary" type="button" data-action="connect-calendar">Googleカレンダーに接続</button>
  </div>`;
}

function scheduleStateHtml() {
  const { status, error } = state.calendar;
  if (status === 'loading') return '<p class="state-message">予定を読み込み中…</p>';
  if (status === 'error') {
    return `<p class="state-error">予定を取得できませんでした。${escapeHtml(error || '')}</p>
      <div class="state-actions"><button class="button" type="button" data-action="retry-calendar">再試行</button></div>`;
  }
  if (status === 'disconnected') {
    const note = error ? `<p class="state-error">${escapeHtml(error)}</p>` : '';
    return note + connectBoxHtml();
  }
  return null;
}

function eventRowHtml(event, key, number = null) {
  const badge = number !== null
    ? `<span class="number-badge" style="background:${escapeHtml(event.color)};color:${readableTextColor(event.color)}">${number}</span>`
    : `<span class="color-dot" style="background:${escapeHtml(event.color)}"></span>`;
  const location = event.location
    ? `<span class="event-location">${escapeHtml(event.location)}</span>` : '';
  return `<li class="event-row">
    <button class="event-row-button" type="button" data-action="open-event" data-event-id="${escapeHtml(event.id)}">
      ${badge}
      <span class="event-time">${escapeHtml(formatEventTimeOnDate(event, key))}</span>
      <span class="event-title">${escapeHtml(event.title)}</span>
      ${location}
    </button>
  </li>`;
}

function renderToday() {
  const body = $('today-body');
  const stateHtml = scheduleStateHtml();
  if (stateHtml) { body.innerHTML = stateHtml; return; }
  const today = todayKey();
  const events = visibleEvents();
  const todays = sortEvents(eventsOnDate(events, today));
  const allDay = todays.filter((e) => e.allDay);
  const { items, laneCount } = layoutDayBars(events, today);

  const allDayHtml = allDay.length
    ? `<div class="allday-row">${allDay.map((e) => `
        <button class="allday-chip" type="button" style="--chip-color:${escapeHtml(e.color)}"
          data-action="open-event" data-event-id="${escapeHtml(e.id)}">${escapeHtml(e.title)}</button>`).join('')}
      </div>`
    : '';

  const labels = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((hour) => {
    const edge = hour === 0 ? ' first' : hour === 24 ? ' last' : '';
    return `<span class="axis-label${edge}" style="left:${(hour / 24) * 100}%">${hour}時</span>`;
  }).join('');
  const gridlines = [0, 3, 6, 9, 12, 15, 18, 21, 24]
    .map((hour) => `<span class="axis-gridline" style="left:${(hour / 24) * 100}%"></span>`).join('');

  const now = Date.now();
  const nowPct = ((now - jstMidnightMs(today)) / DAY_MS) * 100;
  const bars = items.map((item) => {
    const textColor = readableTextColor(item.event.color);
    const title = item.showTitle
      ? `<span class="bar-title">${escapeHtml(item.event.title)}</span>` : '';
    const tick = item.event.pointInTime
      ? `<span class="point-tick" style="left:${((item.centerPct - item.leftPct) / item.widthPct) * 100}%"></span>` : '';
    return `<button class="event-bar" type="button"
      style="left:${item.leftPct}%;width:${item.widthPct}%;top:${item.lane * 34 + 3}px;background:${escapeHtml(item.event.color)};color:${textColor}"
      data-action="open-event" data-event-id="${escapeHtml(item.event.id)}"
      aria-label="${item.number} ${escapeHtml(item.event.title)} ${escapeHtml(formatEventWhen(item.event))}">
      ${tick}<span class="bar-number">${item.number}</span>${title}
    </button>`;
  }).join('');

  const list = items.length
    ? `<ul class="event-list">${items.map((item) => eventRowHtml(item.event, today, item.number)).join('')}</ul>`
    : '<p class="state-message">今日の時間指定の予定はありません。</p>';

  body.innerHTML = `
    ${allDayHtml}
    <div class="axis-labels">${labels}</div>
    <div class="axis-lanes" style="height:${laneCount * 34 + 6}px">
      ${gridlines}
      ${bars}
      <span class="now-line" data-now-line style="left:${nowPct}%"></span>
    </div>
    ${list}`;
}

function renderWeekMonth() {
  $('tab-week').setAttribute('aria-selected', String(state.tab === 'week'));
  $('tab-month').setAttribute('aria-selected', String(state.tab === 'month'));
  const body = $('week-month-body');
  const stateHtml = scheduleStateHtml();
  if (stateHtml) { body.innerHTML = stateHtml; return; }
  const events = visibleEvents();
  const today = todayKey();

  if (state.tab === 'week') {
    let html = '';
    for (let i = 0; i < 7; i += 1) {
      const key = addDaysToKey(today, i);
      const dayEvents = sortEvents(eventsOnDate(events, key));
      const headClass = key === today ? ' today' : '';
      const suffix = i === 0 ? '（今日）' : i === 1 ? '（明日）' : '';
      html += `<div class="week-day">
        <div class="week-day-head${headClass}">${formatDateShort(key)}${suffix}</div>
        ${dayEvents.length
          ? `<ul class="event-list">${dayEvents.map((e) => eventRowHtml(e, key)).join('')}</ul>`
          : '<p class="week-day-empty">予定なし</p>'}
      </div>`;
    }
    body.innerHTML = html;
    return;
  }

  // 今月
  const { year, month } = parseDateKey(`${state.monthCursor}-01`);
  const firstKey = `${state.monthCursor}-01`;
  const firstWeekday = weekdayOfKey(firstKey);
  const gridStart = addDaysToKey(firstKey, -firstWeekday);
  let cells = WEEKDAY_JA.map((d) => `<span class="month-weekday">${d}</span>`).join('');
  for (let i = 0; i < 42; i += 1) {
    const key = addDaysToKey(gridStart, i);
    const inMonth = key.startsWith(state.monthCursor);
    if (i >= 35 && !inMonth && weekdayOfKey(key) === 0) break;
    const dayEvents = eventsOnDate(events, key);
    const dots = [...new Map(dayEvents.map((e) => [e.color, e])).values()]
      .slice(0, 3)
      .map((e) => `<span style="background:${escapeHtml(e.color)}"></span>`).join('');
    const classes = ['month-cell'];
    if (!inMonth) classes.push('outside');
    if (key === today) classes.push('today');
    if (key === state.selectedDate) classes.push('selected');
    cells += `<button class="${classes.join(' ')}" type="button" data-action="select-date" data-date="${key}"
      aria-label="${formatDateLong(key)}">
      <span>${parseDateKey(key).day}</span>
      <span class="month-dots">${dots}</span>
    </button>`;
  }
  const selectedEvents = sortEvents(eventsOnDate(events, state.selectedDate));
  body.innerHTML = `
    <div class="month-head">
      <button class="button button-small" type="button" data-action="month-prev">前月</button>
      <span class="month-title">${year}年${month}月</span>
      <button class="button button-small" type="button" data-action="month-next">次月</button>
    </div>
    <div class="month-grid">${cells}</div>
    <div class="month-selected-list">
      <div class="month-selected-head-row">
        <div class="month-selected-head">${formatDateShort(state.selectedDate)}の予定</div>
        <button class="button button-small" type="button" data-action="open-add-event" data-date="${state.selectedDate}">＋追加</button>
      </div>
      ${selectedEvents.length
        ? `<ul class="event-list">${selectedEvents.map((e) => eventRowHtml(e, state.selectedDate)).join('')}</ul>`
        : '<p class="week-day-empty">予定なし</p>'}
    </div>`;
}

function renderSchedule() {
  renderToday();
  renderWeekMonth();
}

/* ---------------- カウントダウン ---------------- */

function countdownTarget() {
  const cd = settings.countdown;
  if (!cd.enabled || cd.mode === 'none') return { kind: 'none' };
  const events = visibleEvents();
  if (cd.mode === 'auto') {
    if (state.calendar.status !== 'ready') return { kind: 'unavailable' };
    const next = nextEvent(events, Date.now());
    return next ? { kind: 'event', event: next } : { kind: 'none-found' };
  }
  // mode === 'event'
  const found = events.find((e) => e.id === cd.eventId);
  if (found) return { kind: 'event', event: found };
  if (state.calendar.status === 'ready') return { kind: 'missing' };
  if (cd.snapshot) return { kind: 'event', event: cd.snapshot, unverified: true };
  return { kind: 'missing' };
}

function renderCountdown() {
  const card = $('countdown-card');
  const cd = settings.countdown;
  if (!cd.enabled) { card.hidden = true; card.innerHTML = ''; return; }
  card.hidden = false;
  const target = countdownTarget();
  if (target.kind === 'none') {
    card.innerHTML = '<p class="countdown-empty">カウントダウンの対象イベントが選ばれていません。設定から選んでください。</p>';
    return;
  }
  if (target.kind === 'unavailable') {
    card.innerHTML = '<p class="countdown-empty">Googleカレンダーに接続すると、次の予定までのカウントダウンが表示されます。</p>';
    return;
  }
  if (target.kind === 'none-found') {
    card.innerHTML = '<p class="countdown-empty">今後の予定が見つかりませんでした。</p>';
    return;
  }
  if (target.kind === 'missing') {
    card.innerHTML = `<p class="countdown-empty">選んだイベントが見つかりませんでした（削除・変更されたか、表示対象から外れています）。</p>
      <div class="state-actions" style="justify-content:center">
        <button class="button" type="button" data-action="open-settings">設定で選び直す</button>
        <button class="button" type="button" data-action="clear-countdown">解除</button>
      </div>`;
    return;
  }
  const event = target.event;
  const result = formatCountdown(Date.now(), event, cd.unit);
  const meta = [formatEventWhen(event), event.location].filter(Boolean).join('／');
  const valueStyle = result.text.length > 12 ? ' style="font-size:clamp(24px,7vw,44px)"' : '';
  card.innerHTML = `
    <button class="countdown-open" type="button" data-action="open-event" data-event-id="${escapeHtml(event.id)}">
      <p class="countdown-target">${escapeHtml(event.title)}まで</p>
      <p class="countdown-meta">${escapeHtml(meta)}</p>
      <div class="countdown-value" data-countdown-value${valueStyle}>${escapeHtml(result.text)}</div>
    </button>`;
}

function tickCountdown() {
  if (!settings.countdown.enabled) return;
  const valueEl = document.querySelector('[data-countdown-value]');
  const target = countdownTarget();
  if (!valueEl || target.kind !== 'event') { renderCountdown(); return; }
  valueEl.textContent = formatCountdown(Date.now(), target.event, settings.countdown.unit).text;
}

/* ---------------- 予定詳細 ---------------- */

function findEventById(id) {
  return visibleEvents().find((e) => e.id === id)
    || (settings.countdown.snapshot?.id === id ? settings.countdown.snapshot : null);
}

function openEventDetail(id) {
  const event = findEventById(id);
  if (!event) return;
  $('event-title').textContent = '予定の詳細';
  const rows = [
    ['日時', formatEventWhen(event)],
    event.location ? ['場所', event.location] : null,
    ['カレンダー', event.calendarName],
    event.description ? ['説明', event.description] : null,
  ].filter(Boolean);
  const countdownButton = event.isHoliday
    ? ''
    : `<div class="settings-actions">
         <button class="button button-primary" type="button" data-action="set-countdown-event" data-event-id="${escapeHtml(event.id)}">カウントダウンに設定</button>
       </div>`;
  $('event-body').innerHTML = `
    <p class="detail-title">${escapeHtml(event.title)}</p>
    <dl class="detail-rows">
      ${rows.map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(value)}</dd>`).join('')}
    </dl>
    ${countdownButton}`;
  $('event-overlay').hidden = false;
}

function snapshotOf(event) {
  return {
    id: event.id, eventId: event.eventId, calendarId: event.calendarId,
    calendarName: event.calendarName, calendarColor: event.calendarColor,
    color: event.color, title: event.title, location: event.location,
    description: event.description, isHoliday: event.isHoliday,
    allDay: event.allDay, pointInTime: event.pointInTime,
    startKey: event.startKey, endKey: event.endKey,
    startMs: event.startMs, endMs: event.endMs,
  };
}

function setCountdownEvent(event) {
  settings.countdown.enabled = true;
  settings.countdown.mode = 'event';
  settings.countdown.eventId = event.id;
  settings.countdown.snapshot = snapshotOf(event);
  persist();
  renderCountdown();
}

/* ---------------- 設定画面 ---------------- */

function renderSettings() {
  const body = $('settings-body');
  const cd = settings.countdown;

  // Google接続
  const connectionStatus = demoMode
    ? 'デモ表示中です（サンプル予定）'
    : state.calendar.status === 'ready'
      ? '接続済み'
      : state.calendar.status === 'loading'
        ? '接続中…'
        : clientIdConfigured() ? '未接続' : 'クライアント ID が未設定';
  const googleSection = `
    <section class="settings-section">
      <h3>Googleカレンダー</h3>
      <p class="settings-note">状態：${escapeHtml(connectionStatus)}。予定の表示と追加のために接続します。
      認証が切れたら、もう一度「接続」を押してください。設定手順は README にあります。</p>
      <label class="settings-note" for="client-id-input">OAuth クライアント ID</label>
      <input id="client-id-input" class="text-input" type="text" autocomplete="off" spellcheck="false"
        placeholder="xxxx.apps.googleusercontent.com" value="${escapeHtml(settings.googleClientId)}">
      <div class="settings-actions">
        <button class="button" type="button" data-action="save-client-id">IDを保存</button>
        <button class="button button-primary" type="button" data-action="connect-calendar" ${demoMode ? 'disabled' : ''}>接続</button>
        <button class="button" type="button" data-action="disconnect-calendar" ${demoMode ? 'disabled' : ''}>切断</button>
      </div>
    </section>`;

  // 表示カレンダー
  let calendarSection;
  if (!state.calendar.calendars.length) {
    calendarSection = `
      <section class="settings-section">
        <h3>表示するカレンダー</h3>
        <p class="settings-note">Googleカレンダーに接続すると、ここで表示するカレンダーを選べます。</p>
      </section>`;
  } else {
    const query = state.settingsCalendarQuery.trim().toLowerCase();
    const selectedIds = new Set(selectedCalendars().map((c) => c.id));
    const rows = state.calendar.calendars
      .filter((c) => !query || c.name.toLowerCase().includes(query))
      .map((c) => `
        <li class="check-row">
          <input type="checkbox" id="cal-${escapeHtml(c.id)}" data-calendar-toggle="${escapeHtml(c.id)}"
            ${selectedIds.has(c.id) ? 'checked' : ''}>
          <span class="color-dot" style="background:${escapeHtml(c.color)}"></span>
          <label for="cal-${escapeHtml(c.id)}">${escapeHtml(c.name)}${c.primary ? '（メイン）' : ''}</label>
        </li>`).join('');
    calendarSection = `
      <section class="settings-section">
        <h3>表示するカレンダー</h3>
        <p class="settings-note">${state.calendar.calendars.length}件中 ${selectedIds.size}件を表示中。チェックを外したカレンダーの予定は消えます。</p>
        <input class="search-input" type="search" placeholder="カレンダー名で検索" data-settings-search="calendar"
          value="${escapeHtml(state.settingsCalendarQuery)}">
        <div class="settings-actions" style="margin:0 0 10px">
          <button class="button button-small" type="button" data-action="select-all-calendars">すべて選択</button>
          <button class="button button-small" type="button" data-action="clear-all-calendars">すべて解除</button>
        </div>
        <ul class="check-list">${rows || '<li class="check-row">該当するカレンダーがありません</li>'}</ul>
      </section>`;
  }

  // 天気地域
  const registered = settings.regionIds.map((id) => regionById(id));
  const regionQuery = state.settingsRegionQuery.trim();
  const candidates = REGIONS.filter(
    (r) => !settings.regionIds.includes(r.id) && (!regionQuery || r.name.includes(regionQuery)),
  );
  const regionRows = registered.map((region, index) => `
    <div class="region-row">
      <span class="region-name">${escapeHtml(region.name)}</span>
      <label class="home-label">
        <input type="radio" name="home-region" data-home-region="${region.id}"
          ${settings.homeRegionId === region.id ? 'checked' : ''}>最初に開く
      </label>
      <button class="icon-button" type="button" data-action="region-up" data-region-id="${region.id}"
        ${index === 0 ? 'disabled' : ''} aria-label="上へ">↑</button>
      <button class="icon-button" type="button" data-action="region-down" data-region-id="${region.id}"
        ${index === registered.length - 1 ? 'disabled' : ''} aria-label="下へ">↓</button>
      <button class="icon-button" type="button" data-action="region-remove" data-region-id="${region.id}"
        ${registered.length <= 1 ? 'disabled' : ''} aria-label="削除">✕</button>
    </div>`).join('');
  const candidateRows = candidates.map((region) => `
    <div class="candidate-row">
      <span class="region-name">${escapeHtml(region.name)}<span class="settings-note">（${escapeHtml(region.areaLabel)}）</span></span>
      <button class="button button-small" type="button" data-action="region-add" data-region-id="${region.id}">登録</button>
    </div>`).join('');
  const regionSection = `
    <section class="settings-section">
      <h3>天気の地域</h3>
      <p class="settings-note">天気カードの地域名を押すと、登録した地域を順に切り替えます。</p>
      ${regionRows}
      <input class="search-input" type="search" placeholder="追加する地域を検索" data-settings-search="region"
        value="${escapeHtml(state.settingsRegionQuery)}" style="margin-top:14px">
      ${candidateRows || '<p class="settings-note">追加できる地域がありません。</p>'}
    </section>`;

  // カウントダウン
  const unitLabels = { day: '日まで', hour: '時間まで', minute: '分まで', second: '秒まで' };
  const unitRadios = Object.entries(unitLabels).map(([value, label]) => `
    <label><input type="radio" name="countdown-unit" data-countdown-unit="${value}"
      ${cd.unit === value ? 'checked' : ''}>${label}</label>`).join('');
  const target = countdownTarget();
  const currentTargetLabel = cd.mode === 'auto'
    ? '次の予定を自動で選ぶ'
    : target.kind === 'event'
      ? `${target.event.title}（${formatEventWhen(target.event)}）`
      : '未選択';
  const query = state.countdownQuery.trim().toLowerCase();
  const candidatesEvents = state.calendar.status === 'ready'
    ? futureEvents(visibleEvents(), Date.now())
      .filter((e) => !query
        || e.title.toLowerCase().includes(query)
        || e.calendarName.toLowerCase().includes(query)
        || formatEventWhen(e).toLowerCase().includes(query))
      .slice(0, 50)
    : [];
  const resultRows = candidatesEvents.map((e) => `
    <li><button type="button" data-action="set-countdown-event" data-event-id="${escapeHtml(e.id)}">
      ${escapeHtml(e.title)}
      <span class="result-meta">${escapeHtml(formatEventWhen(e))}／${escapeHtml(e.calendarName)}</span>
    </button></li>`).join('');
  const countdownSection = `
    <section class="settings-section">
      <h3>カウントダウン</h3>
      <label class="switch-row">
        <input type="checkbox" data-countdown-enabled ${cd.enabled ? 'checked' : ''}>
        選んだイベントまでのカウントダウンを大きく表示する
      </label>
      <p class="settings-note" style="margin-top:10px">対象：${escapeHtml(currentTargetLabel)}</p>
      <div class="settings-actions">
        <button class="button button-small" type="button" data-action="countdown-auto">次の予定を自動で選ぶ</button>
        <button class="button button-small" type="button" data-action="clear-countdown">対象を解除</button>
      </div>
      <p class="settings-note" style="margin-top:14px">表示単位（「日まで」は日付を跨いだときに減ります）</p>
      <div class="radio-group">${unitRadios}</div>
      <input class="search-input" type="search" placeholder="今後の予定を検索（タイトル・日時・カレンダー名）"
        data-settings-search="countdown" value="${escapeHtml(state.countdownQuery)}">
      ${state.calendar.status === 'ready'
        ? `<ul class="countdown-search-results">${resultRows || '<li class="check-row">該当する予定がありません</li>'}</ul>`
        : '<p class="settings-note">Googleカレンダーに接続すると、ここで予定を選べます。</p>'}
    </section>`;

  body.innerHTML = googleSection + calendarSection + regionSection + countdownSection;
}

/* ---------------- ヘッダー ---------------- */

function renderHeader() {
  $('today-date').textContent = formatDateLong(todayKey());
  const parts = [];
  if (state.calendar.lastUpdated && state.calendar.status === 'ready' && !demoMode) {
    parts.push(`予定 ${formatTimeHM(state.calendar.lastUpdated)} 更新`);
  }
  if (state.weather.data?.fetchedAt) {
    parts.push(`天気 ${formatTimeHM(state.weather.data.fetchedAt)} 取得`);
  }
  $('last-updated').textContent = parts.join('／');
  $('app-version').textContent = `予定ダッシュボード v${APP_VERSION}`;
}

/* ---------------- 操作 ---------------- */

async function refreshAll() {
  loadWeather();
  if (demoMode) {
    state.calendar.events = demoEvents();
    renderSchedule();
    renderCountdown();
    return;
  }
  if (provider.connected) {
    state.calendar.calendars = [];
    await loadCalendar();
  }
}

function shiftMonth(delta) {
  const { year, month } = parseDateKey(`${state.monthCursor}-01`);
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12) + 1;
  state.monthCursor = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
  renderWeekMonth();
  ensureRangeLoaded();
}

document.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  switch (action) {
    case 'retry-weather':
      loadWeather();
      break;
    case 'connect-calendar':
      $('settings-overlay').hidden = true;
      await loadCalendar({ connectFirst: true });
      break;
    case 'disconnect-calendar':
      provider.disconnect();
      state.calendar = { status: 'disconnected', calendars: [], events: [], error: null, loadedRange: null, lastUpdated: null };
      renderHeader(); renderSchedule(); renderCountdown(); renderSettings();
      break;
    case 'retry-calendar':
      await loadCalendar({ connectFirst: true });
      break;
    case 'open-add-event':
      await openAddEvent(target.dataset.date || todayKey());
      break;
    case 'open-settings':
      renderSettings();
      $('settings-overlay').hidden = false;
      break;
    case 'save-client-id': {
      settings.googleClientId = $('client-id-input').value.trim();
      persist();
      renderSettings();
      renderSchedule();
      break;
    }
    case 'open-event':
      openEventDetail(target.dataset.eventId);
      break;
    case 'set-countdown-event': {
      const found = findEventById(target.dataset.eventId);
      if (found) {
        setCountdownEvent(found);
        $('event-overlay').hidden = true;
        if (!$('settings-overlay').hidden) renderSettings();
      }
      break;
    }
    case 'clear-countdown':
      settings.countdown.mode = 'none';
      settings.countdown.eventId = null;
      settings.countdown.snapshot = null;
      persist();
      renderCountdown();
      if (!$('settings-overlay').hidden) renderSettings();
      break;
    case 'countdown-auto':
      settings.countdown.enabled = true;
      settings.countdown.mode = 'auto';
      settings.countdown.eventId = null;
      settings.countdown.snapshot = null;
      persist();
      renderCountdown();
      renderSettings();
      break;
    case 'select-all-calendars':
      settings.selectedCalendarIds = state.calendar.calendars.map((c) => c.id);
      persist();
      await loadCalendar();
      break;
    case 'clear-all-calendars':
      settings.selectedCalendarIds = [];
      persist();
      state.calendar.events = [];
      renderSchedule(); renderCountdown(); renderSettings();
      break;
    case 'region-add':
      if (!settings.regionIds.includes(target.dataset.regionId)) {
        settings.regionIds.push(target.dataset.regionId);
        persist();
        renderSettings();
      }
      break;
    case 'region-remove': {
      const id = target.dataset.regionId;
      settings.regionIds = settings.regionIds.filter((r) => r !== id);
      if (settings.currentRegionId === id) settings.currentRegionId = settings.regionIds[0];
      if (settings.homeRegionId === id) settings.homeRegionId = settings.regionIds[0];
      persist();
      renderSettings();
      loadWeather();
      break;
    }
    case 'region-up':
    case 'region-down': {
      const ids = settings.regionIds;
      const index = ids.indexOf(target.dataset.regionId);
      const swap = action === 'region-up' ? index - 1 : index + 1;
      if (index >= 0 && swap >= 0 && swap < ids.length) {
        [ids[index], ids[swap]] = [ids[swap], ids[index]];
        persist();
        renderSettings();
      }
      break;
    }
    case 'select-date':
      state.selectedDate = target.dataset.date;
      renderWeekMonth();
      break;
    case 'month-prev':
      shiftMonth(-1);
      break;
    case 'month-next':
      shiftMonth(1);
      break;
    default:
      break;
  }
});

document.addEventListener('change', async (event) => {
  const el = event.target;
  if (el.id === 'add-event-allday') {
    $('add-event-start').disabled = el.checked;
    $('add-event-end').disabled = el.checked;
    return;
  }
  if (el.matches('[data-calendar-toggle]')) {
    const id = el.dataset.calendarToggle;
    const ids = new Set(selectedCalendars().map((c) => c.id));
    if (el.checked) ids.add(id); else ids.delete(id);
    settings.selectedCalendarIds = [...ids];
    persist();
    await loadCalendar();
    return;
  }
  if (el.matches('[data-home-region]')) {
    settings.homeRegionId = el.dataset.homeRegion;
    persist();
    return;
  }
  if (el.matches('[data-countdown-enabled]')) {
    settings.countdown.enabled = el.checked;
    persist();
    renderCountdown();
    return;
  }
  if (el.matches('[data-countdown-unit]')) {
    settings.countdown.unit = el.dataset.countdownUnit;
    persist();
    renderCountdown();
  }
});

document.addEventListener('input', (event) => {
  const el = event.target;
  if (!el.matches('[data-settings-search]')) return;
  const kind = el.dataset.settingsSearch;
  if (kind === 'calendar') state.settingsCalendarQuery = el.value;
  if (kind === 'region') state.settingsRegionQuery = el.value;
  if (kind === 'countdown') state.countdownQuery = el.value;
  const selectionStart = el.selectionStart;
  renderSettings();
  const next = document.querySelector(`[data-settings-search="${kind}"]`);
  if (next) {
    next.focus();
    next.setSelectionRange(selectionStart, selectionStart);
  }
});

$('settings-button').addEventListener('click', () => {
  renderSettings();
  $('settings-overlay').hidden = false;
});
$('settings-close').addEventListener('click', () => { $('settings-overlay').hidden = true; });
$('event-close').addEventListener('click', () => { $('event-overlay').hidden = true; });
$('add-event-button').addEventListener('click', () => openAddEvent(todayKey()));
$('add-event-close').addEventListener('click', () => { $('add-event-overlay').hidden = true; });
document.addEventListener('submit', async (event) => {
  if (event.target.id !== 'add-event-form') return;
  event.preventDefault();
  await submitAddEvent();
});
$('refresh-button').addEventListener('click', refreshAll);
$('tab-week').addEventListener('click', () => { state.tab = 'week'; renderWeekMonth(); });
$('tab-month').addEventListener('click', () => { state.tab = 'month'; renderWeekMonth(); });
$('region-button').addEventListener('click', () => {
  const ids = settings.regionIds;
  const index = ids.indexOf(settings.currentRegionId);
  settings.currentRegionId = ids[(index + 1) % ids.length];
  persist();
  loadWeather();
});
for (const overlayId of ['settings-overlay', 'event-overlay', 'add-event-overlay']) {
  $(overlayId).addEventListener('click', (event) => {
    if (event.target === $(overlayId)) $(overlayId).hidden = true;
  });
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    $('settings-overlay').hidden = true;
    $('event-overlay').hidden = true;
    $('add-event-overlay').hidden = true;
  }
});

/* ---------------- 時刻の追随・自動更新 ---------------- */

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') autoRefreshCalendar(true);
});
window.addEventListener('focus', () => autoRefreshCalendar(true));
setInterval(() => autoRefreshCalendar(false), 60 * 1000);

let lastTodayKey = todayKey();
let lastWeatherWindowStart = weatherWindow().startMs;
setInterval(() => {
  const now = Date.now();
  const key = todayKey(now);
  if (key !== lastTodayKey) {
    lastTodayKey = key;
    state.selectedDate = key;
    state.monthCursor = key.slice(0, 7);
    renderHeader();
    renderSchedule();
    loadWeather();
    return;
  }
  const windowStart = weatherWindow(now).startMs;
  if (windowStart !== lastWeatherWindowStart) {
    lastWeatherWindowStart = windowStart;
    loadWeather();
  }
  const nowLine = document.querySelector('[data-now-line]');
  if (nowLine) {
    nowLine.style.left = `${((now - jstMidnightMs(key)) / DAY_MS) * 100}%`;
  }
  tickCountdown();
}, 1000);

/* ---------------- 初期表示 ---------------- */

if (demoMode) $('demo-banner').hidden = false;
renderHeader();
renderCountdown();
renderSchedule();
loadWeather();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker
    .register('sw.js', { updateViaCache: 'none' })
    .then((registration) => registration.update())
    .catch(() => {});
}
