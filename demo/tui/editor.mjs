import { cells, glyphs } from './text.mjs';

/** @typedef {[column: number, row: number]} Point */
const historyLimit = 100;
const clean = text =>
  text
    .replace(/\r\n?/g, '\n')
    .replaceAll('\t', '  ')
    .replace(/\p{Cc}/gu, ch => (ch === '\n' ? ch : ''));
const word = /[\p{Letter}\p{Number}_]/u;

// Soft-wrapped rows map terminal columns back to document positions.
export function rowsFor(text, width) {
  const rows = [];
  let row = { start: 0, end: 0, size: 0, chars: [] };
  const next = start => {
    rows.push(row);
    row = { start, end: start, size: 0, chars: [] };
  };
  for (const { segment, index } of glyphs(text)) {
    if (segment === '\n') {
      next(index + 1);
      continue;
    }
    const size = cells(segment);
    if (row.size + size > width) next(index);
    row.chars.push({ index, text: segment, column: row.size });
    row.size += size;
    row.end = index + segment.length;
  }
  if (row.size >= width) next(text.length);
  rows.push(row);
  return rows;
}

export class Editor {
  text = '';
  cursor = 0;
  anchor = 0;
  clipboard = '';
  #undo = [];
  #redo = [];
  #history = [];
  #position = 0;
  #draft = '';
  #column;
  #typing = false;

  /** @returns {[start: number, end: number]} */
  get selection() {
    return [Math.min(this.cursor, this.anchor), Math.max(this.cursor, this.anchor)];
  }

  /** @returns {{rows: ReturnType<typeof rowsFor>, cursor: Point}} */
  layout(width) {
    const rows = rowsFor(this.text, width);
    const y = rows.findLastIndex(row => row.start <= this.cursor);
    const row = rows[y];
    const x = row.chars.find(c => c.index === this.cursor)?.column ?? row.size;
    return { rows, cursor: [x, y] };
  }

  reset(text = '') {
    this.text = clean(text);
    this.cursor = this.anchor = this.text.length;
    this.#undo = [];
    this.#redo = [];
    this.#column = undefined;
    this.#typing = false;
  }

  clear() {
    this.#position = this.#history.length;
    this.reset();
  }

  commit() {
    if (this.text.trim() && this.text !== this.#history.at(-1)) this.#history.push(this.text);
    if (this.#history.length > historyLimit) this.#history.shift();
    this.#position = this.#history.length;
    this.#draft = '';
    this.reset();
  }

  #recall(delta) {
    if (this.#position === this.#history.length) this.#draft = this.text;
    const index = this.#position + delta;
    if (index < 0 || index > this.#history.length) return;
    this.#position = index;
    this.reset(this.#history[index] ?? this.#draft);
  }

  #snapshot() {
    return { text: this.text, cursor: this.cursor, anchor: this.anchor };
  }

  #restore(from, to) {
    if (!from.length) return;
    to.push(this.#snapshot());
    Object.assign(this, from.pop());
    this.#column = undefined;
    this.#typing = false;
  }

  insert(value, typing = false) {
    const [start, end] = this.selection;
    const addition = clean(value);
    if (start === end && !addition) return;
    if (!typing || !this.#typing || start !== end) this.#undo.push(this.#snapshot());
    if (this.#undo.length > historyLimit) this.#undo.shift();
    this.#typing = typing;
    this.#redo = [];
    this.text = this.text.slice(0, start) + addition + this.text.slice(end);
    this.cursor = this.anchor = start + addition.length;
    this.#column = undefined;
  }

  #move(to, extend = false) {
    this.cursor = to;
    if (!extend) this.anchor = to;
    this.#typing = false;
  }

  #horizontal(direction, byWord) {
    const parts = [...glyphs(this.text)];
    let i = parts.findIndex(c => c.index >= this.cursor);
    if (i < 0) i = parts.length;
    if (byWord) {
      const adjacent = () => parts[direction < 0 ? i - 1 : i]?.segment;
      while (adjacent() && !word.test(adjacent())) i += direction;
      while (adjacent() && word.test(adjacent())) i += direction;
    } else i += direction;
    return parts[Math.max(0, i)]?.index ?? this.text.length;
  }

  #vertical(key, width) {
    const direction = key.name === 'up' ? -1 : 1;
    const extend = key.shift;
    const {
      rows,
      cursor: [x, y],
    } = this.layout(width);
    const row = rows[y + direction];
    if (!row) {
      if (!extend) this.#recall(direction);
      return;
    }
    this.#column ??= x;
    const last = row.chars.findLast(c => c.column <= this.#column);
    const softEnd = rows[y + direction + 1]?.start === row.end;
    this.#move(this.#column >= row.size && !softEnd ? row.end : (last?.index ?? row.start), extend);
  }

  // The controller owns submission, completion and view navigation.
  key(key, width) {
    const text = key.sequence;
    const { name, ctrl, meta, shift } = key;
    const [start, end] = this.selection;
    const selected = start !== end;
    if (name === 'up' || name === 'down') return this.#vertical(key, width);
    this.#column = undefined;
    const lineStart = this.text.slice(0, this.cursor).lastIndexOf('\n') + 1;
    const after = this.text.indexOf('\n', this.cursor);
    const lineEnd = after < 0 ? this.text.length : after;
    if (ctrl && name === 'z') return this.#restore(this.#undo, this.#redo);
    if (ctrl && name === 'r') return this.#restore(this.#redo, this.#undo);
    if (ctrl && name === 'y') return this.insert(this.clipboard);
    if (ctrl && name === 'g') return this.#move(this.cursor);
    if (name === 'home' || (ctrl && name === 'a')) return this.#move(lineStart, shift);
    if (name === 'end' || (ctrl && name === 'e')) return this.#move(lineEnd, shift);
    if (name === 'left' || name === 'right' || (meta && ['b', 'f'].includes(name))) {
      const left = name === 'left' || name === 'b';
      if (selected && !shift) return this.#move(left ? start : end);
      return this.#move(this.#horizontal(left ? -1 : 1, ctrl || meta), shift);
    }
    if (ctrl && ['u', 'w', 'k', 'x'].includes(name)) {
      if (!selected) {
        if (name === 'x') return;
        this.anchor = name === 'u' ? lineStart : name === 'k' ? lineEnd : this.#horizontal(-1, true);
      }
      this.clipboard = this.text.slice(...this.selection);
      return this.insert('');
    }
    if (name === 'backspace' || name === 'delete') {
      if (!selected) this.anchor = this.#horizontal(name === 'backspace' ? -1 : 1, meta || ctrl);
      return this.insert('');
    }
    if (text && !ctrl && !meta && !/\p{Cc}/u.test(text)) this.insert(text, true);
  }
}
