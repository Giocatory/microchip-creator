import { pyTokenize } from "./PythonLexer.js";

const KEYWORDS = new Set(["False", "None", "True", "and", "as", "assert", "break", "class", "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield"]);
const AUG = new Set(["+=", "-=", "*=", "/=", "//=", "%=", "**=", "&=", "|=", "^=", "<<=", ">>="]);
const COMPARE = new Set(["==", "!=", "<", "<=", ">", ">="]);

export class PythonParser {
  constructor(source) { this.tokens = pyTokenize(source); this.pos = 0; }

  parse() {
    const body = [];
    while (!this._is("eof")) { if (this._is("newline")) { this.pos += 1; continue; } body.push(this._statement()); }
    return { type: "Module", body };
  }

  // ---- вспомогательное ----
  get tok() { return this.tokens[this.pos]; }
  _is(type, value) { const t = this.tok; return t.type === type && (value === undefined || t.value === value); }
  _isOp(value) { return this._is("op", value); }
  _isKw(value) { return this._is("name", value); }
  _eat(type, value) { if (this._is(type, value)) { this.pos += 1; return this.tokens[this.pos - 1]; } return null; }
  _expect(type, value, message) { const t = this._eat(type, value); if (!t) this._fail(message || `ожидалось ${value ?? type}`); return t; }
  _fail(message) { const t = this.tok; throw new Error(`SyntaxError: ${message} (строка ${t.line}).`); }

  // ---- операторы ----
  _block() {
    this._expect("op", ":", "ожидается «:»");
    if (this._eat("newline")) {
      this._expect("indent", undefined, "ожидается отступ (блок кода)");
      const body = [];
      while (!this._is("dedent") && !this._is("eof")) { if (this._eat("newline")) continue; body.push(this._statement()); }
      this._eat("dedent");
      return body;
    }
    return [this._simpleLine()]; // if x: действие
  }

  _statement() {
    const t = this.tok;
    if (t.type === "name") {
      switch (t.value) {
        case "if": return this._if();
        case "while": { this.pos += 1; const test = this._expr(); const body = this._block(); let orelse = []; if (this._eatKw("else")) orelse = this._block(); return { type: "While", test, body, orelse, line: t.line }; }
        case "for": return this._for();
        case "def": return this._def();
        case "class": return this._class();
        case "try": return this._try();
        case "with": return this._with();
        default: break;
      }
    }
    if (this._isOp("@")) { // декораторы игнорируются
      while (this._eat("op", "@")) { this._expr(); this._eat("newline"); }
      return this._statement();
    }
    return this._simpleLine();
  }

  _eatKw(word) { return this._eat("name", word); }

  _simpleLine() {
    const first = this._small();
    const items = [first];
    while (this._eat("op", ";")) { if (this._is("newline")) break; items.push(this._small()); }
    if (!this._eat("newline") && !this._is("eof") && !this._is("dedent")) this._fail("ожидался конец строки");
    return items.length === 1 ? first : { type: "Block", body: items, line: first.line };
  }

