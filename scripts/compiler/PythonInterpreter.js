import { parsePython } from "./PythonParser.js";
import { getBoard } from "../../data/boards.js";
import { createModule } from "./PythonModules.js";
import {
  PyFloat, PyTuple, PyDict, PySet, PyRange, PyModule, PyNative, PyClass, PyInstance, PyFunction, PyBound, PyExcClass, PyExit, PyError, EXCEPTION_PARENTS,
  isFloat, isNum, num, mk, typeName, truthy, repr, str, eq, lt, contains, toIterable, formatSpec, binary
} from "./PythonRuntime.js";

export function compilePython(source) { return parsePython(source); }

class Env {
  constructor(parent = null, moduleEnv = null) { this.vars = new Map(); this.parent = parent; this.module = moduleEnv || this; this.globalNames = new Set(); this.nonlocalNames = new Set(); }
  lookup(name) { for (let env = this; env; env = env.parent) if (env.vars.has(name)) return env; return null; }
}
const isGenerator = (r) => r && typeof r === "object" && typeof r.next === "function" && typeof r[Symbol.iterator] === "function" && !Array.isArray(r);

/** Интерпретатор подмножества Python 3 для MicroPython/Raspberry Pi. Интерфейс совместим с FirmwareInterpreter (используется MicrocontrollerVM). */
export class PythonInterpreter {
  constructor({ source, component, onDigitalWrite, onPinMode, readDigital, io = {} }) {
    this.source = String(source ?? "");
    this.program = parsePython(this.source);
    this.component = component;
    this.board = getBoard(component?.type) || getBoard("pi-4b");
    this.onDigitalWrite = onDigitalWrite; this.onPinMode = onPinMode; this.readDigital = readDigital; this.io = io;
    this.globals = new Env();
    this.modules = new Map();
    this.currentLine = 1;
    this.finished = false;
    this.callDepth = 0;
    this.rng = 123456789;
    this.builtins = this._createBuiltins();
  }

  // ---- интерфейс VM ----
  *_executeFunction(name) {
    if (name === "loop") { if (this.finished) yield { kind: "delay", milliseconds: 20 }; return; }
    try {
      yield* this._execBlock(this.program.body, this.globals);
    } catch (error) {
      if (error instanceof PyExit) { this.finished = true; return; }
      throw this._withLine(error);
    }
    this.finished = true;
  }

  runIsr(handler, maxSteps = 6000) {
    const generator = typeof handler === "function" ? handler() : this._callGen(handler, []);
    try {
      for (let step = 0; step < maxSteps; step += 1) if (generator.next().done) return;
    } catch (error) { throw this._withLine(error); }
    throw new Error("Обработчик прерывания выполняется слишком долго (зациклился?).");
  }

  getDebugVariables() {
    const out = {};
    for (const [name, value] of this.globals.vars) {
      if (value instanceof PyFunction || value instanceof PyModule || value instanceof PyClass || typeof value === "function" || value instanceof PyNative) continue;
      out[name] = value instanceof PyFloat ? value.v : typeof value === "number" || typeof value === "boolean" || typeof value === "string" ? value : repr(value);
    }
    return out;
  }

  _withLine(error) {
    if (error instanceof PyError) { const e = new Error(`${error.pyType}: ${error.pyMessage} (строка ${this.currentLine}).`); return e; }
    if (error instanceof Error && !/\(строка \d+\)/.test(error.message)) error.message += ` (строка ${this.currentLine}).`;
    return error;
  }

  *_callGen(fn, args, kwargs = {}) { return yield* this.call(fn, args, kwargs); }

  // ---- выполнение ----
  *_execBlock(statements, env) {
    for (const statement of statements) { const completion = yield* this._exec(statement, env); if (completion) return completion; }
    return undefined;
  }

