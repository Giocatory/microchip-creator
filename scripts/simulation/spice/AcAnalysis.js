import { AnalogSimulator } from "./Solver.js";

/** Комплексное решение (Гаусс с выбором главного элемента). A: n×n массивы re/im (плоские), b: re/im. */
function complexSolve(Are, Aim, bre, bim, n) {
  for (let k = 0; k < n; k++) {
    let p = k, max = Math.hypot(Are[k * n + k], Aim[k * n + k]);
    for (let i = k + 1; i < n; i++) { const m = Math.hypot(Are[i * n + k], Aim[i * n + k]); if (m > max) { max = m; p = i; } }
    if (max < 1e-300) return false;
    if (p !== k) {
      for (let j = 0; j < n; j++) {
        [Are[k * n + j], Are[p * n + j]] = [Are[p * n + j], Are[k * n + j]];
        [Aim[k * n + j], Aim[p * n + j]] = [Aim[p * n + j], Aim[k * n + j]];
      }
      [bre[k], bre[p]] = [bre[p], bre[k]]; [bim[k], bim[p]] = [bim[p], bim[k]];
    }
    const dr = Are[k * n + k], di = Aim[k * n + k], den = dr * dr + di * di;
    for (let i = k + 1; i < n; i++) {
      const fr = (Are[i * n + k] * dr + Aim[i * n + k] * di) / den;
      const fi = (Aim[i * n + k] * dr - Are[i * n + k] * di) / den;
      if (fr === 0 && fi === 0) continue;
      for (let j = k; j < n; j++) {
        Are[i * n + j] -= fr * Are[k * n + j] - fi * Aim[k * n + j];
        Aim[i * n + j] -= fr * Aim[k * n + j] + fi * Are[k * n + j];
      }
      bre[i] -= fr * bre[k] - fi * bim[k];
      bim[i] -= fr * bim[k] + fi * bre[k];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    let sr = bre[i], si = bim[i];
    for (let j = i + 1; j < n; j++) {
      sr -= Are[i * n + j] * bre[j] - Aim[i * n + j] * bim[j];
      si -= Are[i * n + j] * bim[j] + Aim[i * n + j] * bre[j];
    }
    const dr = Are[i * n + i], di = Aim[i * n + i], den = dr * dr + di * di;
    bre[i] = (sr * dr + si * di) / den; bim[i] = (si * dr - sr * di) / den;
  }
  return true;
}

/**
 * Малосигнальный частотный анализ (.AC): рабочая точка → линеаризация нелинейных элементов → комплексная MNA на каждой частоте.
 * sourceId — элемент V с единичной AC-амплитудой; остальные источники и цифровые драйверы по AC «заземлены».
 * Возвращает [{ f, nodes: Map(nodeIndex → {mag, db, phase}) }].
 */
export function acSweep(circuit, { sourceId, fStart = 1, fStop = 1e6, pointsPerDecade = 20 } = {}) {
  const source = circuit.elements.find((el) => el.id === sourceId && el.type === "V");
  if (!source) throw new Error("AC: не найден источник напряжения для анализа");
  const sim = new AnalogSimulator(circuit);
  sim.dcOperatingPoint();
  const nb = sim.nodeCount - 1, n = sim.size;
  const results = [];
  const decades = Math.log10(fStop / fStart);
  const count = Math.max(2, Math.round(decades * pointsPerDecade) + 1);
  for (let step = 0; step < count; step++) {
    const f = fStart * 10 ** (decades * step / (count - 1));
    const w = 2 * Math.PI * f;
    const Are = new Float64Array(n * n), Aim = new Float64Array(n * n), bre = new Float64Array(n), bim = new Float64Array(n);
    const ix = (node) => node - 1;
    const addY = (a, c, gr, gi) => {
      if (a > 0) { Are[ix(a) * n + ix(a)] += gr; Aim[ix(a) * n + ix(a)] += gi; }
      if (c > 0) { Are[ix(c) * n + ix(c)] += gr; Aim[ix(c) * n + ix(c)] += gi; }
      if (a > 0 && c > 0) { Are[ix(a) * n + ix(c)] -= gr; Aim[ix(a) * n + ix(c)] -= gi; Are[ix(c) * n + ix(a)] -= gr; Aim[ix(c) * n + ix(a)] -= gi; }
    };
    // линеаризованная крутизна: ток, вытекающий из узла `node` в прибор, += g·(V(a)−V(c))
    const addGm = (node, a, c, g) => {
      if (node === 0) return;
      if (a > 0) Are[ix(node) * n + ix(a)] += g;
      if (c > 0) Are[ix(node) * n + ix(c)] -= g;
    };
    for (let i = 0; i < nb; i++) Are[i * n + i] += 1e-12;
    for (const el of circuit.elements) {
      switch (el.type) {
        case "R": addY(el.n1, el.n2, 1 / Math.max(el.value, 1e-9), 0); break;
        case "S": addY(el.n1, el.n2, 1 / (el.closed ? (el.ron ?? 0.01) : (el.roff ?? 1e9)), 0); break;
        case "T": addY(el.n1, 0, 1 / Math.max(el.r, 1e-3), 0); break;
        case "C": addY(el.n1, el.n2, 0, w * el.value); break;
        case "V": case "L": {
          const k = nb + sim.branchIndex.get(el.id);
          if (el.n1 > 0) { Are[ix(el.n1) * n + k] += 1; Are[k * n + ix(el.n1)] += 1; }
          if (el.n2 > 0) { Are[ix(el.n2) * n + k] -= 1; Are[k * n + ix(el.n2)] -= 1; }
          if (el.type === "L") Aim[k * n + k] -= w * el.value;
          else if (el === source) bre[k] = 1;
          break;
        }
        case "D": {
          const { g } = sim._diode(el, sim.v(el.n1) - sim.v(el.n2));
          addY(el.n1, el.n2, g, 0);
          break;
        }
        case "Q": {
          const r = sim._bjt(el, sim.v(el.b) - sim.v(el.e), sim.v(el.b) - sim.v(el.c));
          addGm(el.c, el.b, el.e, r.gcbe); addGm(el.c, el.b, el.c, r.gcbc);
          addGm(el.b, el.b, el.e, r.gbbe); addGm(el.b, el.b, el.c, r.gbbc);
          addGm(el.e, el.b, el.e, -(r.gcbe + r.gbbe)); addGm(el.e, el.b, el.c, -(r.gcbc + r.gbbc));
          break;
        }
        case "M": {
          const r = sim._mos(el, sim.v(el.g), sim.v(el.d), sim.v(el.s));
          const hi = r.swapped ? el.s : el.d, lo = r.swapped ? el.d : el.s;
          const canon = sim._mos({ ...el, polarity: "nmos" }, r.sign * (sim.v(el.g) - sim.v(lo)), r.sign * (sim.v(hi) - sim.v(lo)), 0);
          addGm(hi, el.g, lo, canon.gm); addGm(hi, hi, lo, canon.gds);
          addGm(lo, el.g, lo, -canon.gm); addGm(lo, hi, lo, -canon.gds);
          break;
        }
        case "LG": addY(el.out, 0, 1 / (el.rout ?? 50), 0); break;
        case "N555": addY(el.out, el.gnd, 1 / (el.rout ?? 10), 0); addY(el.dis, el.gnd, 1e-9, 0); break;
        case "O": {
          const rout = el.rout ?? 75, vd = sim.v(el.np) - sim.v(el.nm), { dvt } = sim._opamp(el, vd);
          if (el.ix) {
            const gp = 1 / (el.rp ?? 1000);
            addY(el.ix, 0, gp, 0); addGm(el.ix, el.np, el.nm, -dvt * gp);
            addY(el.out, 0, 1 / rout, 0); addGm(el.out, el.out, el.ix, 1 / rout); // выход повторяет ix через Rвых
            addGm(el.out, el.ix, 0, -1 / rout);
            break;
          }
          addY(el.out, 0, 1 / rout, 0);
          addGm(el.out, el.np, el.nm, -dvt / rout);
          break;
        }
        default: break;
      }
    }
    if (!complexSolve(Are, Aim, bre, bim, n)) throw new Error(`AC: сингулярная матрица на ${f.toFixed(1)} Гц`);
    const nodes = new Map();
    for (let node = 1; node <= nb; node++) {
      const re = bre[node - 1], im = bim[node - 1], mag = Math.hypot(re, im);
      nodes.set(node, { mag, db: 20 * Math.log10(Math.max(mag, 1e-18)), phase: Math.atan2(im, re) * 180 / Math.PI });
    }
    results.push({ f, nodes });
  }
  return results;
}