  _small() {
    const t = this.tok;
    if (t.type === "name") {
      switch (t.value) {
        case "pass": this.pos += 1; return { type: "Pass", line: t.line };
        case "break": this.pos += 1; return { type: "Break", line: t.line };
        case "continue": this.pos += 1; return { type: "Continue", line: t.line };
        case "return": { this.pos += 1; const value = this._is("newline") || this._isOp(";") ? null : this._exprList(); return { type: "Return", value, line: t.line }; }
        case "global": case "nonlocal": { this.pos += 1; const names = [this._expect("name").value]; while (this._eat("op", ",")) names.push(this._expect("name").value); return { type: "Global", kind: t.value, names, line: t.line }; }
        case "import": return this._import();
        case "from": return this._importFrom();
        case "raise": { this.pos += 1; const exc = this._is("newline") ? null : this._expr(); return { type: "Raise", exc, line: t.line }; }
        case "assert": { this.pos += 1; const test = this._expr(); const message = this._eat("op", ",") ? this._expr() : null; return { type: "Assert", test, message, line: t.line }; }
        case "del": { this.pos += 1; const target = this._exprList(); return { type: "Del", target, line: t.line }; }
        default: break;
      }
    }
    const left = this._exprList();
    if (this._isOp("=")) {
      const targets = [left];
      let value;
      while (this._eat("op", "=")) { value = this._exprList(); if (this._isOp("=")) targets.push(value); }
      for (const target of targets) this._checkTarget(target);
      return { type: "Assign", targets, value, line: t.line };
    }
    if (this.tok.type === "op" && AUG.has(this.tok.value)) {
      const op = this.tok.value.slice(0, -1); this.pos += 1;
      this._checkTarget(left);
      return { type: "AugAssign", target: left, op, value: this._exprList(), line: t.line };
    }
    return { type: "ExprStmt", expr: left, line: t.line };
  }

  _checkTarget(node) {
    if (["Name", "Attr", "Index"].includes(node.type)) return;
    if (node.type === "Tuple" || node.type === "List") { node.items.forEach((item) => this._checkTarget(item)); return; }
    this._fail("нельзя присвоить значение этому выражению");
  }

  _if() {
    const t = this.tok; this.pos += 1;
    const test = this._expr(); const body = this._block();
    let orelse = [];
    if (this._isKw("elif")) orelse = [this._if()];
    else if (this._eatKw("else")) orelse = this._block();
    return { type: "If", test, body, orelse, line: t.line };
  }

  _for() {
    const t = this.tok; this.pos += 1;
    const target = this._targetList(); this._expect("name", "in", "ожидается «in»");
    const iter = this._exprList(); const body = this._block();
    let orelse = []; if (this._eatKw("else")) orelse = this._block();
    return { type: "For", target, iter, body, orelse, line: t.line };
  }

  _targetList() {
    const first = this._bitOr(); // ниже сравнений, чтобы не захватить «in»
    if (!this._isOp(",")) { this._checkTarget(first); return first; }
    const items = [first];
    while (this._eat("op", ",")) { if (this._isKw("in")) break; items.push(this._bitOr()); }
    const node = { type: "Tuple", items, line: first.line }; this._checkTarget(node); return node;
  }

  _def() {
    const t = this.tok; this.pos += 1;
    const name = this._expect("name").value;
    this._expect("op", "(", "ожидается «(»");
    const params = this._params(")");
    this._expect("op", ")", "ожидается «)»");
    if (this._eat("op", "->")) this._expr();
    return { type: "FuncDef", name, params, body: this._block(), line: t.line };
  }

  _params(end) {
    const params = [];
    while (!this._isOp(end)) {
      if (this._eat("op", "*")) { params.push({ name: this._is("name") ? this._eat("name").value : "_", star: true }); }
      else if (this._eat("op", "**")) params.push({ name: this._expect("name").value, kwstar: true });
      else {
        const name = this._expect("name", undefined, "ожидается имя параметра").value;
        if (end === ")" && this._eat("op", ":")) this._expr(); // аннотация типа
        params.push({ name, default: this._eat("op", "=") ? this._expr() : undefined });
      }
      if (!this._eat("op", ",")) break;
    }
    return params;
  }

  _class() {
    const t = this.tok; this.pos += 1;
    const name = this._expect("name").value; const bases = [];
    if (this._eat("op", "(")) { while (!this._isOp(")")) { bases.push(this._expr()); if (!this._eat("op", ",")) break; } this._expect("op", ")"); }
    return { type: "ClassDef", name, bases, body: this._block(), line: t.line };
  }

