// Xterm button reporting with SGR coordinates. No motion tracking.
export const mouseOn = '\x1b[?1006h\x1b[?1000h';
export const mouseOff = '\x1b[?1000l\x1b[?1006l';

/**
 * @typedef {import('./editor.mjs').Point} Point
 * @typedef {[row: number, start: number, end: number, command: string]} Link
 * @typedef {{type: 'click', point: Point} | {type: 'wheel', lines: number} | {type: 'ignore'}} MouseEvent
 */

/** @param {Link[]} links @param {Point} point */
export function commandAt(links, point) {
  const [x, y] = point;
  return links.find(([row, start, end]) => row === y && start <= x && x < end)?.[3];
}

// Node readline emits the CSI prefix and the coordinates as separate
// keypresses. Consume the entire report, including releases, before the
// editor sees any of its digits. Bracketed pastes bypass this decoder.
export class MouseReports {
  #report;
  #legacy = 0;

  /** @returns {MouseEvent | undefined} */
  read(sequence) {
    if (sequence === '\x1b[<') {
      this.#report = '';
      return { type: 'ignore' };
    }
    // Older terminals may ignore SGR mode and send three encoded bytes.
    if (sequence === '\x1b[M') {
      this.#legacy = 3;
      return { type: 'ignore' };
    }
    if (this.#legacy) {
      this.#legacy--;
      return { type: 'ignore' };
    }
    if (this.#report === undefined) return;
    if (/^[0-9;]$/.test(sequence) && this.#report.length < 24) {
      this.#report += sequence;
      return { type: 'ignore' };
    }
    const report = this.#report;
    this.#report = undefined;
    if (sequence !== 'M' && sequence !== 'm') return;
    if (sequence === 'm' || !/^\d+;\d+;\d+$/.test(report)) return { type: 'ignore' };
    const [button, x, y] = report.split(';').map(Number);
    if (button === 0) return { type: 'click', point: [x - 1, y - 1] };
    if (button === 64 || button === 65) return { type: 'wheel', lines: button === 64 ? -3 : 3 };
    return { type: 'ignore' };
  }
}
