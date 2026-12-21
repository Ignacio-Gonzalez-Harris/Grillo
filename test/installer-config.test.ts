import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { minimatch } from 'minimatch';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { SETTINGS_FILE_NAME } from '../src/main/app/settings';

// electron-builder only runs when a version is published, so these tests check what electron-builder.yml and
// build/installer.nsh tell it to do: which files the installers leave out, that nothing is compiled from source, what
// a Windows uninstall deletes and keeps, and which Macs the Mac build runs on.

interface Target {
  target: string;
  arch?: string[];
}

interface BuilderConfig {
  files: string[];
  npmRebuild?: boolean;
  mac: { target: Target[]; x64ArchFiles?: string };
  nsis?: { deleteAppDataOnUninstall?: boolean };
}

const ROOT = join(__dirname, '..');
const builder = parse(readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8')) as BuilderConfig;

/**
 * Whether the installer ships a file, the way electron-builder decides: it adds the production dependencies under
 * node_modules by itself, then the `files` list is read in order and the last matching rule wins.
 */
function shipped(file: string): boolean {
  let kept = file.startsWith('node_modules/');
  for (const rule of builder.files) {
    const excluded = rule.startsWith('!');
    if (minimatch(file, excluded ? rule.slice(1) : rule, { dot: true })) kept = !excluded;
  }
  return kept;
}

/**
 * The lines of the uninstall step, without comments. electron-builder runs the `customUnInstall` macro of
 * build/installer.nsh, a file it includes by its name alone, before it deletes the installed files.
 */
function uninstallStep(): string[] {
  const script = readFileSync(join(ROOT, 'build', 'installer.nsh'), 'utf8');
  const macro = /^!macro customUnInstall$([\s\S]*?)^!macroend$/m.exec(script.replaceAll('\r\n', '\n'));
  if (!macro) throw new Error('build/installer.nsh has no customUnInstall macro');
  return macro[1]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^[#;]/.test(line));
}

describe('installer contents', () => {
  it('ships the app and the speech engine each system loads', () => {
    for (const file of [
      'out/main/index.js',
      'package.json',
      'node_modules/@fugood/whisper.node/lib/index.js',
      'node_modules/@fugood/node-whisper-win32-x64/index.node',
      'node_modules/@fugood/node-whisper-darwin-arm64/index.node',
      'node_modules/@fugood/node-whisper-darwin-x64/index.node',
      'node_modules/node-pty/prebuilds/win32-x64/pty.node',
    ]) {
      expect(shipped(file), file).toBe(true);
    }
  });

  it('leaves out the speech-engine variants the app never loads (graphics-card and browser builds)', () => {
    for (const file of [
      'node_modules/@fugood/node-whisper-win32-x64-cuda/index.node',
      'node_modules/@fugood/node-whisper-win32-x64-vulkan/index.node',
      'node_modules/@fugood/node-whisper-wasm/dist/whisper.wasm',
    ]) {
      expect(shipped(file), file).toBe(false);
    }
  });

  it('never compiles native modules from source while packaging: their prebuilt binaries load in Electron', () => {
    expect(builder.npmRebuild).toBe(false);
  });
});

describe('Windows uninstall', () => {
  const APP_DATA = '$APPDATA\\${PRODUCT_FILENAME}';
  const UPDATE_FOLDER = '$LOCALAPPDATA\\${UPDATE_FOLDER_NAME}';
  const step = uninstallStep();
  const deletions = step.filter((line) => /^(Delete|RMDir|Rename)\b/i.test(line));

  it('deletes what is inside the app data folder, then that folder if it is empty, then the update folder', () => {
    expect(deletions).toEqual([
      `RMDir /r "${APP_DATA}\\$R1"`,
      `Delete "${APP_DATA}\\$R1"`,
      `RMDir "${APP_DATA}"`,
      `RMDir /r "${UPDATE_FOLDER}"`,
    ]);
    expect(step).toContain(`FindFirst $R0 $R1 "${APP_DATA}\\*.*"`);
    // electron-builder's own name for the update folder, so a build under another name only reaches its own.
    expect(step).toContain('!searchparse "${APP_INSTALLER_STORE_FILE}" "" UPDATE_FOLDER_NAME "\\"');
  });

  it('does nothing during an update: the whole step sits inside one "not an update" condition', () => {
    expect(step[0]).toBe('${ifNot} ${isUpdated}');
    let depth = 0;
    const closedAt = step.findIndex((line) => {
      if (/^\$\{(if|ifNot|unless)\}/i.test(line)) depth += 1;
      if (/^\$\{(endIf|endUnless)\}/i.test(line)) depth -= 1;
      return depth === 0 || /^\$\{(else|elseIf|elseIfNot)\}/i.test(line);
    });
    expect(closedAt).toBe(step.length - 1);
  });

  it('keeps the settings file and the copy of a damaged one, by the names the app gives them', () => {
    const firstDeletion = step.indexOf(deletions[0]);
    const conditions = step.slice(step.lastIndexOf('${if} $R1 != "."', firstDeletion), firstDeletion);
    expect(conditions).toEqual([
      '${if} $R1 != "."',
      '${andIf} $R1 != ".."',
      `\${andIf} $R1 != "${SETTINGS_FILE_NAME}"`,
      `\${andIf} $R1 != "${SETTINGS_FILE_NAME}.corrupt"`,
    ]);
  });

  it('names no folder but the app data and update folders, so the project copies are never reached', () => {
    const folders = step.join('\n').match(/\$[a-z][a-z_]{2,}[^"\s]*/gi) ?? [];
    expect(folders.length).toBeGreaterThan(0);
    for (const folder of folders) {
      expect(folder.startsWith(APP_DATA) || folder === UPDATE_FOLDER, folder).toBe(true);
    }
  });

  it("leaves electron-builder's own app data deletion off: it would take the settings file too", () => {
    expect(builder.nsis?.deleteAppDataOnUninstall ?? false).toBe(false);
  });
});

describe('Mac build', () => {
  it('builds one universal app, so the disk image and the update zip run on Apple silicon and Intel Macs', () => {
    expect(builder.mac.target).toEqual([
      { target: 'dmg', arch: ['universal'] },
      { target: 'zip', arch: ['universal'] },
    ]);
  });

  it('lets the single-chip native binaries through the universal merge', () => {
    const app = 'Contents/Resources/app.asar.unpacked/node_modules';
    for (const file of [
      `${app}/node-pty/prebuilds/darwin-arm64/pty.node`,
      `${app}/node-pty/prebuilds/darwin-x64/spawn-helper`,
      `${app}/@fugood/node-whisper-darwin-arm64/index.node`,
      `${app}/@fugood/node-whisper-darwin-x64/index.node`,
    ]) {
      // The same options @electron/universal uses when it checks a file that is identical in both builds.
      expect(minimatch(file, builder.mac.x64ArchFiles ?? '', { matchBase: true }), file).toBe(true);
    }
  });
});

describe('Node version', () => {
  it('pins the same Node 24 release in .nvmrc and in package.json engines', () => {
    const nvmrc = readFileSync(join(ROOT, '.nvmrc'), 'utf8').trim();
    const engines = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { engines: { node: string } })
      .engines.node;

    expect(nvmrc).toMatch(/^24\.\d+\.\d+$/);
    expect(engines).toBe(nvmrc);
  });
});