  *_exec(node, env) {
    this.currentLine = node.line ?? this.currentLine;
    yield { kind: "instruction", line: this.currentLine };
    switch (node.type) {
      case "Pass": return undefined;
      case "Block": return yield* this._execBlock(node.body, env);
      case "ExprStmt": yield* this._ev(node.expr, env); return undefined;
      case "Assign": { const value = yield* this._ev(node.value, env); for (const target of node.targets) yield* this._assign(target, value, env); return undefined; }
      case "AugAssign": {
        const current = yield* this._ev(node.target, env);
        const rhs = yield* this._ev(node.value, env);
        const result = Array.isArray(current) && node.op === "+" && Array.isArray(rhs) && !(current instanceof PyTuple) ? (current.push(...toIterable(rhs)), current) : binary(node.op, current, rhs);
        yield* this._assign(node.target, result, env); return undefined;
      }
      case "If": return yield* this._execBlock(truthy(yield* this._ev(node.test, env)) ? node.body : node.orelse, env);
      case "While": {
        let broke = false;
        while (truthy(yield* this._ev(node.test, env))) {
          const completion = yield* this._execBlock(node.body, env);
          if (completion?.signal === "break") { broke = true; break; }
          if (completion?.signal === "return") return completion;
          yield { kind: "instruction", line: node.line };
        }
        if (!broke && node.orelse.length) return yield* this._execBlock(node.orelse, env);
        return undefined;
      }
      case "For": {
        const iterable = toIterable(yield* this._ev(node.iter, env)); let broke = false;
        for (const item of iterable) {
          yield* this._assign(node.target, item, env);
          const completion = yield* this._execBlock(node.body, env);
          if (completion?.signal === "break") { broke = true; break; }
          if (completion?.signal === "return") return completion;
          yield { kind: "instruction", line: node.line };
        }
        if (!broke && node.orelse.length) return yield* this._execBlock(node.orelse, env);
        return undefined;
      }
      case "Break": return { signal: "break" };
      case "Continue": return { signal: "continue" };
      case "Return": return { signal: "return", value: node.value ? yield* this._ev(node.value, env) : null };
      case "Global": for (const name of node.names) (node.kind === "nonlocal" ? env.nonlocalNames : env.globalNames).add(name); return undefined;
      case "FuncDef": this._set(env, node.name, new PyFunction(node.name, node.params, node.body, env)); return undefined;
      case "ClassDef": {
        const bases = []; for (const base of node.bases) bases.push(yield* this._ev(base, env));
        const classEnv = new Env(env, env.module);
        yield* this._execBlock(node.body, classEnv);
        this._set(env, node.name, new PyClass(node.name, bases, classEnv.vars)); return undefined;
      }
      case "Import": {
        for (const { name, asname } of node.names) {
          const module = this._import(name);
          if (asname) this._set(env, asname, module);
          else { const top = name.split(".")[0]; this._set(env, top, name.includes(".") ? this._import(top, name) : module); }
        }
        return undefined;
      }
      case "ImportFrom": {
        const module = this._import(node.module);
        for (const { name, asname } of node.names) {
          if (name === "*") { for (const [key, value] of Object.entries(module.attrs)) this._set(env, key, value); continue; }
          if (!(name in module.attrs)) throw new PyError("ImportError", `невозможно импортировать имя '${name}' из '${node.module}'`);
          this._set(env, asname || name, module.attrs[name]);
        }
        return undefined;
      }
      case "Raise": {
        if (!node.exc) throw new PyError("RuntimeError", "нет активного исключения для повторного вызова");
        let exc = yield* this._ev(node.exc, env);
        if (exc instanceof PyExcClass) exc = new PyError(exc.name, "");
        if (exc instanceof PyClass) exc = yield* this.call(exc, [], {});
        if (exc instanceof PyInstance) throw new PyError(exc.cls.name, exc.attrs.get("message") ?? str(exc.attrs.get("args") ?? ""), exc);
        throw exc;
      }
      case "Assert": if (!truthy(yield* this._ev(node.test, env))) throw new PyError("AssertionError", node.message ? str(yield* this._ev(node.message, env)) : ""); return undefined;
      case "Del": { const t = node.target; if (t.type === "Index") { const obj = yield* this._ev(t.obj, env), key = yield* this._ev(t.index, env); if (obj instanceof Map) obj.delete(key); else obj.splice(num(key) < 0 ? obj.length + num(key) : num(key), 1); } return undefined; }
      case "With": {
        for (const item of node.items) { const value = yield* this._ev(item.expr, env); if (item.name) this._set(env, item.name, value); }
        return yield* this._execBlock(node.body, env);
      }
      case "Try": return yield* this._execTry(node, env);
      default: throw new PyError("RuntimeError", `конструкция ${node.type} не поддерживается`);
    }
  }

