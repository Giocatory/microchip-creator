import { Circuit, AnalogSimulator } from "./Solver.js";
import { NetMap } from "../NetMap.js";
import { MixedSignalBridge, analyzeAnalogDomain } from "../MixedSignal.js";

const SUFFIX = { t: 1e12, g: 1e9, meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6, µ: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };

export function parseSpiceNumber(text) {
  const match = String(text).trim().toLowerCase().match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(meg|[tgkmunpfµ])?[a-z]*$/);
  if (!match) throw new Error(`SPICE: не удалось разобрать число «${text}»`);
  return Number(match[1]) * (match[2] ? SUFFIX[match[2]] : 1);
}

const fmt = (value) => {
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 1e6 || abs < 1e-3) return value.toExponential(6).replace(/\.?0+e/, "e");
  return String(Number(value.toPrecision(7)));
};

/** Экспорт текущей схемы в стандартный SPICE-нетлист (совместим с ngspice/LTspice). */
export function exportSpice(graph, { title = "Microchip Creator schematic", getDrive = null, stopTime = 0.1, step = 1e-4 } = {}) {
  const netMap = new NetMap(graph);
  const domain = analyzeAnalogDomain(graph, netMap);
  const bridge = new MixedSignalBridge();
  const defaultDrive = (pin, component) => {
    if (component.type === "power-5v") return { v: 5, r: 0.01 };
    if (component.type === "power-3v3") return { v: 3.3, r: 0.01 };
    if (component.type === "button" || component.type === "toggle-switch") return { v: component.properties?.buttonState === "HIGH" ? 5 : 0, r: 1 };
    return null;
  };
  const { circuit } = bridge.buildCircuit({ graph, netMap, domain, getDrive: getDrive || defaultDrive });
  const names = new Map([[0, "0"]]);
  for (const [, index] of circuit.nodeNames) if (!names.has(index)) names.set(index, `N${index}`);
  const N = (index) => names.get(index) ?? `N${index}`;
  const safe = (id) => String(id).replace(/[^A-Za-z0-9_]/g, "_");
  const lines = [`* ${title}`, `* Сгенерировано Microchip Creator: SPICE-ядро (MNA, Newton–Raphson, trapezoidal)`];
  const models = new Set();
  let counter = 0;
  for (const el of circuit.elements) {
    const name = safe(el.id);
    switch (el.type) {
      case "R": lines.push(`R${name} ${N(el.n1)} ${N(el.n2)} ${fmt(el.value)}`); break;
      case "C": lines.push(`C${name} ${N(el.n1)} ${N(el.n2)} ${fmt(el.value)} IC=${fmt(el.ic || 0)}`); break;
      case "L": lines.push(`L${name} ${N(el.n1)} ${N(el.n2)} ${fmt(el.value)} IC=${fmt(el.ic || 0)}`); break;
      case "V": lines.push(`V${name} ${N(el.n1)} ${N(el.n2)} ${waveCard(el)}`); break;
      case "I": lines.push(`I${name} ${N(el.n1)} ${N(el.n2)} DC ${fmt(el.value)}`); break;
      case "S": lines.push(`R${name} ${N(el.n1)} ${N(el.n2)} ${fmt(el.closed ? (el.ron ?? 0.01) : (el.roff ?? 1e9))}`); break;
      case "T": {
        counter += 1;
        const mid = `D${counter}`;
        lines.push(`VDRV${counter} ${mid} 0 ${el.wave ? waveCard({ wave: el.wave }) : `DC ${fmt(el.v)}`}`);
        lines.push(`RDRV${counter} ${mid} ${N(el.n1)} ${fmt(el.r)}`);
        break;
      }
      case "D": {
        const model = `D_${fmt(el.is)}_${fmt(el.n ?? 1)}${el.bv ? `_BV${fmt(el.bv)}` : ""}`.replace(/[^A-Za-z0-9_]/g, "_");
        models.add(`.model ${model} D(IS=${fmt(el.is ?? 1e-14)} N=${fmt(el.n ?? 1)}${el.bv ? ` BV=${fmt(el.bv)} IBV=${fmt(el.ibv ?? 5e-3)}` : ""})`);
        lines.push(`D${name} ${N(el.n1)} ${N(el.n2)} ${model}`);
        break;
      }
      case "Q": {
        const kind = el.polarity === "pnp" ? "PNP" : "NPN";
        const model = `${kind}_BF${fmt(el.bf ?? 100)}`.replace(/[^A-Za-z0-9_]/g, "_");
        models.add(`.model ${model} ${kind}(IS=${fmt(el.is ?? 1e-14)} BF=${fmt(el.bf ?? 100)} BR=${fmt(el.br ?? 1)})`);
        lines.push(`Q${name} ${N(el.c)} ${N(el.b)} ${N(el.e)} ${model}`);
        break;
      }
      case "M": {
        const kind = el.polarity === "pmos" ? "PMOS" : "NMOS";
        const model = `${kind}_VTO${fmt(el.vth ?? 2)}`.replace(/[^A-Za-z0-9_]/g, "_");
        models.add(`.model ${model} ${kind}(LEVEL=1 VTO=${fmt(el.polarity === "pmos" ? -(el.vth ?? 2) : (el.vth ?? 2))} KP=${fmt(el.kp ?? 0.1)} LAMBDA=${fmt(el.lambda ?? 0.01)})`);
        lines.push(`M${name} ${N(el.d)} ${N(el.g)} ${N(el.s)} ${N(el.s)} ${model}`);
        break;
      }
      case "O": {
        const mid = (el.vh + el.vl) / 2, half = Math.max(1e-3, (el.vh - el.vl) / 2);
        lines.push(`B${name} OA_${name} 0 V = ${fmt(mid)} + ${fmt(half)}*tanh(${fmt(el.gain ?? 1e5)}*(V(${N(el.np)})-V(${N(el.nm)}))/${fmt(half)})`);
        lines.push(`ROUT${name} OA_${name} ${N(el.out)} ${fmt(el.rout ?? 75)}`);
        break;
      }
      default: break;
    }
  }
  lines.push(...models, ".op", `.tran ${fmt(step)} ${fmt(stopTime)} UIC`, ".end");
  return lines.join("\n");
}

