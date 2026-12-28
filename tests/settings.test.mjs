import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { sanitizeSettings } from '../js/settings.js';

const root = new URL('../', import.meta.url);

test('設定の初期値と不正値の補正', () => {
  const defaults = sanitizeSettings(null);
  assert.deepEqual(defaults.regionIds, ['yokohama']);
  assert.equal(defaults.currentRegionId, 'yokohama');
  assert.equal(defaults.homeRegionId, 'yokohama');
  assert.equal(defaults.selectedCalendarIds, null);
  assert.equal(defaults.countdown.enabled, false);
  assert.equal(defaults.countdown.unit, 'second');

  const fixed = sanitizeSettings({
    regionIds: ['osaka', 'unknown-region'],
    currentRegionId: 'unknown-region',
    countdown: { enabled: true, mode: 'bogus', unit: 'bogus' },
  });
  assert.deepEqual(fixed.regionIds, ['osaka']);
  assert.equal(fixed.currentRegionId, 'osaka');
  assert.equal(fixed.countdown.mode, 'none');
  assert.equal(fixed.countdown.unit, 'second');

  const migrated = sanitizeSettings({
    regionIds: ['hiratsuka', 'yokohama', 'tsukuba'],
    currentRegionId: 'hiratsuka',
    homeRegionId: 'tsukuba',
  });
  assert.deepEqual(migrated.regionIds, ['yokohama']);
  assert.equal(migrated.currentRegionId, 'yokohama');
  assert.equal(migrated.homeRegionId, 'yokohama');
  assert.equal(migrated.settingsVersion, 2);

  const readded = sanitizeSettings({
    settingsVersion: 2,
    regionIds: ['yokohama', 'hiratsuka'],
    currentRegionId: 'hiratsuka',
    homeRegionId: 'hiratsuka',
  });
  assert.deepEqual(readded.regionIds, ['yokohama', 'hiratsuka']);
  assert.equal(readded.currentRegionId, 'hiratsuka');
});

test('バージョン定数が config.js と sw.js で一致する', () => {
  const config = readFileSync(new URL('config.js', root), 'utf8');
  const sw = readFileSync(new URL('sw.js', root), 'utf8');
  const configVersion = /APP_VERSION = '([^']+)'/.exec(config)[1];
  const swVersion = /const VERSION = '([^']+)'/.exec(sw)[1];
  assert.equal(configVersion, swVersion);
});

test('Service Worker の precache に全モジュールが入っている', () => {
  const sw = readFileSync(new URL('sw.js', root), 'utf8');
  const modules = readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js'));
  for (const file of modules) {
    assert.ok(sw.includes(`js/${file}`), `sw.js の precache に js/${file} がありません`);
  }
  for (const file of ['index.html', 'styles.css', 'config.js', 'manifest.webmanifest', 'icon.svg']) {
    assert.ok(sw.includes(file), `sw.js の precache に ${file} がありません`);
  }
});
