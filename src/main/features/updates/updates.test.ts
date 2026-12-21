import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGrilloApi } from '../../../preload/bridge';
import type { EventChannel, EventPayload } from '../../../shared/ipc';
import { AUTO_UPDATE_SETTING, UPDATES_CHOICE_SETTING, createUpdatesClient } from '../../../shared/updates';
import type { Settings } from '../../app/settings';
import { createMainIpc } from '../../ipc/bridge';
import { createFakeIpc } from '../../ipc/fake-ipc';
import { createFakeUpdater } from './fake-updater';
import { CHECK_INTERVAL_MS, createUpdatesFeature, type UpdatesFeatureOptions } from './updates';

const UPDATE_EVENTS = [
  'updates:update-available',
  'updates:download-progress',
  'updates:ready-to-install',
  'updates:offer-withdrawn',
] as const;

/** The time every test starts at, and the times of the checks they wait for. */
const START = '2026-12-18T09:00:00.000Z';
const ONE_MINUTE_LATER = '2026-12-18T09:01:00.000Z';
const TWO_MINUTES_LATER = '2026-12-18T09:02:00.000Z';
const ONE_HOUR_LATER = '2026-12-18T10:00:00.000Z';
const ONE_MINUTE_MS = 60_000;

function memorySettings(initial: Record<string, unknown> = {}): Settings & { values: Record<string, unknown> } {
  const values = { ...initial };
  return {
    values,
    get: (key, defaultValue) => (Object.hasOwn(values, key) ? (values[key] as typeof defaultValue) : defaultValue),
    set: (key, value) => {
      values[key] = value;
    },
  };
}

function setUp(options: Partial<UpdatesFeatureOptions> = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const grillo = createGrilloApi(fake.renderer);
  const { updater, state, createCancellation, finishDownload, finishCheck } = createFakeUpdater();
  const updaterFactory = vi.fn(() => updater);
  const log = { info: vi.fn(), warn: vi.fn() };
  const events: { channel: EventChannel; payload: EventPayload<EventChannel> }[] = [];
  for (const channel of UPDATE_EVENTS) {
    grillo.on(channel, (payload) => events.push({ channel, payload }));
  }
  const feature = createUpdatesFeature({
    ipc,
    settings: memorySettings(),
    updater: updaterFactory,
    createCancellation,
    currentVersion: '1.0.0',
    isPackaged: true,
    platform: 'win32',
    macBuildSigned: false,
    log,
    ...options,
  });
  return {
    feature,
    client: createUpdatesClient(grillo),
    grillo,
    updater,
    updaterFactory,
    state,
    log,
    events,
    finishDownload,
    finishCheck,
  };
}

