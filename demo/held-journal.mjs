// One private, short-lived directory per funding wallet. Versions are
// immutable. A hard link publishes a complete snapshot only if no other
// local worker has already committed that version (process-crash fixture).
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function initialize(dir, state) {
  writeFileSync(join(dir, '0'), JSON.stringify(state), { flag: 'wx', mode: 0o600 });
}

function snapshot(dir) {
  let state;
  for (let version = 0; ; version++) {
    const file = join(dir, String(version));
    try {
      state = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      if (version && error.code === 'ENOENT') return { state, file };
      throw error;
    }
  }
}

export const readState = dir => snapshot(dir).state;

export function update(dir, change) {
  for (;;) {
    const { state, file } = snapshot(dir);
    const result = change(state);
    if (!result) return false;
    const temp = join(dir, randomUUID());
    writeFileSync(temp, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
    try {
      linkSync(temp, file);
      return result;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      // Lost the race. Recheck both intent and remaining wallet budget.
    } finally {
      unlinkSync(temp);
    }
  }
}
