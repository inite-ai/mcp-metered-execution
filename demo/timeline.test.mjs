import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { session } from './session.mjs';
import { stepRenderer } from './screens.mjs';
import { incompatible, timeline, traceVersion, validateTrace } from './timeline.mjs';

test('a console started before version negotiation receives a restart notice instead of unknown steps', async () => {
  const child = fork(new URL('./runner.mjs', import.meta.url), ['demo'], { execArgv: [], timeout: 5000 });
  const closed = once(child, 'close');
  const replies = [];
  child.on('message', reply => replies.push(reply));
  await closed;
  assert.deepEqual(replies, [{ error: incompatible }]);
});

test('reject a stale, partial or reordered worker response', () => {
  const steps = timeline.map(name => ({ name }));
  const trace = { version: traceVersion, steps };
  assert.equal(validateTrace(trace), trace);
  for (const invalid of [
    { steps },
    { ...trace, version: 'old' },
    { ...trace, steps: steps.slice(1) },
    { ...trace, steps: steps.toReversed() },
  ]) {
    assert.throws(() => validateTrace(invalid), { message: incompatible });
  }
});

test('a new step cannot crash redraw or replace the previous selection', async () => {
  const unknown = JSON.parse('{"name":"future"}');
  assert.equal(stepRenderer({ width: 79 })(unknown, [1, 1]), incompatible);
  const runs = [[{ name: 'session' }, { name: 'recover' }], [{ name: 'session' }, unknown], []];
  const app = session({ run: async () => ({ steps: runs.shift() }) });
  await app.execute('/demo');
  await app.execute('/step 2');
  for (let i = 0; i < 2; i++) {
    await assert.rejects(app.execute('/demo'), { message: incompatible });
    await app.execute('/inspect');
    assert.match(app.screen(79), /recover.*full values/);
    await app.execute('/back');
  }
});
