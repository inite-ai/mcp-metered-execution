// SGR defaults preserve the user's terminal theme. In 256-colour terminals
// refine only foreground roles, leaving the editor and selection independent.
const dark = {
  2: 249,
  31: 210,
  32: 115,
  33: 222,
  35: 147,
  36: 81,
  90: 240,
};
const light = {
  2: 240,
  31: 124,
  32: 22,
  33: 130,
  35: 61,
  36: 24,
  90: 248,
};

export function palette(enabled, env = process.env) {
  const rich = /256color|truecolor|24bit/.test([env.TERM, env.COLORTERM].join(' '));
  const colors = Number(env.COLORFGBG?.split(';').at(-1)) >= 7 ? light : dark;
  return (style, text) => {
    if (!enabled) return text;
    const bold = style.startsWith('1;');
    const tone = colors[bold ? style.slice(2) : style];
    const code = rich && tone ? (bold ? '1;' : '') + '38;5;' + tone : style;
    return '\x1b[' + code + 'm' + text + '\x1b[0m';
  };
}