  *_execTry(node, env) {
    let completion;
    try {
      try {
        completion = yield* this._execBlock(node.body, env);
        if (!completion && node.orelse.length) completion = yield* this._execBlock(node.orelse, env);
      } catch (raw) {
        if (raw instanceof PyExit) throw raw;
        const error = raw instanceof PyError ? raw : new PyError("RuntimeError", raw?.message ?? String(raw));
        let handled = false;
        for (const handler of node.handlers) {
          let matches = handler.type === null;
          if (!matches) {
            const typeValue = yield* this._ev(handler.type, env);
            const candidates = typeValue instanceof PyTuple ? typeValue : [typeValue];
            matches = candidates.some((c) => (c instanceof PyExcClass || c instanceof PyClass) && error.chain.includes(c.name));
          }
          if (matches) {
            if (handler.name) this._set(env, handler.name, error);
            handled = true;
            completion = yield* this._execBlock(handler.body, env);
            break;
          }
        }
        if (!handled) throw error;
      }
    } finally {
      if (node.finalbody.length) { const fin = yield* this._execBlock(node.finalbody, env); if (fin) completion = fin; }
    }
    return completion;
  }

  _set(env, name, value) {
    if (env.nonlocalNames.has(name)) {
      for (let scope = env.parent; scope; scope = scope.parent) if (scope.vars.has(name)) { scope.vars.set(name, value); return; }
    }
    (env.globalNames.has(name) ? env.module : env).vars.set(name, value);
  }

  *_assign(target, value, env) {
    switch (target.type) {
      case "Name": this._set(env, target.name, value); return;
      case "Attr": this.setAttr(yield* this._ev(target.obj, env), target.name, value); return;
      case "Index": {
        const obj = yield* this._ev(target.obj, env), key = yield* this._ev(target.index, env);
        if (obj instanceof Map) obj.set(key, value);
        else if (Array.isArray(obj) && !(obj instanceof PyTuple)) { let i = num(key); if (i < 0) i += obj.length; if (i < 0 || i >= obj.length) throw new PyError("IndexError", "индекс списка вне диапазона"); obj[i] = value; }
        else throw new PyError("TypeError", `'${typeName(obj)}' не поддерживает присваивание по индексу`);
        return;
      }
      case "Tuple": case "List": {
        const items = [...toIterable(value)];
        if (items.length !== target.items.length) throw new PyError("ValueError", `нужно распаковать ${target.items.length} значений, получено ${items.length}`);
        for (let i = 0; i < items.length; i++) yield* this._assign(target.items[i], items[i], env);
        return;
      }
      default: throw new PyError("SyntaxError", "недопустимая цель присваивания");
    }
  }