  _try() {
    const t = this.tok; this.pos += 1;
    const body = this._block(); const handlers = []; let finalbody = [], orelse = [];
    while (this._isKw("except")) {
      this.pos += 1; let type = null, name = null;
      if (!this._isOp(":")) { type = this._expr(); if (this._eatKw("as")) name = this._expect("name").value; }
      handlers.push({ type, name, body: this._block() });
    }
    if (this._eatKw("else")) orelse = this._block();
    if (this._eatKw("finally")) finalbody = this._block();
    if (!handlers.length && !finalbody.length) this._fail("try без except или finally");
    return { type: "Try", body, handlers, orelse, finalbody, line: t.line };
  }

  _with() {
    const t = this.tok; this.pos += 1;
    const items = [];
    do { const expr = this._expr(); const name = this._eatKw("as") ? this._expect("name").value : null; items.push({ expr, name }); } while (this._eat("op", ","));
    return { type: "With", items, body: this._block(), line: t.line };
  }

  _import() {
    const t = this.tok; this.pos += 1; const names = [];
    do { let name = this._expect("name").value; while (this._eat("op", ".")) name += `.${this._expect("name").value}`; names.push({ name, asname: this._eatKw("as") ? this._expect("name").value : null }); } while (this._eat("op", ","));
    return { type: "Import", names, line: t.line };
  }

  _importFrom() {
    const t = this.tok; this.pos += 1;
    let module = this._expect("name").value; while (this._eat("op", ".")) module += `.${this._expect("name").value}`;
    this._expect("name", "import", "ожидается import");
    const names = [];
    if (this._eat("op", "*")) names.push({ name: "*", asname: null });
    else { const paren = this._eat("op", "("); do { if (paren && this._isOp(")")) break; names.push({ name: this._expect("name").value, asname: this._eatKw("as") ? this._expect("name").value : null }); } while (this._eat("op", ",")); if (paren) this._expect("op", ")"); }
    return { type: "ImportFrom", module, names, line: t.line };
  }

  // ---- выражения ----
  _exprList() {
    const first = this._expr();
    if (!this._isOp(",")) return first;
    const items = [first];
    while (this._eat("op", ",")) { if (this._endOfExpr()) break; items.push(this._expr()); }
    return { type: "Tuple", items, line: first.line };
  }
  _endOfExpr() { return this._is("newline") || this._isOp(")") || this._isOp("]") || this._isOp("}") || this._isOp("=") || this._isOp(":") || this._is("eof"); }

  _expr() {
    if (this._isKw("lambda")) {
      const t = this.tok; this.pos += 1; const params = this._params(":"); this._expect("op", ":");
      return { type: "Lambda", params, body: this._expr(), line: t.line };
    }
    const value = this._orExpr();
    if (this._isKw("if")) {
      this.pos += 1; const test = this._orExpr(); this._expect("name", "else", "ожидается else в условном выражении");
      return { type: "IfExp", test, body: value, orelse: this._expr(), line: value.line };
    }
    return value;
  }

  _orExpr() { let left = this._andExpr(); while (this._eatKw("or")) left = { type: "BoolOp", op: "or", left, right: this._andExpr(), line: left.line }; return left; }
  _andExpr() { let left = this._notExpr(); while (this._eatKw("and")) left = { type: "BoolOp", op: "and", left, right: this._notExpr(), line: left.line }; return left; }
  _notExpr() { const t = this.tok; if (this._eatKw("not")) return { type: "Unary", op: "not", arg: this._notExpr(), line: t.line }; return this._comparison(); }

  _comparison() {
    const first = this._bitOr(); const ops = [];
    for (;;) {
      const t = this.tok; let op = null;
      if (t.type === "op" && COMPARE.has(t.value)) { op = t.value; this.pos += 1; }
      else if (this._isKw("in")) { op = "in"; this.pos += 1; }
      else if (this._isKw("not") && this.tokens[this.pos + 1]?.value === "in") { op = "not in"; this.pos += 2; }
      else if (this._isKw("is")) { this.pos += 1; op = this._eatKw("not") ? "is not" : "is"; }
      else break;
      ops.push({ op, right: this._bitOr() });
    }
    return ops.length ? { type: "Compare", first, ops, line: first.line } : first;
  }

