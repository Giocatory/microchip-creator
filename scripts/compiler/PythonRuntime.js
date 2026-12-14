/** Значения и операции времени выполнения подмножества Python. */
export class PyFloat { constructor(v) { this.v = v; } }
export class PyTuple extends Array {}
export class PyDict extends Map {}
export class PySet extends Set {}
export class PyRange {
  constructor(start, stop, step) { this.start = start; this.stop = stop; this.step = step; }
  get length() { return Math.max(0, Math.ceil((this.stop - this.start) / this.step)); }
  *[Symbol.iterator]() { for (let value = this.start; this.step > 0 ? value < this.stop : value > this.stop; value += this.step) yield value; }
}
export class PyModule { constructor(name, attrs) { this.name = name; this.attrs = attrs; } }
export class PyNative { constructor(typeName, spec = {}) { Object.assign(this, { typeName, methods: {}, props: {}, setters: {}, ...spec }); } }
export class PyClass { constructor(name, bases, attrs) { this.name = name; this.bases = bases; this.attrs = attrs; } }
export class PyInstance { constructor(cls) { this.cls = cls; this.attrs = new Map(); } }
export class PyFunction { constructor(name, params, body, env, isLambda = false) { Object.assign(this, { name, params, body, env, isLambda }); } }
export class PyBound { constructor(fn, self) { this.fn = fn; this.self = self; } }
export class PyExcClass { constructor(name) { this.name = name; } }
export class PyExit extends Error {}

export const EXCEPTION_PARENTS = {
  BaseException: null, Exception: "BaseException", SystemExit: "BaseException", KeyboardInterrupt: "BaseException", ArithmeticError: "Exception", ZeroDivisionError: "ArithmeticError", OverflowError: "ArithmeticError",
  LookupError: "Exception", IndexError: "LookupError", KeyError: "LookupError", ValueError: "Exception", TypeError: "Exception", NameError: "Exception", AttributeError: "Exception", RuntimeError: "Exception",
  NotImplementedError: "RuntimeError", OSError: "Exception", ImportError: "Exception", StopIteration: "Exception", AssertionError: "Exception", MemoryError: "Exception", TimeoutError: "OSError", SyntaxError: "Exception"
};

export class PyError extends Error {
  constructor(type, message, instance = null) { super(`${type}: ${message}`); this.pyType = type; this.pyMessage = String(message); this.instance = instance; }
  get chain() {
    const names = [];
    if (this.instance) for (let cls = this.instance.cls; cls; cls = cls.bases[0] instanceof PyClass ? cls.bases[0] : null) { names.push(cls.name); if (!(cls.bases[0] instanceof PyClass)) { let base = cls.bases[0]?.name; while (base) { names.push(base); base = EXCEPTION_PARENTS[base]; } } }
    else { let name = this.pyType; while (name) { names.push(name); name = EXCEPTION_PARENTS[name]; } }
    return names;
  }
}

export const isFloat = (x) => x instanceof PyFloat;
export const isNum = (x) => typeof x === "number" || typeof x === "boolean" || x instanceof PyFloat;
export const num = (x) => (x instanceof PyFloat ? x.v : typeof x === "boolean" ? Number(x) : x);
export const mk = (value, float) => (float ? new PyFloat(value) : value);

export function typeName(x) {
  if (x === null || x === undefined) return "NoneType";
  if (typeof x === "boolean") return "bool";
  if (typeof x === "number") return "int";
  if (x instanceof PyFloat) return "float";
  if (typeof x === "string") return "str";
  if (x instanceof PyTuple) return "tuple";
  if (Array.isArray(x)) return "list";
  if (x instanceof PyDict) return "dict";
  if (x instanceof PySet) return "set";
  if (x instanceof PyInstance) return x.cls.name;
  if (x instanceof PyNative) return x.typeName;
  if (x instanceof PyRange) return "range";
  if (x instanceof PyFunction || x instanceof PyBound || typeof x === "function") return "function";
  if (x instanceof PyModule) return "module";
  return "object";
}