  // ---- выражения ----
  *_ev(node, env) {
    switch (node.type) {
      case "Num": return mk(node.value, node.isFloat);
      case "Str": return node.value;
      case "Const": return node.value;
      case "FStr": {
        let out = "";
        for (const part of node.parts) {
          if (typeof part === "string") { out += part; continue; }
          const value = yield* this._ev(part.expr, env);
          out += part.conv === "r" ? repr(value) : formatSpec(value, part.spec);
        }
        return out;
      }
      case "Name": {
        const scope = env.lookup(node.name);
        if (scope) return scope.vars.get(node.name);
        if (this.globals.vars.has(node.name)) return this.globals.vars.get(node.name);
        if (this.builtins.has(node.name)) return this.builtins.get(node.name);
        throw new PyError("NameError", `имя '${node.name}' не определено`);
      }
      case "List": { const out = []; for (const item of node.items) out.push(yield* this._ev(item, env)); return out; }
      case "Tuple": { const out = new PyTuple(); for (const item of node.items) out.push(yield* this._ev(item, env)); return out; }
      case "SetLit": { const out = new PySet(); for (const item of node.items) out.add(yield* this._ev(item, env)); return out; }
      case "Dict": { const out = new PyDict(); for (const [k, v] of node.pairs) out.set(yield* this._ev(k, env), yield* this._ev(v, env)); return out; }
      case "BinOp": return binary(node.op, yield* this._ev(node.left, env), yield* this._ev(node.right, env));
      case "BoolOp": { const left = yield* this._ev(node.left, env); return node.op === "and" ? (truthy(left) ? yield* this._ev(node.right, env) : left) : (truthy(left) ? left : yield* this._ev(node.right, env)); }
      case "Unary": {
        const value = yield* this._ev(node.arg, env);
        if (node.op === "not") return !truthy(value);
        if (!isNum(value)) throw new PyError("TypeError", `неверный операнд для унарного ${node.op}`);
        return node.op === "-" ? mk(-num(value), isFloat(value)) : node.op === "~" ? ~num(value) : value;
      }
      case "Compare": {
        let left = yield* this._ev(node.first, env);
        for (const { op, right: rightNode } of node.ops) {
          const right = yield* this._ev(rightNode, env);
          let ok;
          switch (op) {
            case "==": ok = eq(left, right); break; case "!=": ok = !eq(left, right); break;
            case "<": ok = lt(left, right); break; case ">": ok = lt(right, left); break;
            case "<=": ok = lt(left, right) || eq(left, right); break; case ">=": ok = lt(right, left) || eq(left, right); break;
            case "in": ok = contains(right, left); break; case "not in": ok = !contains(right, left); break;
            case "is": ok = left === right || (left == null && right == null); break; case "is not": ok = !(left === right || (left == null && right == null)); break;
            default: ok = false;
          }
          if (!ok) return false;
          left = right;
        }
        return true;
      }
      case "IfExp": return truthy(yield* this._ev(node.test, env)) ? yield* this._ev(node.body, env) : yield* this._ev(node.orelse, env);
      case "Lambda": return new PyFunction("<lambda>", node.params, [{ type: "Return", value: node.body, line: node.line }], env, true);
      case "Attr": return this.getAttr(yield* this._ev(node.obj, env), node.name);
      case "Index": return yield* this._index(yield* this._ev(node.obj, env), node.index, env);
      case "Call": {
        const fn = yield* this._ev(node.func, env);
        const args = [], kwargs = {};
        for (const a of node.args) { const v = yield* this._ev(a.value, env); if (a.star) args.push(...toIterable(v)); else args.push(v); }
        for (const k of node.kwargs) { const v = yield* this._ev(k.value, env); if (k.star) for (const [key, value] of v) kwargs[key] = value; else kwargs[k.name] = v; }
        return yield* this.call(fn, args, kwargs);
      }
      case "Comp": return yield* this._comprehension(node, env);
      case "Slice": throw new PyError("SyntaxError", "срез допустим только внутри []");
      default: throw new PyError("RuntimeError", `выражение ${node.type} не поддерживается`);
    }
  }

  *_comprehension(node, env) {
    const local = new Env(env, env.module); const results = node.kind === "dict" ? new PyDict() : [];
    const run = function* (self, index) {
      if (index === node.clauses.length) {
        if (node.kind === "dict") results.set(yield* self._ev(node.elt, local), yield* self._ev(node.valueExpr, local)); else results.push(yield* self._ev(node.elt, local));
        return;
      }
      const clause = node.clauses[index];
      for (const item of toIterable(yield* self._ev(clause.iter, local))) {
        yield* self._assign(clause.target, item, local);
        let ok = true; for (const cond of clause.conds) if (!truthy(yield* self._ev(cond, local))) { ok = false; break; }
        if (ok) yield* run(self, index + 1);
        yield { kind: "instruction", line: node.line };
      }
    };
    yield* run(this, 0);
    return results;
  }

  *_index(obj, indexNode, env) {
    if (indexNode.type === "Slice") {
      const lo = indexNode.lo ? num(yield* this._ev(indexNode.lo, env)) : null, hi = indexNode.hi ? num(yield* this._ev(indexNode.hi, env)) : null, step = indexNode.step ? num(yield* this._ev(indexNode.step, env)) : 1;
      const seq = typeof obj === "string" ? [...obj] : [...toIterable(obj)];
      const n = seq.length, norm = (v, d) => (v === null ? d : v < 0 ? Math.max(0, n + v) : Math.min(v, n));
      const out = [];
      if (step > 0) for (let i = norm(lo, 0); i < norm(hi, n); i += step) out.push(seq[i]);
      else for (let i = lo === null ? n - 1 : (lo < 0 ? n + lo : Math.min(lo, n - 1)); i > (hi === null ? -1 : (hi < 0 ? n + hi : hi)); i += step) out.push(seq[i]);
      return typeof obj === "string" ? out.join("") : obj instanceof PyTuple ? PyTuple.from(out) : out;
    }
    const key = yield* this._ev(indexNode, env);
    if (obj instanceof Map) { if (!obj.has(key)) throw new PyError("KeyError", repr(key)); return obj.get(key); }
    if (typeof obj === "string" || Array.isArray(obj)) {
      let i = num(key); if (i < 0) i += obj.length;
      if (!Number.isInteger(i) || i < 0 || i >= obj.length) throw new PyError("IndexError", typeof obj === "string" ? "индекс строки вне диапазона" : "индекс списка вне диапазона");
      return obj[i];
    }
    if (obj instanceof PyRange) return [...obj][num(key)];
    throw new PyError("TypeError", `'${typeName(obj)}' не поддерживает индексацию`);
  }

