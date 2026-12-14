import { tokenize } from "./Lexer.js";

const TYPE_WORDS = new Set([
  "int", "long", "float", "double", "bool", "boolean", "string", "String", "let", "var", "byte", "word", "char", "short",
  "uint8_t", "uint16_t", "uint32_t", "int8_t", "int16_t", "int32_t", "size_t", "unsigned"
]);
const VARIABLE_TYPES = TYPE_WORDS;
const COMPOUND = new Set(["+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]);
// Приоритеты как в C: чем больше число, тем теснее связывание.
const PRECEDENCE = Object.freeze({
  "=": 1, "+=": 1, "-=": 1, "*=": 1, "/=": 1, "%=": 1, "&=": 1, "|=": 1, "^=": 1, "<<=": 1, ">>=": 1,
  "||": 2, "&&": 3, "|": 4, "^": 5, "&": 6,
  "==": 7, "!=": 7,
  "<": 8, "<=": 8, ">": 8, ">=": 8,
  "<<": 9, ">>": 9,
  "+": 10, "-": 10,
  "*": 11, "/": 11, "%": 11
});

/** Рекурсивный парсер подмножества C/Arduino без eval и генерации JS-кода.
 *  Поддерживает: переменные и массивы, функции с аргументами и return, if/else, for, while, do-while, break/continue,
 *  арифметику, битовые операции, составные присваивания и ++/--. */
export class Parser {
  constructor(source) {
    this.tokens = tokenize(source);
    this.current = 0;
  }

  parse() {
    const globals = [];
    const functions = new Map();

    while (!this._isAtEnd()) {
      if (this._isFunctionDeclaration()) {
        this._addFunction(functions, this._parseFunction());
      } else if (this._isVariableDeclaration()) {
        globals.push(this._parseVariableDeclaration(true));
      } else {
        this._error("На верхнем уровне ожидается объявление переменной или функции");
      }
    }

    if (!functions.has("setup")) throw new Error("Не найдена обязательная функция setup() {}.");
    if (!functions.has("loop")) throw new Error("Не найдена обязательная функция loop() {}.");
    return { globals, functions };
  }

  _isFunctionDeclaration() {
    const save = this.current;
    try {
      if (this._checkIdentifier("setup") || this._checkIdentifier("loop")) return this.tokens[this.current + 1]?.value === "(";
      if (!(this._checkIdentifier("void") || this._isVariableDeclaration())) return false;
      this._advance();
      while (this._checkIdentifierIn(TYPE_WORDS) || this._checkIdentifier("const")) this._advance();
      return this._peek().type === "identifier" && this.tokens[this.current + 1]?.value === "(";
    } finally { this.current = save; }
  }

  _addFunction(functions, fn) {
    if (functions.has(fn.name)) this._errorAt(fn.token, `Функция ${fn.name}() объявлена дважды`);
    if ((fn.name === "setup" || fn.name === "loop") && fn.params.length) this._errorAt(fn.token, "setup() и loop() не принимают аргументы");
    functions.set(fn.name, fn);
  }

  _parseFunction() {
    let returnType = "void";
    if (!this._checkIdentifier("setup") && !this._checkIdentifier("loop")) {
      returnType = this._advance().value;
      while (this._checkIdentifierIn(TYPE_WORDS)) returnType += ` ${this._advance().value}`;
    }
    const nameToken = this._consumeType("identifier", "Ожидается имя функции");
    this._consumeValue("(", "После имени функции ожидается «(»");
    const params = [];
    if (!this._checkValue(")")) {
      do {
        if (this._checkIdentifier("void") && this.tokens[this.current + 1]?.value === ")") { this._advance(); break; }
        this._matchIdentifier("const");
        let type = "var";
        if (this._checkIdentifierIn(TYPE_WORDS)) { type = this._advance().value; while (this._checkIdentifierIn(TYPE_WORDS)) type += ` ${this._advance().value}`; }
        const paramName = this._consumeType("identifier", "Ожидается имя параметра");
        let isArray = false;
        if (this._matchValue("[")) { this._consumeValue("]", "Ожидается «]»"); isArray = true; }
        params.push({ name: paramName.value, type, isArray });
      } while (this._matchValue(","));
    }
    this._consumeValue(")", "Ожидается «)» после параметров");
    const body = this._parseBlock();
    return { type: "FunctionDeclaration", name: nameToken.value, returnType, params, body, token: nameToken };
  }

  _parseBlock() {
    this._consumeValue("{", "Ожидается блок «{ ... }»");
    const body = [];
    while (!this._checkValue("}") && !this._isAtEnd()) body.push(this._parseStatement());
    this._consumeValue("}", "Не найден закрывающий символ «}»");
    return body;
  }

  _parseStatement() {
    if (this._checkValue("{")) return { type: "BlockStatement", body: this._parseBlock(), token: this._previous() };
    if (this._checkIdentifier("if")) return this._parseIfStatement();
    if (this._checkIdentifier("while")) return this._parseWhile();
    if (this._checkIdentifier("do")) return this._parseDoWhile();
    if (this._checkIdentifier("for")) return this._parseFor();
    if (this._checkIdentifier("break")) { const token = this._advance(); this._consumeValue(";", "После break ожидается «;»"); return { type: "BreakStatement", token }; }
    if (this._checkIdentifier("continue")) { const token = this._advance(); this._consumeValue(";", "После continue ожидается «;»"); return { type: "ContinueStatement", token }; }
    if (this._checkIdentifier("return")) {
      const token = this._advance();
      let argument = null;
      if (!this._checkValue(";")) argument = this._parseExpression();
      this._consumeValue(";", "После return ожидается «;»");
      return { type: "ReturnStatement", argument, token };
    }
    if (this._isVariableDeclaration()) return this._parseVariableDeclaration(true);
    if (this._matchValue(";")) return { type: "EmptyStatement", token: this._previous() };

    const token = this._peek();
    const expression = this._parseExpression();
    this._consumeValue(";", "После команды ожидается «;»");
    return { type: "ExpressionStatement", expression, token };
  }

  _parseIfStatement() {
    const token = this._advance();
    this._consumeValue("(", "После if ожидается «(»");
    const test = this._parseExpression();
    this._consumeValue(")", "После условия if ожидается «)»");
    const consequent = this._parseStatement();
    let alternate = null;
    if (this._matchIdentifier("else")) alternate = this._parseStatement();
    return { type: "IfStatement", test, consequent, alternate, token };
  }

  _parseWhile() {
    const token = this._advance();
    this._consumeValue("(", "После while ожидается «(»");
    const test = this._parseExpression();
    this._consumeValue(")", "После условия while ожидается «)»");
    return { type: "WhileStatement", test, body: this._parseStatement(), token };
  }

  _parseDoWhile() {
    const token = this._advance();
    const body = this._parseStatement();
    if (!this._matchIdentifier("while")) this._error("После тела do ожидается while");
    this._consumeValue("(", "После while ожидается «(»");
    const test = this._parseExpression();
    this._consumeValue(")", "После условия while ожидается «)»");
    this._consumeValue(";", "После do…while ожидается «;»");
    return { type: "DoWhileStatement", test, body, token };
  }

  _parseFor() {
    const token = this._advance();
    this._consumeValue("(", "После for ожидается «(»");
    let init = null;
    if (this._matchValue(";")) init = null;
    else if (this._isVariableDeclaration()) init = this._parseVariableDeclaration(true);
    else { const t = this._peek(); init = { type: "ExpressionStatement", expression: this._parseExpression(), token: t }; this._consumeValue(";", "В for ожидается «;»"); }
    const test = this._checkValue(";") ? null : this._parseExpression();
    this._consumeValue(";", "В for ожидается «;»");
    const update = this._checkValue(")") ? null : this._parseExpression();
    this._consumeValue(")", "В for ожидается «)»");
    return { type: "ForStatement", init, test, update, body: this._parseStatement(), token };
  }

  _isVariableDeclaration() {
    if (this._checkIdentifier("const") || this._checkIdentifier("static") || this._checkIdentifier("volatile")) return true;
    if (!this._checkIdentifierIn(VARIABLE_TYPES)) return false;
    // «int x», «byte table[]», но не вызов функции с именем типа.
    const next = this.tokens[this.current + 1];
    return next?.type === "identifier" || this._checkIdentifier("unsigned") || (next?.value === "*" && this.tokens[this.current + 2]?.type === "identifier");
  }

  _parseVariableDeclaration(consumeSemicolon) {
    const token = this._peek();
    let isConst = false;
    while (this._checkIdentifier("const") || this._checkIdentifier("static") || this._checkIdentifier("volatile")) {
      if (this._advance().value === "const") isConst = true;
    }
    let dataType = "var";
    if (this._checkIdentifierIn(VARIABLE_TYPES)) {
      dataType = this._advance().value;
      while (this._checkIdentifierIn(VARIABLE_TYPES)) dataType += ` ${this._advance().value}`;
      while (this._checkValue("*") && this.tokens[this.current + 1]?.type === "identifier") this._advance(); // char* name
    } else if (isConst) this._error("После const ожидается тип переменной, например int");

    const declarations = [];
    do {
      const nameToken = this._consumeType("identifier", "Ожидается имя переменной");
      let arraySize = null, isArray = false;
      if (this._matchValue("[")) {
        isArray = true;
        if (!this._checkValue("]")) arraySize = this._parseExpression();
        this._consumeValue("]", "Ожидается «]»");
      }
      let initializer = null;
      if (this._matchValue("=")) {
        if (isArray && this._checkValue("{")) initializer = this._parseArrayLiteral();
        else initializer = this._parseExpression(2);
      }
      declarations.push({ type: "VariableDeclaration", name: nameToken.value, dataType, constant: isConst, isArray, arraySize, initializer, token });
    } while (this._matchValue(","));
    if (consumeSemicolon) this._consumeValue(";", "После объявления переменной ожидается «;»");
    return declarations.length === 1 ? declarations[0] : { type: "DeclarationList", declarations, token };
  }

  _parseArrayLiteral() {
    const token = this._consumeValue("{", "Ожидается «{»");
    const elements = [];
    if (!this._checkValue("}")) {
      do { if (this._checkValue("}")) break; elements.push(this._parseExpression(2)); } while (this._matchValue(","));
    }
    this._consumeValue("}", "Ожидается «}» в конце списка значений");
    return { type: "ArrayLiteral", elements, token };
  }

  _parseExpression(minPrecedence = 1) {
    let left = this._parseUnary();

    while (true) {
      const operator = this._peek().value;
      const precedence = this._peek().type === "operator" ? (PRECEDENCE[operator] || 0) : 0;
      if (precedence < minPrecedence || precedence === 0) break;
      const token = this._advance();
      const assignment = operator === "=" || COMPOUND.has(operator);
      const right = this._parseExpression(precedence + (assignment ? 0 : 1));

      if (assignment) {
        if (left.type !== "Identifier" && left.type !== "IndexExpression") this._errorAt(token, "Слева от «=» должно находиться имя переменной или элемент массива");
        const value = operator === "=" ? right
          : { type: "BinaryExpression", operator: operator.slice(0, -1), left, right, token };
        left = left.type === "Identifier"
          ? { type: "AssignmentExpression", name: left.name, value, token }
          : { type: "IndexAssignment", name: left.name, index: left.index, value, token };
      } else {
        left = { type: "BinaryExpression", operator, left, right, token };
      }
    }
    if (minPrecedence <= 2 && this._checkValue("?") && this._peek().type === "punctuation") {
      const token = this._advance();
      const consequent = this._parseExpression(2);
      this._consumeValue(":", "В выражении «условие ? a : b» не найден «:»");
      const alternate = this._parseExpression(2);
      left = { type: "ConditionalExpression", test: left, consequent, alternate, token };
    }
    return left;
  }

  _parseUnary() {
    if (this._matchValue("!", "+", "-", "~")) {
      const token = this._previous();
      return { type: "UnaryExpression", operator: token.value, argument: this._parseUnary(), token };
    }
    if (this._matchValue("++", "--")) {
      const token = this._previous();
      const target = this._parseUnary();
      if (target.type !== "Identifier") this._errorAt(token, "++/-- применяется к переменной");
      return { type: "UpdateExpression", name: target.name, operator: token.value, prefix: true, token };
    }
    const primary = this._parsePrimary();
    if (primary.type === "Identifier" && this._matchValue("++", "--")) {
      const token = this._previous();
      return { type: "UpdateExpression", name: primary.name, operator: token.value, prefix: false, token };
    }
    return primary;
  }

  _parsePrimary() {
    if (this._matchType("number") || this._matchType("string")) return { type: "Literal", value: this._previous().value, token: this._previous() };
    if (this._matchValue("(")) {
      // приведение типа вида (int)x / (byte)x игнорируем
      if (this._checkIdentifierIn(TYPE_WORDS) && this.tokens[this.current + 1]?.value === ")") {
        const castType = this._advance().value; this._advance();
        return { type: "CastExpression", castType, argument: this._parseUnary(), token: this._previous() };
      }
      const expression = this._parseExpression();
      this._consumeValue(")", "Ожидается закрывающая скобка «)»");
      return expression;
    }
    if (this._matchType("identifier")) {
      const token = this._previous();
      let name = token.value;
      while (this._checkValue(".") && this.tokens[this.current + 1]?.type === "identifier") { this._advance(); name += `.${this._advance().value}`; } // Serial.println
      if (this._matchValue("(")) {
        const args = [];
        if (!this._checkValue(")")) {
          do { args.push(this._parseExpression(2)); } while (this._matchValue(","));
        }
        this._consumeValue(")", "Ожидается «)» после аргументов команды");
        return { type: "CallExpression", name, arguments: args, token };
      }
      if (this._matchValue("[")) {
        const index = this._parseExpression();
        this._consumeValue("]", "Ожидается «]»");
        return { type: "IndexExpression", name, index, token };
      }
      if (name === "true") return { type: "Literal", value: true, token };
      if (name === "false") return { type: "Literal", value: false, token };
      return { type: "Identifier", name, token };
    }
    this._error("Ожидается число, имя переменной, команда или выражение в скобках");
  }

  _matchValue(...values) {
    if (!values.some((value) => this._checkValue(value))) return false;
    this._advance();
    return true;
  }

  _matchIdentifier(value) {
    if (!this._checkIdentifier(value)) return false;
    this._advance();
    return true;
  }

  _matchType(type) {
    if (this._peek().type !== type) return false;
    this._advance();
    return true;
  }

  _checkValue(value) { return this._peek().type !== "string" && this._peek().value === value; }
  _checkIdentifier(value) { return this._peek().type === "identifier" && this._peek().value === value; }
  _checkIdentifierIn(values) { return this._peek().type === "identifier" && values.has(this._peek().value); }
  _isAtEnd() { return this._peek().type === "eof"; }
  _peek() { return this.tokens[this.current]; }
  _previous() { return this.tokens[this.current - 1]; }
  _advance() { if (!this._isAtEnd()) this.current += 1; return this._previous(); }

  _consumeValue(value, message) {
    if (this._checkValue(value)) return this._advance();
    this._error(message);
  }

  _consumeType(type, message) {
    if (this._peek().type === type) return this._advance();
    this._error(message);
  }

  _error(message) { this._errorAt(this._peek(), message); }

  _errorAt(token, message) {
    throw new Error(`${message} (строка ${token?.line || 1}, столбец ${token?.column || 1}).`);
  }
}

/** Препроцессор: #include/#pragma/#if… убираются, #define NAME значение подставляется. Нумерация строк сохраняется. */
export function preprocess(source) {
  const defines = new Map();
  const lines = String(source ?? "").split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("#")) return line;
    const define = trimmed.match(/^#\s*define\s+([A-Za-z_]\w*)(\()?\s*(.*)$/);
    if (define) {
      if (define[2]) throw new Error(`Макросы с параметрами (#define ${define[1]}(...)) не поддерживаются — используйте функцию (строка).`);
      defines.set(define[1], define[3].replace(/\/\/.*$/, "").trim() || "1");
    }
    return ""; // #include, #pragma, #ifdef… и сами #define
  });
  if (!defines.size) return lines.join("\n");
  const pattern = new RegExp(`\\b(${[...defines.keys()].join("|")})\\b`, "g");
  // подставляем только вне строк и комментариев
  return lines.join("\n").replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\/)|\b[A-Za-z_]\w*\b/g, (match, literal) => (literal ? match : defines.has(match) ? `(${defines.get(match)})` : match));
}

export function parseFirmware(source) {
  return new Parser(preprocess(source)).parse();
}
