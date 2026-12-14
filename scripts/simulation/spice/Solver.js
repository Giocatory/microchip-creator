/**
 * SPICE-подобный аналоговый решатель (Modified Nodal Analysis).
 *  - DC operating point: Newton–Raphson + gmin stepping (+ source stepping как запасной путь)
 *  - Transient: Backward Euler / Trapezoidal, адаптивный шаг
 *  - Элементы: R, C, L, V, I, D, Q (NPN/PNP, Ebers–Moll), M (NMOS/PMOS, Level 1), S (ключ), T (цифровой драйвер Тевенина)
 * Узел 0 — земля. Без зависимостей, чистый ES-модуль, работает и в браузере, и в Node.
 */
export const VT = 0.025852; // kT/q при 300 K

export class Circuit {
  constructor() {
    this.nodeNames = new Map([["0", 0]]);
    this.elements = [];
  }
  node(name) {
    const key = String(name);
    if (key === "0" || key.toLowerCase() === "gnd") return 0;
    if (!this.nodeNames.has(key)) this.nodeNames.set(key, this.nodeNames.size);
    return this.nodeNames.get(key);
  }
  get nodeCount() { return this.nodeNames.size; }
  add(element) {
    if (!element?.type) throw new Error("Circuit.add: нужен type");
    element.id = element.id || `${element.type}${this.elements.length + 1}`;
    this.elements.push(element);
    return element;
  }
}

/** Решение A·x = b методом LU с частичным выбором ведущего элемента. A — плоский Float64Array n×n. */
export function luSolve(A, b, n) {
  for (let k = 0; k < n; k++) {
    let p = k, max = Math.abs(A[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(A[i * n + k]);
      if (v > max) { max = v; p = i; }
    }
    if (max < 1e-300) return false;
    if (p !== k) {
      for (let j = 0; j < n; j++) { const t = A[k * n + j]; A[k * n + j] = A[p * n + j]; A[p * n + j] = t; }
      const t = b[k]; b[k] = b[p]; b[p] = t;
    }
    const pivot = A[k * n + k];
    for (let i = k + 1; i < n; i++) {
      const f = A[i * n + k] / pivot;
      if (f === 0) continue;
      A[i * n + k] = 0;
      for (let j = k + 1; j < n; j++) A[i * n + j] -= f * A[k * n + j];
      b[i] -= f * b[k];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let j = i + 1; j < n; j++) s -= A[i * n + j] * b[j];
    b[i] = s / A[i * n + i];
  }
  return true;
}

function sourceValue(el, t) {
  const w = el.wave;
  if (!w) return Number(el.value) || 0;
  const off = w.offset || 0, amp = w.amp ?? 1, f = w.freq || 1, ph = (w.phase || 0) * Math.PI / 180;
  const cyc = (t * f + (w.phase || 0) / 360);
  const frac = cyc - Math.floor(cyc);
  switch (w.kind) {
    case "sine": return off + amp * Math.sin(2 * Math.PI * f * t + ph);
    case "square": return off + (frac < (w.duty ?? 0.5) ? amp : -amp);
    case "pulse": return frac < (w.duty ?? 0.5) ? (w.high ?? 5) : (w.low ?? 0);
    case "triangle": return off + amp * (frac < 0.5 ? 4 * frac - 1 : 3 - 4 * frac);
    case "sawtooth": return off + amp * (2 * frac - 1);
    default: return Number(el.value) || 0;
  }
}

function gateFn(fn, bits) {
  const all = bits.every(Boolean), any = bits.some(Boolean), odd = bits.filter(Boolean).length % 2 === 1;
  switch (fn) {
    case "gate-and": return all ? 1 : 0;
    case "gate-nand": return all ? 0 : 1;
    case "gate-or": return any ? 1 : 0;
    case "gate-nor": return any ? 0 : 1;
    case "gate-xor": return odd ? 1 : 0;
    case "gate-xnor": return odd ? 0 : 1;
    case "gate-not": return bits[0] ? 0 : 1;
    default: return bits[0] ? 1 : 0; // buffer-gate
  }
}

function pnjlim(vnew, vold, vt, vcrit) {
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * vt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / vt;
      return arg > 0 ? vold + vt * Math.log(arg) : vcrit;
    }
    return vt * Math.log(vnew / vt);
  }
  return vnew;
}

