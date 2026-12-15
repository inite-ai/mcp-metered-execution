import { page } from './commands.mjs';
import { commentary } from './narration.mjs';
import { saveBundle } from './purchase.mjs';
import { incompatible } from './timeline.mjs';

// The last completed run belongs to the viewer. Navigation and inspection
// never invoke the worker, and a failed replacement preserves the selection.
export function playback() {
  let trace;
  let index = 0;

  function load(next) {
    const steps = next?.steps;
    if (
      !Array.isArray(steps) ||
      !steps.length ||
      steps.some(step => !step || !Object.hasOwn(commentary, step.name))
    ) {
      throw Error(incompatible);
    }
    trace = next;
    index = 0;
  }

  function recorded() {
    if (!trace) throw Error('Run /demo first.');
    return trace;
  }

  function move(delta) {
    const target = Math.max(0, index + delta);
    if (target >= recorded().steps.length) return false;
    index = target;
    return true;
  }

  function inspect(number, current) {
    if (!number) return current;
    const { steps } = recorded();
    return steps[page(number, steps.length)];
  }

  function select(number) {
    const { steps } = recorded();
    index = page(number, steps.length);
  }

  return {
    load,
    move,
    inspect,
    select,
    recorded,
    save: file => saveBundle(file, recorded().bundle),
    get active() {
      return Boolean(trace);
    },
    get current() {
      return trace?.steps[index];
    },
    get selection() {
      return { trace, index };
    },
  };
}
