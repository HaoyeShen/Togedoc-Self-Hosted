import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

// A hosted Mac can briefly hold a volume busy after creating or signing the app.
// Use a different image on each attempt, and only deliver a verified image.
export async function diskImage(staging, contents, execute = execFileSync, pause = wait) {
  const delays = [0, 3000, 8000, 16000];
  for (const [index, delay] of delays.entries()) {
    if (delay) await pause(delay);
    const image = join(staging, 'installer-' + index + '.dmg');
    const fs = index < 2 ? 'HFS+' : 'APFS';
    const options = { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'] };
    try {
      execute('/usr/bin/hdiutil', ['create', '-nospotlight', '-volname', 'Togedoc Harness Community',
        '-fs', fs, '-srcfolder', contents, '-format', 'UDZO', image], options);
      execute('/usr/bin/hdiutil', ['verify', image], options);
      return image;
    } catch (error) {
      const info = [error.message, error.stdout, error.stderr].join('\n');
      if (!/resource busy|temporarily unavailable|device busy/i.test(info) || index === delays.length - 1) {
        throw error;
      }
      console.warn('Disk image busy. Retrying with a new temporary file (' + (index + 2) + '/' + delays.length + ').');
    }
  }
}