export class AnalogSimulator {
  constructor(circuit, { method = "trap", gmin = 1e-12, maxIter = 120, reltol = 1e-3, vntol = 1e-6, abstol = 1e-12 } = {}) {
    this.circuit = circuit;
    this.method = method;
    this.gmin = gmin; this.maxIter = maxIter; this.reltol = reltol; this.vntol = vntol; this.abstol = abstol;
    this.time = 0;
    this.nodeCount = circuit.nodeCount;
    // дополнительные неизвестные: токи V и L
    this.branchIndex = new Map();
    let b = 0;
    for (const el of circuit.elements) if (el.type === "V" || el.type === "L") this.branchIndex.set(el.id, b++);
    this.branchCount = b;
    this.size = this.nodeCount - 1 + b;
    this.x = new Float64Array(this.size);
    this.state = new Map(); // состояние реактивных элементов и p-n переходов
    this.currents = new Map();
    this.lastIterations = 0;
    this.converged = true;
    this.warnings = [];
    this.nonConverged = 0;
    this._eventPending = false;
    this.hasBehavioral = circuit.elements.some((e) => e.type === "LG" || e.type === "N555");
    this._initState();
  }

  _initState() {
    for (const el of this.circuit.elements) {
      if (el.type === "C") this.state.set(el.id, { v: Number(el.ic) || 0, i: 0 });
      else if (el.type === "L") this.state.set(el.id, { i: Number(el.ic) || 0, v: 0 });
      else if (el.type === "D") this.state.set(el.id, { vd: 0 });
      else if (el.type === "Q") this.state.set(el.id, { vbe: 0, vbc: 0 });
      else if (el.type === "M") this.state.set(el.id, { vgs: 0, vds: 0 });
      else if (el.type === "LG") this.state.set(el.id, { q: 0, last: null });
      else if (el.type === "N555") this.state.set(el.id, { q: 0, vhigh: 3.5, vlow: 0.1 });
    }
  }

  v(node) { return node === 0 ? 0 : this.x[node - 1]; }
  voltage(node) { return this.v(typeof node === "number" ? node : this.circuit.node(node)); }
  current(id) { return this.currents.get(id) ?? 0; }

  /** Рабочая точка по постоянному току. Конденсаторы разомкнуты (или с начальным условием), индуктивности — закорочены. */
  dcOperatingPoint() {
    this.time = 0;
    this.warnings = [];
    const attempts = [
      () => this._newton({ mode: "dc", gmin: this.gmin, scale: 1 }),
      () => this._gminStepping(),
      () => this._sourceStepping()
    ];
    for (const attempt of attempts) {
      if (attempt()) { this.converged = true; this._finalizeDC(); return true; }
    }
    this.converged = false;
    this.warnings.push("DC: не удалось добиться сходимости");
    return false;
  }

  _gminStepping() {
    this.x.fill(0);
    for (let g = 1e-2; g >= this.gmin * 0.999; g /= 10) {
      if (!this._newton({ mode: "dc", gmin: g, scale: 1 })) return false;
    }
    return this._newton({ mode: "dc", gmin: this.gmin, scale: 1 });
  }

  _sourceStepping() {
    this.x.fill(0);
    for (let s = 0.1; s <= 1.0001; s += 0.1) {
      if (!this._newton({ mode: "dc", gmin: Math.max(this.gmin, 1e-9), scale: s })) return false;
    }
    return this._newton({ mode: "dc", gmin: this.gmin, scale: 1 });
  }

  _finalizeDC() {
    for (const el of this.circuit.elements) {
      if (el.type === "C") { const s = this.state.get(el.id); s.v = this.v(el.n1) - this.v(el.n2); s.i = 0; }
      if (el.type === "L") { const s = this.state.get(el.id); s.i = this.x[this.nodeCount - 1 + this.branchIndex.get(el.id)]; s.v = 0; }
    }
    this._computeCurrents({ mode: "dc" });
  }

