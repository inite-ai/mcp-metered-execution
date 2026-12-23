import { setTimeout as delay } from 'node:timers/promises';
import { amount, short } from '../exchanges.mjs';
import { comparison } from '../comparison.mjs';
import { commentary } from '../narration.mjs';
import { palette } from '../screens.mjs';

/**
 * @typedef {import('../trace.mjs').Step} Step
 * @typedef {[durationMs: number, action: string]} Cue
 */

// These are presentation intervals for an already captured exchange.
// Keep them outside the transport, wallet, retry logic and signature clock.
/** @param {Step} step @returns {Cue[]} */
export function cues(step) {
  switch (step.name) {
    case 'session':
      return [[600, 'Checking the agent grant and reading the test wallet']];
    case 'discover':
      return [
        [450, 'Host → MCP server · server/discover'],
        [500, 'Host → MCP server · tools/list'],
      ];
    case 'unpaid':
      return [[700, 'Host → MCP server · tools/call #' + step.request.id + ' · no payment']];
    case 'offer':
      return [[750, 'Host · verifying the signed terms in reply #' + step.rpcId]];
    case 'authorize':
      return [
        [650, 'Agent · generate a new operationKey for this purchase'],
        [750, 'Billing wallet · check the cap and sign ' + amount(step.amount) + ' with the derived nonce'],
      ];
    case 'reject':
      return [[750, 'Server · checking altered request #' + step.rpcId + ' for ' + amount(step.offered)]];
    case 'execute':
      return [
        [550, 'Server · checking original authorization #' + step.rpcId],
        [650, 'Server · running ' + step.tool + ' for ' + step.args.invoiceId],
      ];
    case 'settle':
      return [
        [500, 'Server · submitting ' + amount(step.amount) + ' for request #' + step.rpcId],
        [
          1400,
          step.fork
            ? 'Waiting for the local Base fork to confirm'
            : 'Waiting for simulated transfer confirmation',
        ],
        [600, 'Settled · saving the signed receipt and result'],
        [850, 'Host · still waiting for reply #' + step.rpcId],
      ];
    case 'recover':
      return [
        [550, 'Host restarts · restoring operationKey'],
        [650, 'Billing get-outcome · reading the saved answer without payment'],
      ];
    case 'replayAfterReprice':
      return [
        [550, 'Host → MCP server · retry #' + step.rpcId + ' with the same signature'],
        [550, 'Server · looking up purchase ' + short(step.operationKey)],
      ];
    case 'nonce':
      return [[850, 'Server · checking the signed nonce against a new purchase key']];
    case 'toolSwap':
      return [
        [550, 'Host · checking the signed price for ' + step.alternate],
        [750, 'Server · matching request #' + step.rpcId + ' to the stored purchase'],
      ];
    case 'reprice':
      return [[700, 'Test probe → MCP server · requesting a new quote #' + step.rpcId]];
    case 'verify':
      return [[650, 'Buyer · verifying the recovered answer and signed receipt']];
    default:
      // Local proof checks have a separate reveal with no network spinner.
      return [];
  }
}

/** @param {Step} step @param {{color:boolean, signal:AbortSignal, draw:(frame:string, cue:{marker:string,action:string,stage:number})=>void}} options */
export async function present(step, { color, signal, draw }) {
  const paint = palette(color);
  if ('metric' in step) {
    // Keep the changed fields in place while revealing the verifier output.
    for (const stage of [1, 2]) {
      if (signal.aborted) return;
      draw(
        [
          paint('1', '  ' + commentary[step.name][0]) + paint('2', '   ·   OFFLINE PLAYBACK'),
          ...comparison(step, { paint, stage }),
          '',
          paint('2', '  Enter / Esc  show verdict'),
        ].join('\n'),
        {
          marker: '◇',
          stage,
          action: stage === 1 ? 'Copying the original evidence' : 'Checking the edited copy offline',
        },
      );
      try {
        await delay(1050, undefined, { signal });
      } catch (error) {
        if (signal.aborted) return;
        throw error;
      }
    }
    return;
  }
  const mode = step.fork ? 'LOCAL BASE FORK' : 'LOCAL SIMULATION';
  const lines = [paint('1;36', '  PLAYBACK  ·  ' + mode), ''];
  for (const [index, [duration, action]] of cues(step).entries()) {
    // Confirmation precedes the saved receipt. The agent times out only
    // after the final wait, even though the complete trace is in memory.
    const stage = step.name === 'settle' ? (index < 3 ? 1 : 2) : index ? 2 : 1;
    const end = performance.now() + duration;
    let tick = 0;
    while (!signal.aborted && performance.now() < end) {
      const marker = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[tick++ % 10];
      draw(
        [
          ...lines,
          paint('1;33', '  ' + marker + '  ' + action),
          '',
          paint('2', '  Enter / Esc  skip wait'),
        ].join('\n'),
        { marker, action, stage },
      );
      try {
        await delay(Math.min(100, Math.max(1, end - performance.now())), undefined, { signal });
      } catch (error) {
        if (signal.aborted) return;
        throw error;
      }
    }
    lines.push(paint('32', '  ✓  ' + action));
  }
}