export function truthy(x) {
  if (x === null || x === undefined) return false;
  if (typeof x === "boolean") return x;
  if (typeof x === "number") return x !== 0;
  if (typeof x === "string") return x.length > 0;
  if (x instanceof PyFloat) return x.v !== 0;
  if (Array.isArray(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (x instanceof PyRange) return x.length > 0;
  return true;
}

export function fmtFloat(v) {
  if (Number.isNaN(v)) return "nan";
  if (!Number.isFinite(v)) return v > 0 ? "inf" : "-inf";
  if (Number.isInteger(v) && Math.abs(v) < 1e16) return `${v}.0`;
  const text = String(v);
  return /e/.test(text) ? text.replace(/e\+?(-?)(\d)$/, "e$1" + "0$2").replace("e0-", "e-0") : text;
}

export function repr(x) {
  if (typeof x === "string") return `'${x.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n")}'`;
  if (x === null || x === undefined) return "None";
  if (x instanceof PyTuple) return x.length === 1 ? `(${repr(x[0])},)` : `(${x.map(repr).join(", ")})`;
  if (Array.isArray(x)) return `[${x.map(repr).join(", ")}]`;
  if (x instanceof PyDict) return `{${[...x].map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(", ")}}`;
  if (x instanceof PySet) return x.size ? `{${[...x].map(repr).join(", ")}}` : "set()";
  return str(x);
}

export function str(x) {
  if (x === null || x === undefined) return "None";
  if (typeof x === "boolean") return x ? "True" : "False";
  if (typeof x === "number") return String(x);
  if (x instanceof PyFloat) return fmtFloat(x.v);
  if (typeof x === "string") return x;
  if (Array.isArray(x) || x instanceof Map || x instanceof Set) return repr(x);
  if (x instanceof PyRange) return `range(${x.start}, ${x.stop}${x.step !== 1 ? `, ${x.step}` : ""})`;
  if (x instanceof PyNative) return x.str ? x.str() : `<${x.typeName} object>`;
  if (x instanceof PyInstance) return x.strHook ? x.strHook() : `<${x.cls.name} object>`;
  if (x instanceof PyFunction) return `<function ${x.name}>`;
  if (x instanceof PyModule) return `<module '${x.name}'>`;
  if (x instanceof PyError) return x.pyMessage;
  return String(x);
}

export function eq(a, b) {
  if (isNum(a) && isNum(b)) return num(a) === num(b);
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a === null || b === null || a === undefined || b === undefined) return (a ?? null) === (b ?? null);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => eq(v, b[i]));
  if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([k, v]) => b.has(k) && eq(v, b.get(k)));
  return a === b;
}

export function lt(a, b) {
  if (isNum(a) && isNum(b)) return num(a) < num(b);
  if (typeof a === "string" && typeof b === "string") return a < b;
  if (Array.isArray(a) && Array.isArray(b)) { for (let i = 0; i < Math.min(a.length, b.length); i++) { if (lt(a[i], b[i])) return true; if (lt(b[i], a[i])) return false; } return a.length < b.length; }
  throw new PyError("TypeError", `'<' не поддерживается между '${typeName(a)}' и '${typeName(b)}'`);
}

export function contains(container, item) {
  if (typeof container === "string") return container.includes(String(item));
  if (container instanceof Map || container instanceof Set) return container.has(item);
  if (container instanceof PyRange) { for (const v of container) if (v === item) return true; return false; }
  if (Array.isArray(container)) return container.some((v) => eq(v, item));
  throw new PyError("TypeError", `аргумент типа '${typeName(container)}' не является итерируемым`);
}

export function toIterable(x) {
  if (typeof x === "string") return [...x];
  if (Array.isArray(x) || x instanceof PyRange) return x;
  if (x instanceof Map) return [...x.keys()];
  if (x instanceof Set) return [...x];
  throw new PyError("TypeError", `объект типа '${typeName(x)}' не является итерируемым`);
}