  _binary(next, operators) {
    let left = next.call(this);
    while (this.tok.type === "op" && operators.includes(this.tok.value)) { const op = this.tok.value; this.pos += 1; left = { type: "BinOp", op, left, right: next.call(this), line: left.line }; }
    return left;
  }
  _bitOr() { return this._binary(this._bitXor, ["|"]); }
  _bitXor() { return this._binary(this._bitAnd, ["^"]); }
  _bitAnd() { return this._binary(this._shift, ["&"]); }
  _shift() { return this._binary(this._arith, ["<<", ">>"]); }
  _arith() { return this._binary(this._term, ["+", "-"]); }
  _term() { return this._binary(this._factor, ["*", "/", "//", "%"]); }
  _factor() {
    const t = this.tok;
    if (t.type === "op" && ["+", "-", "~"].includes(t.value)) { this.pos += 1; return { type: "Unary", op: t.value, arg: this._factor(), line: t.line }; }
    return this._power();
  }
  _power() { const base = this._trailer(); if (this._eat("op", "**")) return { type: "BinOp", op: "**", left: base, right: this._factor(), line: base.line }; return base; }

  _trailer() {
    let node = this._atom();
    for (;;) {
      const t = this.tok;
      if (this._eat("op", "(")) {
        const args = [], kwargs = [];
        while (!this._isOp(")")) {
          if (this._eat("op", "*")) args.push({ star: true, value: this._expr() });
          else if (this._eat("op", "**")) kwargs.push({ star: true, value: this._expr() });
          else if (this.tok.type === "name" && this.tokens[this.pos + 1]?.value === "=" && this.tokens[this.pos + 1]?.type === "op") { const name = this.tok.value; this.pos += 2; kwargs.push({ name, value: this._expr() }); }
          else {
            const value = this._expr();
            if (this._isKw("for")) { args.push({ value: this._comprehension(value, "gen") }); } else args.push({ value });
          }
          if (!this._eat("op", ",")) break;
        }
        this._expect("op", ")", "ожидается «)»");
        node = { type: "Call", func: node, args, kwargs, line: t.line };
      } else if (this._eat("op", "[")) {
        let index = this._slice();
        if (this._isOp(",")) { const items = [index]; while (this._eat("op", ",")) { if (this._isOp("]")) break; items.push(this._slice()); } index = { type: "Tuple", items, line: t.line }; }
        this._expect("op", "]", "ожидается «]»");
        node = { type: "Index", obj: node, index, line: t.line };
      } else if (this._eat("op", ".")) node = { type: "Attr", obj: node, name: this._expect("name").value, line: t.line };
      else return node;
    }
  }

  _slice() {
    const t = this.tok; let lo = null, hi = null, step = null;
    if (!this._isOp(":")) { lo = this._expr(); if (!this._isOp(":")) return lo; }
    this._expect("op", ":");
    if (!this._isOp("]") && !this._isOp(":") && !this._isOp(",")) hi = this._expr();
    if (this._eat("op", ":") && !this._isOp("]")) step = this._expr();
    return { type: "Slice", lo, hi, step, line: t.line };
  }

  _comprehension(elt, kind, valueExpr) {
    const clauses = [];
    while (this._eatKw("for")) {
      const target = this._targetList(); this._expect("name", "in");
      const iter = this._orExpr(); const conds = [];
      while (this._eatKw("if")) conds.push(this._orExpr());
      clauses.push({ target, iter, conds });
    }
    return { type: "Comp", kind, elt, valueExpr, clauses, line: elt.line };
  }