/** Lets the feature's pending promises (a check, a download) settle. */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('app update check', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(START));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('checks at start and every hour, and reports a found update as updateAvailable', async () => {
    const { feature, client, state, updater, events } = setUp();
    feature.start();
    await settle();
    expect(state.checks).toBe(1);
    expect(await client.getUpdateState()).toMatchObject({ phase: 'none', version: null, currentVersion: '1.0.0' });

    state.published = '1.1.0';
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

    expect(state.checks).toBe(2);
    expect(events).toEqual([{ channel: 'updates:update-available', payload: { version: '1.1.0' } }]);
    expect(await client.getUpdateState()).toEqual({
      currentVersion: '1.0.0',
      phase: 'available',
      version: '1.1.0',
      percent: null,
      autoUpdate: false,
      manualInstall: false,
      choice: 'ask',
      lastCheckedAt: ONE_HOUR_LATER,
      lastCheckFailed: false,
    });
    expect(updater.autoDownload).toBe(false);
    expect(state.downloads).toBe(0);
    feature.stop();
  });

  it('install() downloads with progress, reports readyToInstall, then quits and installs silently', async () => {
    const { feature, client, state, events } = setUp();
    state.published = '1.1.0';
    feature.start();
    await settle();

    await client.install();

    expect(events.map((event) => event.channel)).toEqual([
      'updates:update-available',
      'updates:download-progress',
      'updates:download-progress',
      'updates:ready-to-install',
    ]);
    expect(events[2].payload).toEqual({ version: '1.1.0', percent: 100 });
    expect(state.installs).toEqual([[true, true]]);
    expect((await client.getUpdateState()).phase).toBe('ready');
    feature.stop();
  });

  it('later() hides the offered version until restart, but a newer version is offered again', async () => {
    const { feature, client, state, events } = setUp();
    state.published = '1.1.0';
    feature.start();
    await settle();

    await client.later();
    expect(await client.getUpdateState()).toMatchObject({ phase: 'none', version: null, putOffVersion: '1.1.0' });
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(events).toHaveLength(1);

    state.published = '1.2.0';
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(events.at(-1)).toEqual({ channel: 'updates:update-available', payload: { version: '1.2.0' } });
    expect(await client.getUpdateState()).not.toHaveProperty('putOffVersion');
    expect(state.downloads).toBe(0);
    feature.stop();
  });

  it('with autoUpdate on, downloads silently and leaves the install to the next quit', async () => {
    const settings = memorySettings({ [AUTO_UPDATE_SETTING]: true });
    const { feature, client, state, updater } = setUp({ settings });
    state.published = '1.1.0';
    feature.start();
    await settle();

    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(state.installs).toEqual([]);
    expect(await client.getUpdateState()).toMatchObject({ phase: 'ready', version: '1.1.0', autoUpdate: true });
    feature.stop();
  });

  it('setAutoUpdate(), the old switch, chooses Auto with true and Ask with false, and applies it straight away', async () => {
    const settings = memorySettings();
    const { feature, client, state, updater, grillo } = setUp({ settings });
    state.published = '1.1.0';
    feature.start();
    await settle();
    expect(updater.autoInstallOnAppQuit).toBe(false);

    expect(await client.setAutoUpdate(true)).toMatchObject({ autoUpdate: true, choice: 'auto' });
    await settle();
    expect(settings.values).toEqual({ [UPDATES_CHOICE_SETTING]: 'auto' });
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect((await client.getUpdateState()).phase).toBe('ready');
    expect(state.installs).toEqual([]);

    expect(await client.setAutoUpdate(false)).toMatchObject({ autoUpdate: false, choice: 'ask' });
    expect(settings.values).toEqual({ [UPDATES_CHOICE_SETTING]: 'ask' });
    expect(updater.autoInstallOnAppQuit).toBe(false);
    await expect(grillo.invoke('updates:set-auto-update', 'yes' as unknown as boolean)).rejects.toThrow(/boolean/);
    feature.stop();
  });

  it.each([
    { platform: 'darwin', macBuildSigned: false, manualInstall: true },
    { platform: 'darwin', macBuildSigned: true, manualInstall: false },
    { platform: 'win32', macBuildSigned: false, manualInstall: false },
  ] as const)(
    'on $platform with signed=$macBuildSigned, manualInstall is $manualInstall',
    async ({ platform, macBuildSigned, manualInstall }) => {
      const settings = memorySettings({ [AUTO_UPDATE_SETTING]: true });
      const { feature, client, state, updater } = setUp({ settings, platform, macBuildSigned });
      state.published = '1.1.0';
      feature.start();
      await settle();
      await client.install();

      expect((await client.getUpdateState()).manualInstall).toBe(manualInstall);
      expect(updater.autoInstallOnAppQuit).toBe(!manualInstall);
      expect(state.downloads > 0).toBe(!manualInstall);
      feature.stop();
    },
  );

  it('a dev run never checks: it logs and reports nothing to offer', async () => {
    const updaterFactory = vi.fn();
    const { feature, client, log } = setUp({ isPackaged: false, updater: updaterFactory });
    feature.start();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

    expect(updaterFactory).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(expect.stringMatching(/development run/));
    expect(await client.getUpdateState()).toMatchObject({ phase: 'none', manualInstall: false });
    await expect(client.install()).resolves.toBeUndefined();
    feature.stop();
  });

  it('a failed check or download only logs a warning, and a failed download offers the update again', async () => {
    const { feature, client, state, log, events } = setUp();
    state.checkFailure = new Error('HttpError: 404 latest.yml not found');
    feature.start();
    await settle();
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/404 latest\.yml/));

    state.checkFailure = null;
    state.published = '1.1.0';
    state.downloadFailure = new Error('net::ERR_CONNECTION_RESET');
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    await expect(client.install()).resolves.toBeUndefined();

    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/ERR_CONNECTION_RESET/));
    expect(await client.getUpdateState()).toMatchObject({ phase: 'available', percent: null });
    expect(events.filter((event) => event.channel === 'updates:update-available')).toHaveLength(2);
    expect(state.installs).toEqual([]);
    feature.stop();
  });

  it('a failed silent download with autoUpdate on is logged once, never left as an unhandled rejection', async () => {
    vi.useRealTimers();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const settings = memorySettings({ [AUTO_UPDATE_SETTING]: true });
      const { feature, client, state, log } = setUp({ settings });
      state.published = '1.1.0';
      state.downloadFailure = new Error('net::ERR_CONNECTION_RESET');
      feature.start();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(unhandled).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/ERR_CONNECTION_RESET/));
      expect(await client.getUpdateState()).toMatchObject({ phase: 'available', version: '1.1.0' });
      feature.stop();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('with Off, never checks at start or on the timer, offers nothing, refuses a check and installs nothing', async () => {
    const settings = memorySettings({ [UPDATES_CHOICE_SETTING]: 'off' });
    const { feature, client, state, updaterFactory, events } = setUp({ settings });
    state.published = '1.1.0';
    feature.start();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

    expect(await client.checkNow()).toMatchObject({
      refused: 'off',
      status: { phase: 'none', version: null, choice: 'off', lastCheckedAt: null },
    });
    await client.download();
    await client.install();
    await client.restartToInstall();
    expect(state.checks).toBe(0);
    // The updater is never built, so nothing is there to install anything when Grillo quits.
    expect(updaterFactory).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(state.installs).toEqual([]);
    feature.stop();
  });

  it('with Ask, as on a new laptop, offers the version and waits: download() ends in ready and never quits, restartToInstall() quits and installs', async () => {
    const { feature, client, state, updater, events } = setUp();
    state.published = '1.1.0';
    feature.start();
    await settle();
    expect(await client.getUpdateState()).toMatchObject({ phase: 'available', version: '1.1.0', choice: 'ask' });
    expect(state.downloads).toBe(0);
    await client.restartToInstall();
    expect(state.installs).toEqual([]);

    await client.download();

    expect(await client.getUpdateState()).toMatchObject({ phase: 'ready', version: '1.1.0' });
    expect(events.at(-1)).toEqual({ channel: 'updates:ready-to-install', payload: { version: '1.1.0' } });
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(state.installs).toEqual([]);

    await client.restartToInstall();
    expect(state.installs).toEqual([[true, true]]);
    feature.stop();
  });

  it.each([
    { laptop: 'a laptop that installs by itself', platform: 'win32', installsByItself: true },
    { laptop: 'a Mac that is not signed, where it behaves as Ask', platform: 'darwin', installsByItself: false },
  ] as const)('with Auto on $laptop', async ({ platform, installsByItself }) => {
    const settings = memorySettings({ [UPDATES_CHOICE_SETTING]: 'auto' });
    const { feature, client, state, updater, events } = setUp({ settings, platform });
    state.published = '1.1.0';
    feature.start();
    await settle();

    expect(events[0]).toEqual({ channel: 'updates:update-available', payload: { version: '1.1.0' } });
    expect(await client.getUpdateState()).toMatchObject({
      phase: installsByItself ? 'ready' : 'available',
      version: '1.1.0',
      choice: 'auto',
      manualInstall: !installsByItself,
    });
    expect(updater.autoInstallOnAppQuit).toBe(installsByItself);
    await client.download();
    expect(state.downloads).toBe(installsByItself ? 1 : 0);
    expect(state.installs).toEqual([]);
    feature.stop();
  });

  it.each([
    { stored: { [AUTO_UPDATE_SETTING]: true }, choice: 'auto' },
    { stored: { [AUTO_UPDATE_SETTING]: false }, choice: 'ask' },
    { stored: {}, choice: 'ask' },
    { stored: { [AUTO_UPDATE_SETTING]: 'on' }, choice: 'ask' },
    { stored: { [AUTO_UPDATE_SETTING]: null }, choice: 'ask' },
    { stored: { [UPDATES_CHOICE_SETTING]: 'off', [AUTO_UPDATE_SETTING]: true }, choice: 'off' },
    { stored: { [UPDATES_CHOICE_SETTING]: 'ask', [AUTO_UPDATE_SETTING]: true }, choice: 'ask' },
    { stored: { [UPDATES_CHOICE_SETTING]: 'sometimes', [AUTO_UPDATE_SETTING]: true }, choice: 'auto' },
    { stored: { [UPDATES_CHOICE_SETTING]: ['off'] }, choice: 'ask' },
    { stored: { [UPDATES_CHOICE_SETTING]: null }, choice: 'ask' },
  ])('stored settings $stored read as $choice, and reading never rewrites them', async ({ stored, choice }) => {
    const settings = memorySettings(stored);
    const { feature, client } = setUp({ settings });
    feature.start();
    await settle();

    expect(await client.getUpdateState()).toMatchObject({ choice, autoUpdate: choice === 'auto' });
    expect(settings.values).toEqual(stored);
    feature.stop();
  });

  it('setChoice() saves the choice under its own key, leaves the old switch as stored and refuses an unknown value', async () => {
    const settings = memorySettings({ [AUTO_UPDATE_SETTING]: true });
    const { feature, client, grillo } = setUp({ settings });
    feature.start();
    await settle();

    expect(await client.setChoice('ask')).toMatchObject({ choice: 'ask', autoUpdate: false });
    expect(settings.values).toEqual({ [AUTO_UPDATE_SETTING]: true, [UPDATES_CHOICE_SETTING]: 'ask' });

    for (const unknown of ['sometimes', '', 'OFF', null, undefined, true, ['off'], { choice: 'off' }]) {
      await expect(grillo.invoke('updates:set-choice', unknown as never)).rejects.toThrow(/off, auto or ask/);
    }
    expect(settings.values[UPDATES_CHOICE_SETTING]).toBe('ask');
    feature.stop();
  });

  it('changing the choice to Off stops the checks and withdraws the offer at once, and from Off starts them again', async () => {
    const settings = memorySettings();
    const { feature, client, state, events } = setUp({ settings });
    state.published = '1.1.0';
    feature.start();
    await settle();

    expect(await client.setChoice('off')).toMatchObject({ phase: 'none', version: null, choice: 'off' });
    expect(events.at(-1)).toEqual({ channel: 'updates:offer-withdrawn', payload: { version: '1.1.0' } });
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(state.checks).toBe(1);

    await client.setChoice('ask');
    await settle();
    expect(state.checks).toBe(2);
    expect(events.at(-1)).toEqual({ channel: 'updates:update-available', payload: { version: '1.1.0' } });
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(state.checks).toBe(3);

    // Off written into the settings file by anything else stops the hourly check just the same.
    settings.values[UPDATES_CHOICE_SETTING] = 'off';
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(state.checks).toBe(3);
    feature.stop();
  });

  it('changing the choice to Off stops a running download, and a download that still finishes stays hidden', async () => {
    const { feature, client, state, updater, log, events } = setUp();
    state.published = '1.1.0';
    state.holdDownloads = true;
    feature.start();
    await settle();
    const downloading = client.download();
    await settle();
    expect((await client.getUpdateState()).phase).toBe('downloading');

    expect(await client.setChoice('off')).toMatchObject({ phase: 'none', version: null });
    await downloading;

    expect(state.cancelled).toBe(1);
    updater.emit('update-downloaded', { version: '1.1.0' });
    expect(events.map((event) => event.channel)).not.toContain('updates:ready-to-install');
    expect(await client.getUpdateState()).toMatchObject({ phase: 'none', version: null });
    expect(log.warn).not.toHaveBeenCalled();
    feature.stop();
  });

  it('an update already downloaded is hidden and not installed while the choice is Off, and is ready again after Off', async () => {
    const settings = memorySettings({ [UPDATES_CHOICE_SETTING]: 'auto' });
    const { feature, client, state, updater, events } = setUp({ settings });
    state.published = '1.1.0';
    feature.start();
    await settle();
    expect(updater.autoInstallOnAppQuit).toBe(true);

    expect(await client.setChoice('off')).toMatchObject({ phase: 'none', version: null });
    expect(updater.autoInstallOnAppQuit).toBe(false);
    await client.restartToInstall();
    await client.install();
    expect(state.installs).toEqual([]);

    expect(await client.setChoice('auto')).toMatchObject({ phase: 'ready', version: '1.1.0' });
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(events.at(-1)).toEqual({ channel: 'updates:ready-to-install', payload: { version: '1.1.0' } });
    expect(state.downloads).toBe(1);
    feature.stop();
  });

  it.each(['download', 'install'] as const)(
    'cancelDownload() during %s() puts the offer back to available, and nothing restarts afterwards',
    async (starter) => {
      const { feature, client, state, updater, log, events, finishDownload } = setUp();
      state.published = '1.1.0';
      state.holdDownloads = true;
      feature.start();
      await settle();
      const downloading = client[starter]();
      await settle();
      expect(await client.getUpdateState()).toMatchObject({ phase: 'downloading', percent: 40 });

      await client.cancelDownload();
      await downloading;

      expect(state.cancelled).toBe(1);
      expect(await client.getUpdateState()).toMatchObject({ phase: 'available', version: '1.1.0', percent: null });
      expect(events.at(-1)).toEqual({ channel: 'updates:update-available', payload: { version: '1.1.0' } });
      expect(log.warn).not.toHaveBeenCalled();
      // Progress that arrives after the stop never brings the download back.
      updater.emit('download-progress', { percent: 80 });
      expect((await client.getUpdateState()).phase).toBe('available');

      const again = client.download();
      await settle();
      finishDownload();
      await again;
      expect((await client.getUpdateState()).phase).toBe('ready');
      expect(state.installs).toEqual([]);
      await client.cancelDownload();
      expect((await client.getUpdateState()).phase).toBe('ready');
      feature.stop();
    },
  );

  it('a silent download with Auto can be stopped too, and the next hourly check starts it again', async () => {
    const settings = memorySettings({ [UPDATES_CHOICE_SETTING]: 'auto' });
    const { feature, client, state, log, finishDownload } = setUp({ settings });
    state.published = '1.1.0';
    state.holdDownloads = true;
    feature.start();
    await settle();
    expect((await client.getUpdateState()).phase).toBe('downloading');

    await client.cancelDownload();
    await settle();
    expect(state.cancelled).toBe(1);
    expect(await client.getUpdateState()).toMatchObject({ phase: 'available', version: '1.1.0' });
    expect(log.warn).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(state.downloads).toBe(2);
    finishDownload();
    await settle();
    expect((await client.getUpdateState()).phase).toBe('ready');
    feature.stop();
  });

  it('a download Grillo started can still be stopped after a check that was waiting answers with it', async () => {
    const { feature, client, state, log, finishDownload, finishCheck } = setUp();
    state.published = '1.1.0';
    feature.start();
    await settle();
    state.holdChecks = true;
    state.holdDownloads = true;
    const checking = client.checkNow();
    await settle();

    // The member picks Auto while the check waits: Grillo starts the download with its own stop handle. The check
    // then answers with that same download and a new token, which stops nothing.
    await client.setChoice('auto');
    await settle();
    finishCheck();
    expect(await checking).toMatchObject({ refused: null, status: { phase: 'downloading' } });
    expect(state.downloads).toBe(1);

    await client.cancelDownload();
    await settle();
    expect(state.cancelled).toBe(1);
    finishDownload();
    await settle();
    expect(await client.getUpdateState()).toMatchObject({ phase: 'available', version: '1.1.0' });
    expect(log.warn).not.toHaveBeenCalled();
    feature.stop();
  });

  it('checkNow() runs one check and records when it ran and whether it failed', async () => {
    const { feature, client, state } = setUp();
    feature.start();
    await settle();
    expect(await client.getUpdateState()).toMatchObject({ lastCheckedAt: START, lastCheckFailed: false });

    await vi.advanceTimersByTimeAsync(ONE_MINUTE_MS);
    state.checkFailure = new Error('net::ERR_INTERNET_DISCONNECTED');
    expect(await client.checkNow()).toMatchObject({
      refused: null,
      status: { phase: 'none', lastCheckedAt: ONE_MINUTE_LATER, lastCheckFailed: true },
    });
    expect(state.checks).toBe(2);

    await vi.advanceTimersByTimeAsync(ONE_MINUTE_MS);
    state.checkFailure = null;
    state.published = '1.1.0';
    expect(await client.checkNow()).toMatchObject({
      refused: null,
      status: { phase: 'available', version: '1.1.0', lastCheckedAt: TWO_MINUTES_LATER, lastCheckFailed: false },
    });
    expect(state.checks).toBe(3);
    feature.stop();
  });

  it('checkNow() is refused while a download runs, and in a development run', async () => {
    const { feature, client, state, finishDownload } = setUp();
    state.published = '1.1.0';
    state.holdDownloads = true;
    feature.start();
    await settle();
    const downloading = client.download();
    await settle();

    expect(await client.checkNow()).toMatchObject({ refused: 'downloading', status: { phase: 'downloading' } });
    expect(state.checks).toBe(1);
    finishDownload();
    await downloading;
    feature.stop();

    const devRun = setUp({ isPackaged: false });
    devRun.feature.start();
    expect(await devRun.client.checkNow()).toMatchObject({ refused: 'dev-run', status: { lastCheckedAt: null } });
    expect(devRun.state.checks).toBe(0);
    devRun.feature.stop();
  });

  it('ignores malformed updater answers instead of throwing', async () => {
    const { feature, client, updater, log, events } = setUp();
    feature.start();
    await settle();

    for (const info of [null, undefined, {}, { version: null }, { version: '' }, { version: 42 }, { version: ['1.1.0'] }]) {
      updater.emit('update-available', info);
      updater.emit('update-downloaded', info);
    }
    updater.emit('error', null);
    expect(events).toEqual([]);
    expect((await client.getUpdateState()).phase).toBe('none');

    updater.emit('update-available', { version: '1.1.0' });
    for (const progress of [null, {}, { percent: Number.NaN }, { percent: '50' }]) {
      updater.emit('download-progress', progress);
    }
    updater.emit('download-progress', { percent: 140 });
    updater.emit('download-progress', { percent: -3 });

    expect(events.slice(1)).toEqual([
      { channel: 'updates:download-progress', payload: { version: '1.1.0', percent: 100 } },
      { channel: 'updates:download-progress', payload: { version: '1.1.0', percent: 0 } },
    ]);
    expect(log.warn).toHaveBeenCalled();
    feature.stop();
  });
});