  /** Продвигает переходный процесс на totalDt секунд адаптивными шагами. Возвращает число шагов. */
  advance(totalDt, { maxSteps = 600, dtMin = 1e-9, dtMax, onStep } = {}) {
    let remaining = totalDt;
    let dt = Math.min(dtMax || totalDt, totalDt);
    let steps = 0;
    const tauHint = this._minTimeConstantHint();
    if (tauHint) dt = Math.min(dt, tauHint / 10);
    dt = Math.max(dt, dtMin);
    while (remaining > 1e-15 && steps < maxSteps) {
      const h = Math.min(dt, remaining);
      const saved = this._snapshot();
      const ok = this._newton({ mode: "tran", dt: h, time: this.time + h, gmin: this.gmin, scale: 1 });
      if (!ok && h > dtMin * 2) { this._restore(saved); dt = h / 4; continue; }
      if (!ok) this.nonConverged += 1;
      let maxDelta = 0;
      for (let i = 0; i < this.size; i++) maxDelta = Math.max(maxDelta, Math.abs(this.x[i] - saved.x[i]));
      if (maxDelta > 0.5 && h > dtMin * 2) { this._restore(saved); dt = h / 2; continue; }
      this.time += h; // сначала время, затем токи: источники вычисляются в той же точке, что и напряжения
      this._commit(h);
      if (this.hasBehavioral && this._updateBehavioral()) { this._eventPending = true; }
      remaining -= h;
      steps += 1;
      onStep?.(this.time, this);
      if (this._eventPending) { this._eventPending = false; dt = Math.max(dtMin, Math.min(dt, 1e-6)); }
      else if (maxDelta < 0.01) dt = Math.min(dt * 1.6, dtMax || totalDt);
      else if (maxDelta > (this.hasBehavioral ? 0.03 : 0.1)) dt = Math.max(dt / 1.5, dtMin);
    }
    if (remaining > 1e-12) {
      // допустимо потерять точность, но не время: догоняем одним большим шагом
      this._newton({ mode: "tran", dt: remaining, time: this.time + remaining, gmin: this.gmin, scale: 1, method: "be" });
      this.time += remaining;
      this._commit(remaining, "be");
      steps += 1;
    }
    return steps;
  }

  _minTimeConstantHint() {
    let tau = Infinity;
    for (const el of this.circuit.elements) {
      if (el.type === "C" && el.value > 0) tau = Math.min(tau, el.value * 100); // грубо: C·100 Ом
      if (el.type === "L" && el.value > 0) tau = Math.min(tau, el.value / 10);
    }
    return Number.isFinite(tau) ? tau : 0;
  }

  _snapshot() {
    const state = new Map();
    for (const [k, v] of this.state) state.set(k, { ...v });
    return { x: Float64Array.from(this.x), state };
  }
  _restore(s) {
    this.x = Float64Array.from(s.x);
    this.state = new Map();
    for (const [k, v] of s.state) this.state.set(k, { ...v });
  }

  _commit(dt, forceMethod) {
    const method = forceMethod || this.method;
    for (const el of this.circuit.elements) {
      if (el.type === "C") {
        const s = this.state.get(el.id);
        const vNew = this.v(el.n1) - this.v(el.n2);
        const g = method === "trap" ? 2 * el.value / dt : el.value / dt;
        const iNew = method === "trap" ? g * (vNew - s.v) - s.i : g * (vNew - s.v);
        s.i = iNew; s.v = vNew;
      } else if (el.type === "L") {
        const s = this.state.get(el.id);
        s.v = this.v(el.n1) - this.v(el.n2);
        s.i = this.x[this.nodeCount - 1 + this.branchIndex.get(el.id)];
      }
    }
    this._computeCurrents({ mode: "tran", dt, method });
  }

  /** Событийная логика: вентили (с гистерезисом VIL/VIH) и 555 пересчитываются после каждого принятого шага. */
  _updateBehavioral() {
    let changed = false;
    for (const el of this.circuit.elements) {
      if (el.type === "LG") {
        const st = this.state.get(el.id), vdd = el.vdd ?? 5, vih = el.vih ?? 0.7 * vdd, vil = el.vil ?? 0.3 * vdd;
        const bits = el.ins.map((node, index) => { const v = this.v(node); return v >= vih ? 1 : v <= vil ? 0 : (st.last?.[index] ?? (v >= vdd / 2 ? 1 : 0)); });
        st.last = bits;
        const q = gateFn(el.fn, bits);
        if (q !== st.q) { st.q = q; changed = true; }
      } else if (el.type === "N555") {
        const st = this.state.get(el.id);
        const g = this.v(el.gnd), vcc = this.v(el.vcc) - g;
        const upper = el.ctrl ? this.v(el.ctrl) - g : vcc * 2 / 3, lower = upper / 2;
        const reset = el.reset ? this.v(el.reset) - g < 0.7 : false;
        let q = st.q;
        if (reset) q = 0;
        else { if (this.v(el.thr) - g > upper) q = 0; if (this.v(el.trig) - g < lower) q = 1; }
        st.vhigh = g + Math.max(0.1, vcc - 1.5); st.vlow = g + 0.1;
        if (q !== st.q) { st.q = q; changed = true; }
      }
    }
    return changed;
  }

