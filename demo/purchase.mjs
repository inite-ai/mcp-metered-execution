import { traceVersion, validateTrace } from './timeline.mjs';
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';

// Isolating Billing also lets a failed run leave the previous trace intact.
export function purchase(signal, subject = undefined) {
  return runWorker({ mode: 'demo', subject }, signal);
}

export function runWorker(job, signal) {
  const { mode, subject } = typeof job === 'object' ? job : { mode: String(job) };
  const result = executeWorker({ mode, subject }, signal);
  return mode === 'demo' || mode === 'fork' ? result.then(validateTrace) : result;
}
function executeWorker({ mode, subject }, signal) {
  return new Promise((resolve, reject) => {
    // An older console sends no contract. The worker must reject it before
    // running Billing, since that console cannot validate the reply itself.
    const args = [mode, subject ?? '', traceVersion];
    const child = fork(new URL('./runner.mjs', import.meta.url), args, {
      execArgv: [],
      timeout: 180000,
      signal,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    // Keep install output off the terminal while the editor owns the screen.
    let diagnostic = '';
    child.stderr.setEncoding('utf8').on('data', chunk => {
      diagnostic = (diagnostic + chunk).slice(-2048);
    });
    let result;
    child.once('error', reject);
    child.once('message', message => {
      result = message;
    });
    child.once('close', code => {
      if (code === 0 && result?.value) resolve(result.value);
      else
        reject(Error(result?.error || diagnostic.trim() || 'Billing stopped before completing the trace.'));
    });
  });
}

export function saveBundle(file, bundle) {
  writeFileSync(file, JSON.stringify(bundle, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