export function formatSpec(value, spec) {
  if (!spec) return str(value);
  const m = spec.match(/^(?:(.)?([<>^=]))?([+\- ]?)(0?)(\d*)(,?)(?:\.(\d+))?([bdfFxXeEgs%]?)$/);
  if (!m) throw new PyError("ValueError", `неверный формат «${spec}»`);
  const [, fill, align, sign, zero, width, comma, precision, type] = m;
  let text;
  const n = isNum(value) ? num(value) : null;
  switch (type) {
    case "f": case "F": text = n.toFixed(precision === undefined ? 6 : Number(precision)); break;
    case "d": text = String(Math.trunc(n)); break;
    case "x": text = Math.trunc(n).toString(16); break;
    case "X": text = Math.trunc(n).toString(16).toUpperCase(); break;
    case "b": text = Math.trunc(n).toString(2); break;
    case "e": case "E": text = n.toExponential(precision === undefined ? 6 : Number(precision)).replace(/e([+-])(\d)$/, "e$10$2"); if (type === "E") text = text.toUpperCase(); break;
    case "g": text = String(Number(n.toPrecision(precision === undefined ? 6 : Number(precision)))); break;
    case "%": text = `${(n * 100).toFixed(precision === undefined ? 6 : Number(precision))}%`; break;
    default: text = precision !== undefined && n !== null && !Number.isInteger(n) ? n.toFixed(Number(precision)) : precision !== undefined && typeof value === "string" ? value.slice(0, Number(precision)) : str(value);
  }
  if (comma) text = text.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (sign === "+" && n !== null && n >= 0) text = `+${text}`;
  const w = Number(width) || 0;
  if (text.length < w) {
    const pad = fill ?? (zero ? "0" : " ");
    const mode = align ?? (zero ? "=" : n !== null ? ">" : "<");
    const gap = w - text.length;
    if (mode === "<") text += pad.repeat(gap);
    else if (mode === "^") text = pad.repeat(Math.floor(gap / 2)) + text + pad.repeat(Math.ceil(gap / 2));
    else if (mode === "=" && /^[+-]/.test(text)) text = text[0] + pad.repeat(gap) + text.slice(1);
    else text = pad.repeat(gap) + text;
  }
  return text;
}

function percentFormat(template, arg) {
  const args = arg instanceof PyTuple ? [...arg] : [arg]; let index = 0;
  return template.replace(/%([-+ 0]*)(\d*)(?:\.(\d+))?([sdifrxXc%])/g, (match, flags, width, precision, type) => {
    if (type === "%") return "%";
    const value = args[index++];
    let text = type === "s" ? str(value) : type === "r" ? repr(value) : type === "x" ? Math.trunc(num(value)).toString(16) : type === "X" ? Math.trunc(num(value)).toString(16).toUpperCase() : type === "c" ? String(value) : type === "f" ? num(value).toFixed(precision === undefined ? 6 : Number(precision)) : String(Math.trunc(num(value)));
    if (width) text = flags.includes("-") ? text.padEnd(Number(width)) : text.padStart(Number(width), flags.includes("0") ? "0" : " ");
    return text;
  });
}

export function binary(op, a, b) {
  if (op === "+") {
    if (typeof a === "string" && typeof b === "string") return a + b;
    if (a instanceof PyTuple && b instanceof PyTuple) return PyTuple.from([...a, ...b]);
    if (Array.isArray(a) && Array.isArray(b) && !(a instanceof PyTuple) && !(b instanceof PyTuple)) return [...a, ...b];
  }
  if (op === "*") {
    const rep = (seq, count) => { const n = Math.max(0, Math.trunc(num(count))); return typeof seq === "string" ? seq.repeat(n) : seq instanceof PyTuple ? PyTuple.from(Array.from({ length: n }, () => [...seq]).flat()) : Array.from({ length: n }, () => [...seq]).flat(); };
    if ((typeof a === "string" || Array.isArray(a)) && isNum(b)) return rep(a, b);
    if ((typeof b === "string" || Array.isArray(b)) && isNum(a)) return rep(b, a);
  }
  if (op === "%" && typeof a === "string") return percentFormat(a, b);
  if (!isNum(a) || !isNum(b)) throw new PyError("TypeError", `неподдерживаемые типы для ${op}: '${typeName(a)}' и '${typeName(b)}'`);
  const x = num(a), y = num(b), f = isFloat(a) || isFloat(b);
  switch (op) {
    case "+": return mk(x + y, f);
    case "-": return mk(x - y, f);
    case "*": return mk(x * y, f);
    case "/": if (y === 0) throw new PyError("ZeroDivisionError", "деление на ноль"); return new PyFloat(x / y);
    case "//": if (y === 0) throw new PyError("ZeroDivisionError", "деление на ноль"); return mk(Math.floor(x / y), f);
    case "%": if (y === 0) throw new PyError("ZeroDivisionError", "деление на ноль"); return mk(((x % y) + y) % y, f);
    case "**": return mk(x ** y, f || y < 0);
    case "&": return x & y;
    case "|": return x | y;
    case "^": return x ^ y;
    case "<<": return x * 2 ** y;
    case ">>": return Math.floor(x / 2 ** y);
    default: throw new PyError("TypeError", `неизвестный оператор ${op}`);
  }
}