function waveCard(el) {
  const w = el.wave;
  if (!w) return `DC ${fmt(el.value ?? 0)}`;
  if (w.kind === "sine") return `SIN(${fmt(w.offset || 0)} ${fmt(w.amp ?? 1)} ${fmt(w.freq || 1)})`;
  if (w.kind === "pulse") { const period = 1 / (w.freq || 1); return `PULSE(${fmt(w.low ?? 0)} ${fmt(w.high ?? 5)} 0 1n 1n ${fmt(period * (w.duty ?? 0.5))} ${fmt(period)})`; }
  if (w.kind === "square") { const period = 1 / (w.freq || 1); return `PULSE(${fmt((w.offset || 0) - (w.amp ?? 1))} ${fmt((w.offset || 0) + (w.amp ?? 1))} 0 1n 1n ${fmt(period / 2)} ${fmt(period)})`; }
  if (w.kind === "triangle") { const period = 1 / (w.freq || 1); return `PULSE(${fmt((w.offset || 0) - (w.amp ?? 1))} ${fmt((w.offset || 0) + (w.amp ?? 1))} 0 ${fmt(period / 2)} ${fmt(period / 2)} 1n ${fmt(period)})`; }
  if (w.kind === "sawtooth") { const period = 1 / (w.freq || 1); return `PULSE(${fmt((w.offset || 0) - (w.amp ?? 1))} ${fmt((w.offset || 0) + (w.amp ?? 1))} 0 ${fmt(period)} 1n 1n ${fmt(period * 2)})`; }
  return `DC ${fmt(el.value ?? 0)}`;
}