  // ---- вызовы ----
  *call(fn, args, kwargs = {}) {
    if (fn instanceof PyBound) return yield* this.call(fn.fn, [fn.self, ...args], kwargs);
    if (fn instanceof PyFunction) {
      if (this.callDepth >= 80) throw new PyError("RecursionError", "превышена глубина рекурсии");
      const env = new Env(fn.env, fn.env.module); const params = fn.params; let i = 0;
      const used = new Set();
      for (const p of params) {
        if (p.star) { env.vars.set(p.name, PyTuple.from(args.slice(i))); i = args.length; continue; }
        if (p.kwstar) { const rest = new PyDict(); for (const [k, v] of Object.entries(kwargs)) if (!used.has(k)) rest.set(k, v); env.vars.set(p.name, rest); continue; }
        if (i < args.length) env.vars.set(p.name, args[i++]);
        else if (p.name in kwargs) { env.vars.set(p.name, kwargs[p.name]); used.add(p.name); }
        else if (p.default) env.vars.set(p.name, yield* this._ev(p.default, fn.env));
        else throw new PyError("TypeError", `${fn.name}() не хватает аргумента '${p.name}'`);
      }
      if (i < args.length) throw new PyError("TypeError", `${fn.name}() принимает ${params.length} аргумент(а), передано ${args.length}`);
      this.callDepth += 1;
      try { const completion = yield* this._execBlock(fn.body, env); return completion?.signal === "return" ? completion.value : null; }
      finally { this.callDepth -= 1; }
    }
    if (fn instanceof PyClass) {
      const instance = new PyInstance(fn);
      const init = this._classAttr(fn, "__init__");
      if (init) yield* this.call(init, [instance, ...args], kwargs);
      const hook = this._classAttr(fn, "__str__");
      if (hook) instance.strHook = () => { const g = this.call(hook, [instance], {}); let r = g.next(); while (!r.done) r = g.next(); return r.value; };
      return instance;
    }
    if (fn instanceof PyExcClass) return new PyError(fn.name, args.map(str).join(", "));
    if (typeof fn === "function") {
      const result = fn(args, kwargs, this);
      return isGenerator(result) ? yield* result : result;
    }
    if (fn instanceof PyNative && fn.callable) { const result = fn.callable(args, kwargs, this); return isGenerator(result) ? yield* result : result; }
    throw new PyError("TypeError", `объект типа '${typeName(fn)}' нельзя вызвать`);
  }

  _classAttr(cls, name) {
    if (cls.attrs.has(name)) return cls.attrs.get(name);
    for (const base of cls.bases) if (base instanceof PyClass) { const found = this._classAttr(base, name); if (found !== undefined) return found; }
    return undefined;
  }

