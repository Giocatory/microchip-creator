/** Лексер ограниченного Arduino-подобного языка прошивок. */
export class Lexer {
  constructor(source) {
    this.source = String(source ?? "").replace(/\r\n?/g, "\n");
    this.index = 0;
    this.line = 1;
    this.column = 1;
    this.tokens = [];
  }

  tokenize() {
    while (!this._isAtEnd()) {
      const char = this._peek();
      if (/\s/.test(char)) {
        this._advance();
        continue;
      }
      if (char === "/" && this._peekNext() === "/") {
        this._skipLineComment();
        continue;
      }
      if (char === "/" && this._peekNext() === "*") {
        this._skipBlockComment();
        continue;
      }
      if (/[A-Za-z_]/.test(char)) {
        this._identifier();
        continue;
      }
      if (char === '"' || char === "'") {
        this._string(char);
        continue;
      }
      if (/\d/.test(char)) {
        this._number();
        continue;
      }
      this._operatorOrPunctuation();
    }

    this.tokens.push({ type: "eof", value: "", line: this.line, column: this.column });
    return this.tokens;
  }

  _identifier() {
    const start = this.index;
    const line = this.line;
    const column = this.column;
    while (/[A-Za-z0-9_]/.test(this._peek() || "")) this._advance();
    this.tokens.push({ type: "identifier", value: this.source.slice(start, this.index), line, column });
  }

  _number() {
    const start = this.index;
    const line = this.line;
    const column = this.column;
    if (this._peek() === "0" && ["x", "X"].includes(this._peekNext())) {
      this._advance(); this._advance();
      const hexStart = this.index;
      while (/[0-9a-f]/i.test(this._peek() || "")) this._advance();
      if (hexStart === this.index) this._error("После 0x ожидается шестнадцатеричное число", line, column);
      this.tokens.push({ type: "number", value: Number.parseInt(this.source.slice(hexStart, this.index), 16), line, column });
      return;
    }
    if (this._peek() === "0" && ["b", "B"].includes(this._peekNext()) && /[01]/.test(this.source[this.index + 2] || "")) {
      this._advance(); this._advance();
      const binStart = this.index;
      while (/[01]/.test(this._peek() || "")) this._advance();
      this.tokens.push({ type: "number", value: Number.parseInt(this.source.slice(binStart, this.index), 2), line, column });
      return;
    }
    while (/\d/.test(this._peek() || "")) this._advance();
    if (this._peek() === "." && /\d/.test(this._peekNext() || "")) {
      this._advance();
      while (/\d/.test(this._peek() || "")) this._advance();
    }
    const value = Number(this.source.slice(start, this.index));
    if (!Number.isFinite(value)) this._error("Некорректное числовое значение", line, column);
    const suffix = this.source.slice(this.index).match(/^(?:[fF]|[uU][lL]{0,2}|[lL]{1,2}[uU]?)(?![A-Za-z0-9_])/); // 25.5f, 100UL, 10L
    if (suffix) for (let i = 0; i < suffix[0].length; i++) this._advance();
    this.tokens.push({ type: "number", value, line, column });
  }

  _string(quote) {
    const line = this.line;
    const column = this.column;
    this._advance();
    let value = "";
    while (!this._isAtEnd() && this._peek() !== quote) {
      if (this._peek() === "\n") this._error("Строковый литерал не может занимать несколько строк", line, column);
      if (this._peek() === "\\") {
        this._advance();
        const escaped = this._advance();
        const escapes = { n: "\n", r: "\r", t: "\t", "\\": "\\", '"': '"', "'": "'" };
        value += escapes[escaped] ?? escaped;
      } else {
        value += this._advance();
      }
    }
    if (this._isAtEnd()) this._error("Незакрытая строка", line, column);
    this._advance();
    this.tokens.push({ type: "string", value, line, column });
  }

  _operatorOrPunctuation() {
    const line = this.line;
    const column = this.column;
    const triple = `${this._peek()}${this._peekNext()}${this.source[this.index + 2] || ""}`;
    if (["<<=", ">>="].includes(triple)) {
      this._advance(); this._advance(); this._advance();
      this.tokens.push({ type: "operator", value: triple, line, column });
      return;
    }
    const pair = `${this._peek()}${this._peekNext()}`;
    if (["==", "!=", "<=", ">=", "&&", "||", "<<", ">>", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^="].includes(pair)) {
      this._advance();
      this._advance();
      this.tokens.push({ type: "operator", value: pair, line, column });
      return;
    }

    const char = this._advance();
    if ("{}(),;[]?:.".includes(char)) {
      this.tokens.push({ type: "punctuation", value: char, line, column });
      return;
    }
    if ("=+-*/%!<>&|^~".includes(char)) {
      this.tokens.push({ type: "operator", value: char, line, column });
      return;
    }
    this._error(`Неизвестный символ «${char}»`, line, column);
  }

  _skipLineComment() {
    while (!this._isAtEnd() && this._peek() !== "\n") this._advance();
  }

  _skipBlockComment() {
    const line = this.line;
    const column = this.column;
    this._advance();
    this._advance();
    while (!this._isAtEnd()) {
      if (this._peek() === "*" && this._peekNext() === "/") {
        this._advance();
        this._advance();
        return;
      }
      this._advance();
    }
    this._error("Незакрытый комментарий /* ... */", line, column);
  }

  _peek() { return this.source[this.index] || ""; }
  _peekNext() { return this.source[this.index + 1] || ""; }
  _isAtEnd() { return this.index >= this.source.length; }

  _advance() {
    const char = this.source[this.index++] || "";
    if (char === "\n") {
      this.line += 1;
      this.column = 1;
    } else {
      this.column += 1;
    }
    return char;
  }

  _error(message, line = this.line, column = this.column) {
    throw new Error(`${message} (строка ${line}, столбец ${column}).`);
  }
}

export function tokenize(source) {
  return new Lexer(source).tokenize();
}