  _computeCurrents(ctx) {
    const nb = this.nodeCount - 1;
    for (const el of this.circuit.elements) {
      let i = 0;
      switch (el.type) {
        case "R": i = (this.v(el.n1) - this.v(el.n2)) / Math.max(el.value, 1e-9); break;
        case "C": i = ctx.mode === "dc" ? 0 : this.state.get(el.id).i; break;
        case "L": i = this.x[nb + this.branchIndex.get(el.id)]; break;
        case "V": i = this.x[nb + this.branchIndex.get(el.id)]; break;
        case "I": i = sourceValue(el, this.time); break;
        case "S": i = (this.v(el.n1) - this.v(el.n2)) / (el.closed ? (el.ron ?? 0.01) : (el.roff ?? 1e9)); break;
        case "T": i = ((el.wave ? sourceValue(el, this.time) : el.v) - this.v(el.n1)) / Math.max(el.r, 1e-3); break; // ток, отдаваемый драйвером в цепь
        case "D": i = this._diode(el, this.v(el.n1) - this.v(el.n2)).i; break;
        case "Q": { const r = this._bjt(el, this.v(el.b) - this.v(el.e), this.v(el.b) - this.v(el.c)); i = r.ic; break; }
        case "M": { const r = this._mos(el, this.v(el.g), this.v(el.d), this.v(el.s)); i = r.id; break; }
        case "LG": { const st = this.state.get(el.id); i = ((st.q ? el.vdd ?? 5 : 0) - this.v(el.out)) / (el.rout ?? 50); break; }
        case "N555": { const st = this.state.get(el.id); i = ((st.q ? st.vhigh : st.vlow) - this.v(el.out)) / (el.rout ?? 10); break; }
        case "O": i = ((el.ix ? this.v(el.ix) : this._opamp(el, this.v(el.np) - this.v(el.nm)).vt) - this.v(el.out)) / (el.rout ?? 75); break; // ток, отдаваемый в нагрузку
        default: break;
      }
      this.currents.set(el.id, i);
    }
  }

  // ---- модели полупроводников ----
  _diode(el, vd) {
    const n = el.n ?? 1, Is = el.is ?? 1e-14, rs = el.rs ?? 0;
    const nVt = n * VT;
    const vlim = Math.min(vd, 40 * nVt + 0.3);
    const e = Math.exp(Math.min(vlim / nVt, 80));
    let i = Is * (e - 1), g = Is * e / nVt + this.gmin;
    if (vd > vlim) i += g * (vd - vlim);
    if (el.bv) { // обратный пробой: ток IBV (5 мА) при vd = −Bv, крутизна ≈ 1/VT
      const ibv = el.ibv ?? 5e-3;
      const eb = Math.exp(Math.min(-(vd + el.bv) / VT, 80));
      i -= ibv * eb; g += ibv * eb / VT;
    }
    i += this.gmin * vd;
    if (rs > 0) { g = g / (1 + g * rs); }
    return { i, g };
  }

  _bjt(el, vbe, vbc) {
    const sign = el.polarity === "pnp" ? -1 : 1;
    vbe *= sign; vbc *= sign;
    const Is = el.is ?? 1e-14, bf = el.bf ?? 100, br = el.br ?? 1;
    const ef = Math.exp(Math.min(vbe / VT, 80)), er = Math.exp(Math.min(vbc / VT, 80));
    const IF = Is * (ef - 1), IR = Is * (er - 1);
    const gF = Is * ef / VT + this.gmin, gR = Is * er / VT + this.gmin;
    const ic = IF - IR * (1 + 1 / br), ib = IF / bf + IR / br;
    return {
      ic: sign * ic, ib: sign * ib,
      gcbe: gF, gcbc: -gR * (1 + 1 / br), gbbe: gF / bf, gbbc: gR / br
    };
  }