  getAttr(obj, name) {
    if (obj instanceof PyModule) { if (name in obj.attrs) return obj.attrs[name]; throw new PyError("AttributeError", `модуль '${obj.name}' не имеет атрибута '${name}'`); }
    if (obj instanceof PyNative) {
      if (name in obj.methods) { const method = obj.methods[name]; return (args, kwargs) => method(args, kwargs, this); }
      if (name in obj.props) return obj.props[name]();
      throw new PyError("AttributeError", `'${obj.typeName}' не имеет атрибута '${name}'`);
    }
    if (obj instanceof PyInstance) {
      if (obj.attrs.has(name)) return obj.attrs.get(name);
      const attr = this._classAttr(obj.cls, name);
      if (attr instanceof PyFunction) return new PyBound(attr, obj);
      if (attr !== undefined) return attr;
      throw new PyError("AttributeError", `'${obj.cls.name}' не имеет атрибута '${name}'`);
    }
    if (obj instanceof PyClass) { const attr = this._classAttr(obj, name); if (attr !== undefined) return attr; throw new PyError("AttributeError", `класс '${obj.name}' не имеет атрибута '${name}'`); }
    if (typeof obj === "function" && obj.attrs && name in obj.attrs) return obj.attrs[name];
    if (obj instanceof PyError) { if (name === "args") return PyTuple.from([obj.pyMessage]); if (name === "message") return obj.pyMessage; }
    const builtin = this._builtinMethod(obj, name);
    if (builtin) return builtin;
    throw new PyError("AttributeError", `'${typeName(obj)}' не имеет атрибута '${name}'`);
  }

  setAttr(obj, name, value) {
    if (obj instanceof PyInstance) { obj.attrs.set(name, value); return; }
    if (obj instanceof PyNative && name in obj.setters) { obj.setters[name](value); return; }
    throw new PyError("AttributeError", `нельзя присвоить атрибут '${name}' объекту '${typeName(obj)}'`);
  }

  _import(name, asTop) {
    if (asTop) { const sub = this._import(name.split(".").slice(1).join(".")); return new PyModule(asTop, { [name.split(".")[1]]: sub }); }
    if (this.modules.has(name)) return this.modules.get(name);
    const module = createModule(name, this);
    if (!module) throw new PyError("ImportError", `нет модуля с именем '${name}'`);
    this.modules.set(name, module);
    return module;
  }

  random() { this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0; return this.rng / 4294967296; }