/** Разбор SPICE-нетлиста (R, C, L, V, I, D, Q, M, .model) в Circuit для AnalogSimulator. */
export function parseSpice(text) {
  const logical = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/;.*$/, "").trim();
    if (!line || line.startsWith("*")) continue;
    if (line.startsWith("+") && logical.length) logical[logical.length - 1] += ` ${line.slice(1)}`;
    else logical.push(line);
  }
  const circuit = new Circuit();
  const models = new Map();
  const directives = [];
  const elementLines = [];
  for (const line of logical) {
    if (line.startsWith(".")) {
      const lower = line.toLowerCase();
      if (lower.startsWith(".model")) {
        const m = line.match(/^\.model\s+(\S+)\s+(\w+)\s*\(?([^)]*)\)?/i);
        if (m) {
          const params = {};
          for (const pair of m[3].split(/\s+/).filter(Boolean)) { const [k, v] = pair.split("="); if (v !== undefined) params[k.toUpperCase()] = parseSpiceNumber(v); }
          models.set(m[1].toLowerCase(), { kind: m[2].toUpperCase(), params });
        }
      } else directives.push(line);
    } else elementLines.push(line);
  }
  for (const line of elementLines) {
    const tokens = line.replace(/\(([^)]*)\)/g, (_, inner) => ` (${inner.replace(/\s+/g, ",")}) `).split(/\s+/).filter(Boolean);
    const id = tokens[0];
    const node = (index) => circuit.node(tokens[index]);
    switch (id[0].toUpperCase()) {
      case "R": circuit.add({ type: "R", id, n1: node(1), n2: node(2), value: parseSpiceNumber(tokens[3]) }); break;
      case "C": { const ic = tokens.find((t) => /^ic=/i.test(t)); circuit.add({ type: "C", id, n1: node(1), n2: node(2), value: parseSpiceNumber(tokens[3]), ic: ic ? parseSpiceNumber(ic.slice(3)) : 0 }); break; }
      case "L": { const ic = tokens.find((t) => /^ic=/i.test(t)); circuit.add({ type: "L", id, n1: node(1), n2: node(2), value: parseSpiceNumber(tokens[3]), ic: ic ? parseSpiceNumber(ic.slice(3)) : 0 }); break; }
      case "V": case "I": {
        const rest = tokens.slice(3).join(" ");
        const el = { type: id[0].toUpperCase(), id, n1: node(1), n2: node(2), value: 0 };
        const sin = rest.match(/sin\s*\(([^)]*)\)/i), pulse = rest.match(/pulse\s*\(([^)]*)\)/i), dc = rest.match(/(?:dc\s+)?([+-]?[\d.]+(?:e[+-]?\d+)?[a-zµ]*)/i);
        if (sin) { const [off, amp, freq] = sin[1].split(",").map(parseSpiceNumber); el.wave = { kind: "sine", offset: off, amp, freq }; }
        else if (pulse) { const [low, high, , , , width, period] = pulse[1].split(",").map(parseSpiceNumber); el.wave = { kind: "pulse", low, high, freq: 1 / period, duty: width / period }; }
        else if (dc) el.value = parseSpiceNumber(dc[1]);
        circuit.add(el);
        break;
      }
      case "D": {
        const model = models.get(String(tokens[3]).toLowerCase());
        const p = model?.params || {};
        circuit.add({ type: "D", id, n1: node(1), n2: node(2), is: p.IS ?? 1e-14, n: p.N ?? 1, bv: p.BV, ibv: p.IBV });
        break;
      }
      case "Q": {
        const model = models.get(String(tokens[4]).toLowerCase());
        const p = model?.params || {};
        circuit.add({ type: "Q", id, c: node(1), b: node(2), e: node(3), polarity: model?.kind === "PNP" ? "pnp" : "npn", is: p.IS ?? 1e-14, bf: p.BF ?? 100, br: p.BR ?? 1 });
        break;
      }
      case "M": {
        const model = models.get(String(tokens[5]).toLowerCase());
        const p = model?.params || {};
        const pmos = model?.kind === "PMOS";
        circuit.add({ type: "M", id, d: node(1), g: node(2), s: node(3), polarity: pmos ? "pmos" : "nmos", vth: Math.abs(p.VTO ?? 2), kp: p.KP ?? 0.1, lambda: p.LAMBDA ?? 0.01 });
        break;
      }
      default: throw new Error(`SPICE: элемент ${id} не поддерживается`);
    }
  }
  return { circuit, directives };
}

/** Удобный запуск: .op (рабочая точка). Возвращает карту «узел → напряжение». */
export function runSpiceOperatingPoint(text) {
  const { circuit } = parseSpice(text);
  const sim = new AnalogSimulator(circuit);
  const ok = sim.dcOperatingPoint();
  const result = {};
  for (const [name, index] of circuit.nodeNames) if (index > 0) result[name] = sim.v(index);
  return { ok, voltages: result };
}
