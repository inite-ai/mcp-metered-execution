import { Editor } from './editor.mjs';
import { suggestions } from '../session.mjs';

// Map terminal keystrokes to editor operations or explicit console actions.
// A bracketed paste is a single edit, including any embedded return keys.
export class CommandInput {
  editor = new Editor();
  choice = 0;
  #paste;
  #dismissed = false;

  get matches() {
    return this.#dismissed ? [] : suggestions(this.editor.text);
  }

  #complete(name) {
    this.editor.reset('/' + name + ' ');
    this.choice = 0;
  }

  #enter(selected) {
    const [name, , argument] = selected ?? [];
    if (argument === 'N' || argument === 'TEXT') {
      this.#complete(name);
      return;
    }
    if (name) this.editor.reset('/' + name);
    return { type: 'submit', line: this.editor.text.trim() };
  }

  handle(key, width) {
    const { name, ctrl, meta, sequence } = key;
    if (this.#paste !== undefined) {
      if (name !== 'paste-end') {
        this.#paste.push(sequence);
        return;
      }
      this.editor.insert(this.#paste.join(''));
      this.#paste = undefined;
      this.choice = 0;
      return;
    }
    if (name === 'paste-start') {
      this.#paste = [];
      return;
    }
    if (ctrl && (name === 'c' || name === 'd')) return { type: 'quit' };
    if (name === 'pageup' || name === 'pagedown')
      return { type: 'scroll', direction: name === 'pageup' ? -1 : 1 };
    const matches = this.matches;
    const selected = matches[this.choice];
    if (name === 'escape') {
      if (matches.length) this.#dismissed = true;
      else if (this.editor.anchor !== this.editor.cursor) this.editor.anchor = this.editor.cursor;
      else this.editor.clear();
      this.choice = 0;
      return { type: 'top' };
    }
    this.#dismissed = false;
    if (matches.length && (name === 'up' || name === 'down')) {
      const delta = name === 'up' ? -1 : 1;
      this.choice = (this.choice + delta + matches.length) % matches.length;
      return;
    }
    this.choice = 0;
    if (name === 'tab') {
      const hit = selected ?? suggestions('/' + this.editor.text)[0];
      if (hit) this.#complete(hit[0]);
      return;
    }
    if (name === 'enter' || (name === 'return' && (meta || key.shift)) || sequence === '\x1b[13;2u') {
      this.editor.insert('\n');
      return;
    }
    if (name === 'return') return this.#enter(selected);
    this.editor.key(key, width);
    // Recalled slash commands must not capture the next history key.
    if (name === 'up' || name === 'down') this.#dismissed = true;
  }

  get pasting() {
    return this.#paste !== undefined;
  }
}
