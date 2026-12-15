import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

export async function afterRestart(request, exchange) {
  const dir = mkdtempSync(join(tmpdir(), 'paid-host-'));
  const path = join(dir, 'purchase.json');
  function client(mode) {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./restart-client.mjs', import.meta.url)), path, mode],
      { encoding: 'utf8', input: mode === 'save' ? JSON.stringify(request) : '', timeout: 5000 },
    );
    assert.equal(result.status, 0, 'Client checkpoint failed');
    return JSON.parse(result.stdout);
  }
  try {
    const first = client('save');
    await exchange.send(first.request, first.pid);
    const second = client('restore');
    assert.notEqual(first.pid, second.pid);
    return await exchange.recover(second.request, second.pid);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
