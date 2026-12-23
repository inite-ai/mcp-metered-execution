import { messageJSON, syntax } from '../wire.mjs';
import { fit, wrapOutput } from './text.mjs';
import { canonical } from '../../verify/paid-call.mjs';

const kind = message => (message.method ? 'Request' : message.error ? 'Error' : 'Reply');

// Local wallet work has no JSON-RPC id. The nonce page reproduces the
// canonical input from the verified quote and the host's fresh key.
/** @param {import('../trace.mjs').Step<'authorize'>} step */
function walletPages(step) {
  const { input, meta } = step.wallet;
  const { authorization } = meta['x402/payment'].payload;
  const pair = { operationKey: step.operationKey, termsHash: step.hash };
  return [
    ['Agent → signToolPayment · limit from step 1, offer from reply #' + step.challengeId, input],
    [
      'Wallet · SHA-256 of the UTF-8 bytes of the canonical JSON',
      ['Hash input · JCS', canonical(pair), '', 'Signed nonce · SHA-256', authorization.nonce].join('\n'),
    ],
    ['Wallet · EIP-3009 · value in atomic USDC, times in Unix seconds', authorization],
    ['Wallet → Agent · merge these fields into params._meta before sending', meta],
  ];
}

// Browse only recorded, redacted messages. The viewer has no connection
// to the transport or the playback cursor. Scrolling cannot change slides.
export class MessageViewer {
  #index;
  #wire;
  #offset = 0;
  #page = 1;
  #step;
  #termsId;
  #sections = [];
  #labels;
  #local;

  constructor({ step, index }, packet = step.name === 'offer' ? 1 : 0) {
    this.#step = index + 1;
    this.#local = step.name === 'authorize';
    this.#wire = this.#local ? walletPages(step) : step.wire;
    if (this.#local) this.#labels = ['Wallet input', 'Nonce', 'EIP-3009', 'Ready _meta'];
    // The two requests inside one paid call can share an RPC id.
    if (step.name === 'execute') this.#labels = ['Agent request', 'Tool request', 'Tool reply'];
    if (step.name === 'settle') this.#labels = ['Dropped reply · captured by harness'];
    this.select(packet);
    if (step.name === 'offer' && packet === 1) this.#termsId = step.terms.termsId;
  }

  select(index) {
    if (!this.#wire[index]) return;
    this.#index = index;
    // The two copies of the purchase key are adjacent at the end of meta.
    this.#offset = this.#local && index === 3 ? Number.MAX_SAFE_INTEGER : 0;
  }

  scroll(delta) {
    this.#offset = Math.max(0, this.#offset + delta);
  }

  key(name) {
    switch (name) {
      case 'tab':
        this.#offset = this.#sections.find(line => line > this.#offset) ?? 0;
        break;
      case 'left':
        return this.select(this.#index - 1);
      case 'right':
        return this.select(this.#index + 1);
      case 'up':
        return this.scroll(-1);
      case 'down':
        return this.scroll(1);
      case 'pageup':
        return this.scroll(-this.#page);
      case 'pagedown':
        return this.scroll(this.#page);
      case 'home':
        this.#offset = 0;
        break;
      case 'end':
        this.#offset = Number.MAX_SAFE_INTEGER;
        break;
    }
  }

  render({ width, rows, paint }) {
    const [route, message] = this.#wire[this.#index];
    const body = [];
    this.#sections = [];
    // Start the offer at the selected row inside result._meta, not at
    // the duplicate x402 projection in structuredContent. Home shows all.
    let inMeta = false;
    const sourceText = typeof message === 'string' ? message : messageJSON(message);
    for (const line of sourceText.split('\n')) {
      if (/^\s*"_meta":/.test(line)) inMeta = true;
      if (
        /^\s*"(?:_meta|terms|authorization|savedResult|structuredContent|x402\/payment|payment-identifier|ai\.inite\/paid-calls)":/.test(
          line,
        )
      ) {
        this.#sections.push(body.length);
      }
      if (this.#termsId && inMeta && line.trim().startsWith('"termsId": "' + this.#termsId + '"')) {
        this.#offset = Math.max(0, (this.#sections.at(-1) ?? 0) - 1);
        this.#termsId = undefined;
      }
      body.push(...wrapOutput(syntax(line, paint), width - 4));
    }
    const height = rows - 5;
    this.#page = Math.max(1, height - 2);
    this.#offset = Math.min(this.#offset, Math.max(0, body.length - height));
    const end = Math.min(this.#offset + height, body.length);
    const position = this.#offset + 1 + '–' + end + ' / ' + body.length;
    const label = this.#local ? this.#labels[this.#index] : kind(message) + ' #' + message.id;
    const source = this.#local ? 'Local wallet' : 'Captured JSON-RPC';
    const title = '  Step ' + this.#step + '  ·  ' + source + '  ·  ' + label;
    const heading =
      width >= title.length + position.length + 3
        ? paint('1', title.padEnd(width - position.length - 1)) + paint('2', position)
        : paint('1', fit('  ' + label + '  ' + position, width));
    /** @type {import('./mouse.mjs').Link[]} */
    const links = [];
    let tabs = '';
    let x = 0;
    const compact = width < Math.max(42, this.#wire.length * 16);
    for (const [i, [, m]] of this.#wire.entries()) {
      const label = compact ? String(i + 1) : (this.#labels?.[i] ?? kind(m) + ' #' + m.id);
      const text = (i === this.#index ? ' › ' : '   ') + label;
      tabs += paint(i === this.#index ? '1;36' : '2', text);
      links.push([1, x, x + text.length, 'packet:' + i]);
      x += text.length;
    }
    const lines = [heading, tabs, paint('36', fit('  ' + route, width)), paint('90', '─'.repeat(width))];
    for (const line of body.slice(this.#offset, end)) lines.push('  ' + line);
    while (lines.length < rows - 1) lines.push('');
    const close = '  [ Esc close ]';
    links.push([rows - 1, 2, close.length, 'close']);
    lines.push(
      paint('1;36', close) +
        paint('2', fit('  ← → message   ↑ ↓ scroll   Tab fields   Home End', width - close.length)),
    );
    return {
      lines,
      links,
      current: lines.join('\n'),
      cursor: /** @type {[number,number]} */ ([0, 0]),
      slide: true,
    };
  }
}