  /** Целевое выходное напряжение ОУ и его производная по дифференциальному входу. */
  _opamp(el, vd) {
    const vh = el.vh ?? 5, vl = el.vl ?? 0, mid = (vh + vl) / 2, half = Math.max(1e-3, (vh - vl) / 2), A = el.gain ?? 1e5;
    const x = Math.max(-40, Math.min(40, A * vd / (half * 1.0)));
    const t = Math.tanh(x);
    return { vt: mid + half * t, dvt: A * (1 - t * t) + 1e-9 };
  }

  _mos(el, vg, vd, vs) {
    const sign = el.polarity === "pmos" ? -1 : 1;
    let D = vd * sign, S = vs * sign, G = vg * sign;
    let swapped = false;
    if (D < S) { const t = D; D = S; S = t; swapped = true; }
    const vgs = G - S, vds = D - S;
    const vth = el.vth ?? 2.0, k = (el.kp ?? 0.1) / 2 * 2; // K = kp·W/L
    const lambda = el.lambda ?? 0.01;
    let id = 0, gm = 0, gds = 0;
    const von = vgs - vth;
    if (von > 0) {
      if (vds < von) { id = k * (von * vds - vds * vds / 2); gm = k * vds; gds = k * (von - vds); }
      else { id = k / 2 * von * von * (1 + lambda * vds); gm = k * von * (1 + lambda * vds); gds = k / 2 * von * von * lambda; }
    }
    gds += this.gmin;
    return { id: (swapped ? -1 : 1) * sign * id, gm, gds, swapped, sign };
  }