  _atom() {
    const t = this.tok;
    switch (t.type) {
      case "number": this.pos += 1; return { type: "Num", value: t.value, isFloat: t.isFloat, line: t.line };
      case "string": { this.pos += 1; let value = t.value; while (this._is("string")) value += this._eat("string").value; return { type: "Str", value, line: t.line }; }
      case "fstring": this.pos += 1; return this._fstring(t);
      case "name":
        if (t.value === "True" || t.value === "False" || t.value === "None") { this.pos += 1; return { type: "Const", value: t.value === "None" ? null : t.value === "True", line: t.line }; }
        if (KEYWORDS.has(t.value) && !["print"].includes(t.value)) this._fail(`неожиданное слово «${t.value}»`);
        this.pos += 1; return { type: "Name", name: t.value, line: t.line };
      case "op":
        if (t.value === "(") {
          this.pos += 1;
          if (this._eat("op", ")")) return { type: "Tuple", items: [], line: t.line };
          const first = this._expr();
          if (this._isKw("for")) { const comp = this._comprehension(first, "gen"); this._expect("op", ")"); return comp; }
          if (this._isOp(",")) { const items = [first]; while (this._eat("op", ",")) { if (this._isOp(")")) break; items.push(this._expr()); } this._expect("op", ")"); return { type: "Tuple", items, line: t.line }; }
          this._expect("op", ")", "ожидается «)»"); return first;
        }
        if (t.value === "[") {
          this.pos += 1; const items = [];
          if (this._eat("op", "]")) return { type: "List", items, line: t.line };
          const first = this._expr();
          if (this._isKw("for")) { const comp = this._comprehension(first, "list"); this._expect("op", "]"); return comp; }
          items.push(first);
          while (this._eat("op", ",")) { if (this._isOp("]")) break; items.push(this._expr()); }
          this._expect("op", "]", "ожидается «]»"); return { type: "List", items, line: t.line };
        }
        if (t.value === "{") {
          this.pos += 1; const pairs = [];
          if (this._eat("op", "}")) return { type: "Dict", pairs, line: t.line };
          const key = this._expr();
          if (this._eat("op", ":")) {
            const value = this._expr();
            if (this._isKw("for")) { const comp = this._comprehension(key, "dict", value); this._expect("op", "}"); return comp; }
            pairs.push([key, value]);
            while (this._eat("op", ",")) { if (this._isOp("}")) break; const k = this._expr(); this._expect("op", ":"); pairs.push([k, this._expr()]); }
            this._expect("op", "}"); return { type: "Dict", pairs, line: t.line };
          }
          const items = [key]; while (this._eat("op", ",")) { if (this._isOp("}")) break; items.push(this._expr()); }
          this._expect("op", "}"); return { type: "SetLit", items, line: t.line };
        }
        break;
      default: break;
    }
    return this._fail(t.type === "newline" ? "неожиданный конец строки" : `неожиданный символ «${t.value ?? t.type}»`);
  }

  _fstring(token) {
    const parts = []; const text = token.value; let literal = "", i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === "{" && text[i + 1] === "{") { literal += "{"; i += 2; continue; }
      if (c === "}" && text[i + 1] === "}") { literal += "}"; i += 2; continue; }
      if (c === "{") {
        let depth = 1, j = i + 1;
        while (j < text.length && depth) { if (text[j] === "{") depth += 1; else if (text[j] === "}") depth -= 1; j += 1; }
        if (depth) this._fail("в f-строке не закрыта «{»");
        let inner = text.slice(i + 1, j - 1), spec = "", conv = "";
        const colon = inner.search(/:(?![^\[(]*[\])])/);
        if (colon >= 0) { spec = inner.slice(colon + 1); inner = inner.slice(0, colon); }
        const bang = inner.match(/!([rsa])$/); if (bang) { conv = bang[1]; inner = inner.slice(0, -2); }
        if (literal) { parts.push(literal); literal = ""; }
        const sub = new PythonParser(inner.trim()); sub.tokens.forEach((x) => { x.line = token.line; });
        parts.push({ expr: sub._exprList(), spec, conv });
        i = j; continue;
      }
      literal += c; i += 1;
    }
    if (literal) parts.push(literal);
    return { type: "FStr", parts, line: token.line };
  }
}

export function parsePython(source) { return new PythonParser(source).parse(); }