  _builtinMethod(obj, name) {
    const wrap = (fn) => (args, kwargs) => fn(args, kwargs);
    if (typeof obj === "string") {
      const table = {
        upper: () => obj.toUpperCase(), lower: () => obj.toLowerCase(), strip: ([c]) => (c ? obj.replace(new RegExp(`^[${c}]+|[${c}]+$`, "g"), "") : obj.trim()), lstrip: () => obj.trimStart(), rstrip: () => obj.trimEnd(),
        split: ([sep, max]) => (sep === undefined || sep === null ? obj.trim().split(/\s+/).filter(Boolean) : obj.split(sep, max >= 0 ? max + 1 : undefined)), join: ([items]) => [...toIterable(items)].map((x) => { if (typeof x !== "string") throw new PyError("TypeError", "join() принимает только строки"); return x; }).join(obj),
        startswith: ([p]) => obj.startsWith(p), endswith: ([p]) => obj.endsWith(p), replace: ([a, b]) => obj.split(a).join(b), find: ([s]) => obj.indexOf(s), count: ([s]) => obj.split(s).length - 1,
        format: (args, kwargs) => { let i = 0; return obj.replace(/\{([^}:]*)(?::([^}]*))?\}/g, (m, key, spec) => formatSpec(key === "" ? args[i++] : /^\d+$/.test(key) ? args[Number(key)] : kwargs[key], spec || "")); },
        isdigit: () => /^\d+$/.test(obj), isalpha: () => /^[A-Za-zА-Яа-я]+$/.test(obj), capitalize: () => obj.charAt(0).toUpperCase() + obj.slice(1).toLowerCase(), title: () => obj.replace(/\b\w/g, (c) => c.toUpperCase()),
        center: ([w, f = " "]) => { const gap = Math.max(0, w - obj.length); return f.repeat(Math.floor(gap / 2)) + obj + f.repeat(Math.ceil(gap / 2)); }, zfill: ([w]) => obj.padStart(w, "0"), ljust: ([w, f = " "]) => obj.padEnd(w, f), rjust: ([w, f = " "]) => obj.padStart(w, f), encode: () => obj, index: ([s]) => { const i = obj.indexOf(s); if (i < 0) throw new PyError("ValueError", "подстрока не найдена"); return i; }
      };
      return table[name] ? wrap(table[name]) : null;
    }
    if (obj instanceof PyDict) {
      const table = {
        get: ([k, d = null]) => (obj.has(k) ? obj.get(k) : d), keys: () => [...obj.keys()], values: () => [...obj.values()], items: () => [...obj].map(([k, v]) => PyTuple.from([k, v])),
        pop: ([k, d]) => { if (obj.has(k)) { const v = obj.get(k); obj.delete(k); return v; } if (d !== undefined) return d; throw new PyError("KeyError", repr(k)); },
        update: ([other]) => { for (const [k, v] of other) obj.set(k, v); return null; }, setdefault: ([k, d = null]) => { if (!obj.has(k)) obj.set(k, d); return obj.get(k); }, clear: () => { obj.clear(); return null; }, copy: () => new PyDict(obj)
      };
      return table[name] ? wrap(table[name]) : null;
    }
    if (obj instanceof PySet) {
      const table = { add: ([x]) => { obj.add(x); return null; }, remove: ([x]) => { obj.delete(x); return null; }, discard: ([x]) => { obj.delete(x); return null; } };
      return table[name] ? wrap(table[name]) : null;
    }
    if (Array.isArray(obj) && !(obj instanceof PyTuple)) {
      const table = {
        append: ([x]) => { obj.push(x); return null; }, extend: ([xs]) => { obj.push(...toIterable(xs)); return null; }, insert: ([i, x]) => { obj.splice(num(i) < 0 ? Math.max(0, obj.length + num(i)) : num(i), 0, x); return null; },
        pop: ([i = -1]) => { if (!obj.length) throw new PyError("IndexError", "pop из пустого списка"); const idx = i < 0 ? obj.length + i : i; return obj.splice(idx, 1)[0]; },
        remove: ([x]) => { const i = obj.findIndex((v) => eq(v, x)); if (i < 0) throw new PyError("ValueError", "значения нет в списке"); obj.splice(i, 1); return null; }, clear: () => { obj.length = 0; return null; },
        index: ([x]) => { const i = obj.findIndex((v) => eq(v, x)); if (i < 0) throw new PyError("ValueError", "значения нет в списке"); return i; }, count: ([x]) => obj.filter((v) => eq(v, x)).length, reverse: () => { obj.reverse(); return null; }, copy: () => [...obj],
        sort: (args, kwargs) => { const key = kwargs.key; if (key) throw new PyError("NotImplementedError", "sort(key=...) пока не поддерживается — используйте sorted() без key"); obj.sort((a, b) => (lt(a, b) ? -1 : lt(b, a) ? 1 : 0)); if (truthy(kwargs.reverse)) obj.reverse(); return null; }
      };
      return table[name] ? wrap(table[name]) : null;
    }
    if (obj instanceof PyTuple) { const table = { index: ([x]) => obj.findIndex((v) => eq(v, x)), count: ([x]) => obj.filter((v) => eq(v, x)).length }; return table[name] ? wrap(table[name]) : null; }
    return null;
  }

  _createBuiltins() {
    const io = this.io, self = this;
    const b = new Map();
    const fn = (name, f) => b.set(name, f);
    for (const name of Object.keys(EXCEPTION_PARENTS)) b.set(name, new PyExcClass(name));
    fn("print", (args, kwargs) => { const text = args.map(str).join(kwargs.sep ?? " ") + (kwargs.end ?? "\n"); io.serialPrint?.(text, false); return null; });
    fn("len", ([x]) => { if (typeof x === "string" || Array.isArray(x)) return x.length; if (x instanceof Map || x instanceof Set) return x.size; if (x instanceof PyRange) return x.length; throw new PyError("TypeError", `у объекта типа '${typeName(x)}' нет len()`); });
    fn("range", (a) => (a.length === 1 ? new PyRange(0, num(a[0]), 1) : new PyRange(num(a[0]), num(a[1]), a[2] === undefined ? 1 : num(a[2]))));
    fn("int", ([x = 0, base]) => { if (typeof x === "string") { const v = base ? parseInt(x.trim(), base) : Number(x.trim()); if (!Number.isFinite(v) || x.trim() === "") throw new PyError("ValueError", `некорректный литерал для int(): '${x}'`); return Math.trunc(v); } return Math.trunc(num(x)); });
    fn("float", ([x = 0]) => { const v = typeof x === "string" ? Number(x.trim()) : num(x); if (!Number.isFinite(v) && typeof x === "string" && !/inf|nan/i.test(x)) throw new PyError("ValueError", `не удалось преобразовать строку в float: '${x}'`); return new PyFloat(v); });
    fn("str", ([x = ""]) => str(x));
    fn("repr", ([x]) => repr(x));
    fn("bool", ([x = false]) => truthy(x));
    fn("abs", ([x]) => mk(Math.abs(num(x)), isFloat(x)));
    fn("round", ([x, n]) => { if (n === undefined) { const v = num(x), r = Math.round(v); return Math.abs(v % 1) === 0.5 ? 2 * Math.round(v / 2) : r; } return isFloat(x) || !Number.isInteger(num(x)) ? new PyFloat(Number(num(x).toFixed(Math.max(0, num(n))))) : num(x); });
    const agg = (name, pick) => fn(name, (args, kwargs) => { const items = args.length === 1 ? [...toIterable(args[0])] : args; if (!items.length) throw new PyError("ValueError", `${name}() получил пустую последовательность`); return items.reduce((best, x) => (pick(x, best) ? x : best)); });
    agg("min", (x, best) => lt(x, best)); agg("max", (x, best) => lt(best, x));
    fn("sum", ([xs, start = 0]) => { let total = start; for (const x of toIterable(xs)) total = binary("+", total, x); return total; });
    fn("sorted", ([xs], kwargs) => { const out = [...toIterable(xs)].sort((a, c) => (lt(a, c) ? -1 : lt(c, a) ? 1 : 0)); return truthy(kwargs.reverse) ? out.reverse() : out; });
    fn("reversed", ([xs]) => [...toIterable(xs)].reverse());
    fn("enumerate", ([xs, start = 0]) => [...toIterable(xs)].map((x, i) => PyTuple.from([i + start, x])));
    fn("zip", (lists) => { const arrays = lists.map((l) => [...toIterable(l)]); const n = Math.min(...arrays.map((a) => a.length)); return Array.from({ length: n }, (_, i) => PyTuple.from(arrays.map((a) => a[i]))); });
    fn("list", ([xs = []]) => [...toIterable(xs)]);
    fn("tuple", ([xs = []]) => PyTuple.from([...toIterable(xs)]));
    fn("dict", ([x], kwargs) => { const d = new PyDict(); if (x) for (const [k, v] of (x instanceof Map ? x : toIterable(x))) d.set(k, v); for (const [k, v] of Object.entries(kwargs)) d.set(k, v); return d; });
    fn("set", ([xs = []]) => new PySet(toIterable(xs)));
    fn("hex", ([x]) => `0x${num(x).toString(16)}`); fn("bin", ([x]) => `0b${num(x).toString(2)}`);
    fn("ord", ([c]) => c.codePointAt(0)); fn("chr", ([n]) => String.fromCodePoint(num(n)));
    fn("isinstance", ([x, t]) => { const types = t instanceof PyTuple ? t : [t]; const name = typeName(x); return types.some((c) => c?.name === name || (c instanceof PyClass && x instanceof PyInstance && self._isSub(x.cls, c)) || (c?.name === "float" && isFloat(x)) || (c?.name === "int" && typeof x === "number")); });
    fn("type", ([x]) => new PyExcClass(typeName(x)));
    fn("input", () => "");
    fn("map", ([f, xs]) => { const out = []; const gen = (function* () { for (const x of toIterable(xs)) out.push(yield* self.call(f, [x])); return out; })(); return gen; });
    fn("filter", ([f, xs]) => { const out = []; const gen = (function* () { for (const x of toIterable(xs)) if (f === null ? truthy(x) : truthy(yield* self.call(f, [x]))) out.push(x); return out; })(); return gen; });
    fn("any", ([xs]) => [...toIterable(xs)].some(truthy)); fn("all", ([xs]) => [...toIterable(xs)].every(truthy));
    fn("exit", () => { throw new PyExit(); }); fn("quit", () => { throw new PyExit(); });
    fn("globals", () => new PyDict(self.globals.vars));
    fn("callable", ([x]) => x instanceof PyFunction || typeof x === "function" || x instanceof PyClass || x instanceof PyBound);
    fn("pow", ([a, c]) => binary("**", a, c));
    fn("divmod", ([a, c]) => PyTuple.from([binary("//", a, c), binary("%", a, c)]));
    return b;
  }

  _isSub(cls, base) { if (cls === base) return true; return cls.bases.some((x) => x instanceof PyClass && this._isSub(x, base)); }
}