  // ---- сборка и итерации Ньютона ----
  _newton({ mode, dt = 0, time = 0, gmin, scale, method }) {
    const n = this.size;
    const nb = this.nodeCount - 1;
    let x = Float64Array.from(this.x);
    const m = method || this.method;
    for (let iter = 0; iter < this.maxIter; iter++) {
      let limited = false; // сработало ограничение p-n перехода → итерация не может считаться сошедшейся
      const A = new Float64Array(n * n);
      const b = new Float64Array(n);
      const idx = (node) => node - 1; // -1 для земли
      const addG = (a, c, g) => {
        if (a > 0) A[idx(a) * n + idx(a)] += g;
        if (c > 0) A[idx(c) * n + idx(c)] += g;
        if (a > 0 && c > 0) { A[idx(a) * n + idx(c)] -= g; A[idx(c) * n + idx(a)] -= g; }
      };
      const addI = (node, cur) => { if (node > 0) b[idx(node)] += cur; }; // ток, втекающий в узел
      const V = (node) => (node === 0 ? 0 : x[idx(node)]);
      // gmin на все узлы
      for (let i = 0; i < nb; i++) A[i * n + i] += gmin;

      // линеаризованный ток, уходящий из узла t в прибор: I_t0 + Σ g·(Vk − Vk0)
      const stampNonlinear = (node, i0, terms) => {
        if (node === 0) return;
        const row = idx(node);
        let rhs = -i0;
        for (const { a, c, g, v0 } of terms) {
          if (a > 0) A[row * n + idx(a)] += g;
          if (c > 0) A[row * n + idx(c)] -= g;
          rhs += g * v0;
        }
        b[row] += rhs;
      };

      for (const el of this.circuit.elements) {
        switch (el.type) {
          case "R": addG(el.n1, el.n2, 1 / Math.max(el.value, 1e-9)); break;
          case "S": addG(el.n1, el.n2, 1 / (el.closed ? (el.ron ?? 0.01) : (el.roff ?? 1e9))); break;
          case "T": { const g = 1 / Math.max(el.r, 1e-3); addG(el.n1, 0, g); addI(el.n1, g * (el.wave ? sourceValue(el, time) : el.v) * scale); break; }
          case "I": { const val = sourceValue(el, time) * scale; addI(el.n1, -val); addI(el.n2, val); break; }
          case "C": {
            if (mode === "dc") {
              const ic = Number(el.ic);
              if (Number.isFinite(ic) && el.useIC) { const g = 1e3; addG(el.n1, el.n2, g); addI(el.n1, g * ic); addI(el.n2, -g * ic); }
              break;
            }
            const s = this.state.get(el.id);
            const g = m === "trap" ? 2 * el.value / dt : el.value / dt;
            const ieq = m === "trap" ? g * s.v + s.i : g * s.v;
            addG(el.n1, el.n2, g); addI(el.n1, ieq); addI(el.n2, -ieq);
            break;
          }
          case "V": {
            const k = nb + this.branchIndex.get(el.id);
            const val = sourceValue(el, time) * scale;
            if (el.n1 > 0) { A[idx(el.n1) * n + k] += 1; A[k * n + idx(el.n1)] += 1; }
            if (el.n2 > 0) { A[idx(el.n2) * n + k] -= 1; A[k * n + idx(el.n2)] -= 1; }
            b[k] += val;
            break;
          }
          case "L": {
            const k = nb + this.branchIndex.get(el.id);
            if (el.n1 > 0) { A[idx(el.n1) * n + k] += 1; A[k * n + idx(el.n1)] += 1; }
            if (el.n2 > 0) { A[idx(el.n2) * n + k] -= 1; A[k * n + idx(el.n2)] -= 1; }
            if (mode !== "dc") {
              const s = this.state.get(el.id);
              const r = m === "trap" ? 2 * el.value / dt : el.value / dt;
              A[k * n + k] -= r;
              b[k] -= m === "trap" ? r * s.i + s.v : r * s.i;
            } else {
              A[k * n + k] -= 1e-6; // почти идеальный проводник
            }
            break;
          }
          case "D": {
            const st = this.state.get(el.id);
            const nVt = (el.n ?? 1) * VT, Is = el.is ?? 1e-14;
            const vcrit = nVt * Math.log(nVt / (Math.SQRT2 * Is));
            let vd = V(el.n1) - V(el.n2);
            const rawVd = vd;
            vd = pnjlim(vd, st.vd, nVt, vcrit);
            if (el.bv) vd = Math.max(vd, -el.bv - 0.7); // ограничение точки линеаризации в области пробоя
            if (Math.abs(vd - rawVd) > 1e-9) limited = true;
            st.vd = vd;
            const { i, g } = this._diode(el, vd);
            stampNonlinear(el.n1, i, [{ a: el.n1, c: el.n2, g, v0: vd }]);
            stampNonlinear(el.n2, -i, [{ a: el.n1, c: el.n2, g: -g, v0: vd }]);
            break;
          }
          case "Q": {
            const st = this.state.get(el.id);
            const sign = el.polarity === "pnp" ? -1 : 1;
            const vcrit = VT * Math.log(VT / (Math.SQRT2 * (el.is ?? 1e-14)));
            let vbe = sign * (V(el.b) - V(el.e)), vbc = sign * (V(el.b) - V(el.c));
            const rawBe = vbe, rawBc = vbc;
            vbe = pnjlim(vbe, st.vbe, VT, vcrit); vbc = pnjlim(vbc, st.vbc, VT, vcrit);
            if (Math.abs(vbe - rawBe) > 1e-9 || Math.abs(vbc - rawBc) > 1e-9) limited = true;
            st.vbe = vbe; st.vbc = vbc;
            const r = this._bjt(el, sign * vbe, sign * vbc);
            const ie = -(r.ic + r.ib);
            const vbeR = sign * vbe, vbcR = sign * vbc;
            // ic(vbe, vbc), ib(vbe, vbc) — производные по реальным напряжениям равны g (знак сокращается)
            const termsC = [{ a: el.b, c: el.e, g: r.gcbe, v0: vbeR }, { a: el.b, c: el.c, g: r.gcbc, v0: vbcR }];
            const termsB = [{ a: el.b, c: el.e, g: r.gbbe, v0: vbeR }, { a: el.b, c: el.c, g: r.gbbc, v0: vbcR }];
            const termsE = [
              { a: el.b, c: el.e, g: -(r.gcbe + r.gbbe), v0: vbeR },
              { a: el.b, c: el.c, g: -(r.gcbc + r.gbbc), v0: vbcR }
            ];
            stampNonlinear(el.c, r.ic, termsC);
            stampNonlinear(el.b, r.ib, termsB);
            stampNonlinear(el.e, ie, termsE);
            break;
          }
          case "M": {
            const st = this.state.get(el.id);
            const r = this._mos(el, V(el.g), V(el.d), V(el.s));
            const hi = r.swapped ? el.s : el.d, lo = r.swapped ? el.d : el.s;
            const sign = r.sign;
            const vgsLo = V(el.g) - V(lo), vdsHi = V(hi) - V(lo);
            // Приводим к канонической форме: ток i_hi→lo = sign·I(vgs', vds'), где vgs'/vds' заданы для nmos в «нормализованных» напряжениях
            const vgsN = sign * vgsLo, vdsN = sign * vdsHi;
            const canon = this._mos({ ...el, polarity: "nmos" }, vgsN, vdsN, 0);
            const iCh = sign * canon.id; // ток от hi к lo
            const gm = canon.gm, gds = canon.gds;
            stampNonlinear(hi, iCh, [{ a: el.g, c: lo, g: gm, v0: vgsLo }, { a: hi, c: lo, g: gds, v0: vdsHi }]);
            stampNonlinear(lo, -iCh, [{ a: el.g, c: lo, g: -gm, v0: vgsLo }, { a: hi, c: lo, g: -gds, v0: vdsHi }]);
            st.vgs = vgsLo; st.vds = vdsHi;
            break;
          }
          case "LG": {
            const st = this.state.get(el.id), g = 1 / (el.rout ?? 50);
            addG(el.out, 0, g); addI(el.out, g * (st.q ? el.vdd ?? 5 : 0) * scale);
            break;
          }
          case "N555": {
            const st = this.state.get(el.id), g = 1 / (el.rout ?? 10);
            addG(el.out, el.gnd, g); addI(el.out, g * (st.q ? st.vhigh : st.vlow) * scale); addI(el.gnd, -g * (st.q ? st.vhigh : st.vlow) * scale);
            addG(el.dis, el.gnd, st.q ? 1e-9 : 0.1); // разрядный транзистор открыт при выходе LOW
            break;
          }
          case "O": {
            const rout = el.rout ?? 75, g = 1 / rout;
            const vd = V(el.np) - V(el.nm), { vt, dvt } = this._opamp(el, vd);
            if (el.ix) { // конечное GBW: усилитель → Rp → внутренний узел ix (C на землю) → буфер → Rвых
              const gp = 1 / (el.rp ?? 1000);
              stampNonlinear(el.ix, (V(el.ix) - vt) * gp, [{ a: el.ix, c: 0, g: gp, v0: V(el.ix) }, { a: el.np, c: el.nm, g: -dvt * gp, v0: vd }]);
              stampNonlinear(el.out, (V(el.out) - V(el.ix)) * g, [{ a: el.out, c: el.ix, g, v0: V(el.out) - V(el.ix) }]);
              break;
            }
            // ток, уходящий из выходного узла в прибор: (Vout − Vt(vd)) / Rout, линеаризация по Vout и vd
            stampNonlinear(el.out, (V(el.out) - vt) * g, [{ a: el.out, c: 0, g, v0: V(el.out) }, { a: el.np, c: el.nm, g: -dvt * g, v0: vd }]);
            break;
          }
          default: throw new Error(`Неизвестный элемент ${el.type}`);
        }
      }

      const xNew = Float64Array.from(b);
      if (!luSolve(A, xNew, n)) { this.warnings.push("Сингулярная матрица"); return false; }
      let ok = true;
      for (let i = 0; i < n; i++) {
        if (!Number.isFinite(xNew[i])) return false;
        const tol = this.reltol * Math.max(Math.abs(xNew[i]), Math.abs(x[i])) + (i < nb ? this.vntol : this.abstol);
        if (Math.abs(xNew[i] - x[i]) > tol) { ok = false; }
      }
      x = xNew;
      this.lastIterations = iter + 1;
      if (ok && iter > 0 && !limited) { this.x = x; return true; }
      if (!this._hasNonlinear() && iter >= 1) { this.x = x; return true; }
    }
    this.x = x;
    return false;
  }

  _hasNonlinear() {
    if (this._nl === undefined) this._nl = this.circuit.elements.some((e) => e.type === "D" || e.type === "Q" || e.type === "M" || e.type === "O");
    return this._nl;
  }
}
