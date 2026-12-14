/** Лексер подмножества Python 3: отступы (indent/dedent), f-строки, тройные кавычки, продолжение строк в скобках. */
const OPERATORS = ["**=", "//=", ">>=", "<<=", "**", "//", "==", "!=", "<=", ">=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>", "->", "+", "-", "*", "/", "%", "<", ">", "=", "(", ")", "[", "]", "{", "}", ",", ":", ".", ";", "@", "&", "|", "^", "~"];
const ESCAPES = { n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"', 0: "\0", a: "\x07", b: "\b" };

export function pyTokenize(source) {
  const text = String(source ?? "").replace(/\r\n?/g, "\n");
  const tokens = [], indents = [0];
  let i = 0, line = 1, depth = 0, lineStart = true;
  const push = (type, value, extra = {}) => tokens.push({ type, value, line, ...extra });
  const fail = (message) => { throw new Error(`SyntaxError: ${message} (строка ${line}).`); };

  while (i < text.length) {
    if (lineStart && depth === 0) {
      let col = 0, j = i;
      while (text[j] === " " || text[j] === "\t") { col += text[j] === "\t" ? 4 : 1; j += 1; }
      if (text[j] === "\n") { i = j + 1; line += 1; continue; }
      if (text[j] === "#") { while (j < text.length && text[j] !== "\n") j += 1; i = j; continue; }
      if (j >= text.length) { i = j; break; }
      if (col > indents[indents.length - 1]) { indents.push(col); push("indent"); }
      else {
        while (col < indents[indents.length - 1]) { indents.pop(); push("dedent"); }
        if (col !== indents[indents.length - 1]) fail("неверный отступ");
      }
      i = j; lineStart = false; continue;
    }
    const c = text[i];
    if (c === "\n") { if (depth === 0) { push("newline"); lineStart = true; } line += 1; i += 1; continue; }
    if (c === " " || c === "\t") { i += 1; continue; }
    if (c === "#") { while (i < text.length && text[i] !== "\n") i += 1; continue; }
    if (c === "\\" && text[i + 1] === "\n") { i += 2; line += 1; continue; }

    const prefix = text.slice(i).match(/^([fFrRbBuU]{1,2})(?=["'])/);
    if (prefix || c === '"' || c === "'") {
      const flags = prefix ? prefix[1].toLowerCase() : "";
      i += flags.length;
      const quote = text[i], triple = text.startsWith(quote.repeat(3), i);
      i += triple ? 3 : 1;
      let value = "";
      for (;;) {
        if (i >= text.length) fail("строка не закрыта");
        if (triple ? text.startsWith(quote.repeat(3), i) : text[i] === quote) { i += triple ? 3 : 1; break; }
        if (text[i] === "\n") { if (!triple) fail("строка не закрыта"); line += 1; }
        if (text[i] === "\\" && !flags.includes("r")) {
          const next = text[i + 1];
          if (next === "\n") { i += 2; line += 1; continue; }
          value += ESCAPES[next] ?? `\\${next}`; i += 2; continue;
        }
        value += text[i]; i += 1;
      }
      push(flags.includes("f") ? "fstring" : "string", value);
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(text[i + 1] || ""))) {
      const m = text.slice(i).match(/^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)/);
      const raw = m[0].replace(/_/g, "");
      i += m[0].length;
      const isFloat = !/^0[xXbBoO]/.test(raw) && /[.eE]/.test(raw);
      push("number", /^0[xX]/.test(raw) ? parseInt(raw, 16) : /^0[bB]/.test(raw) ? parseInt(raw.slice(2), 2) : /^0[oO]/.test(raw) ? parseInt(raw.slice(2), 8) : Number(raw), { isFloat });
      continue;
    }
    if (/[A-Za-z_\u0400-\u04FF]/.test(c)) {
      const m = text.slice(i).match(/^[A-Za-z_\u0400-\u04FF][\wА-Яа-я]*/);
      i += m[0].length; push("name", m[0]); continue;
    }
    const op = OPERATORS.find((candidate) => text.startsWith(candidate, i));
    if (!op) fail(`неизвестный символ «${c}»`);
    if ("([{".includes(op)) depth += 1; else if (")]}".includes(op)) depth = Math.max(0, depth - 1);
    i += op.length; push("op", op);
  }
  if (tokens.length && tokens[tokens.length - 1].type !== "newline") push("newline");
  while (indents.length > 1) { indents.pop(); push("dedent"); }
  push("eof");
  return tokens;
}
