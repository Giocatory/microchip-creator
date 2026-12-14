import { Circuit, AnalogSimulator } from "./spice/Solver.js";
import { getBoard } from "../../data/boards.js";
import { bjtParams, mosParams, diodeParams, ledVf, opampParams, ZENER_PARTS } from "../../data/parts.js";
import { NET_ONLY_TYPES, DUAL_MODE_TYPES, PROBE_TYPES, MICROCONTROLLER_TYPES, LOGIC_COMPONENT_TYPES } from "../../data/components.js";

const DIODE_KINDS = {
  silicon: { is: 2.52e-9, n: 1.752 },
  rectifier: { is: 7.0e-9, n: 1.8 },
  schottky: { is: 3.0e-7, n: 1.05 }
};
const num = (value, fallback) => (Number.isFinite(Number(value)) && value !== "" && value !== null ? Number(value) : fallback);

/** Параметры светодиода: Is подбирается так, чтобы прямое падение при 10 мА было равно vf. */
export function ledParams(vf = 2.0) {
  const n = 2, vt = 0.025852;
  return { n, is: 0.01 / Math.exp(vf / (n * vt)) };
}

/** Определяет, какие компоненты и узлы решаются SPICE-ядром (остальное остаётся в цифровой модели). */
export function analyzeAnalogDomain(graph, netMap) {
  const groundRoots = new Set();
  for (const component of graph.components.values()) {
    for (const pin of component.pins) {
      if (component.type === "ground" || (MICROCONTROLLER_TYPES.has(component.type) && getBoard(component.type)?.isGround(pin.name))) groundRoots.add(netMap.find(pin.id));
    }
  }
  const solved = new Set();
  const analogRoots = new Set();   // все узлы, в которых есть аналоговые элементы (включая землю)
  const signalRoots = new Set();   // только «сигнальные» узлы: именно они переводят нагрузки в аналоговый режим
  const touch = (component) => {
    for (const pin of component.pins) {
      const root = netMap.find(pin.id);
      analogRoots.add(root);
      if (!groundRoots.has(root)) signalRoots.add(root);
    }
  };
  for (const component of graph.components.values()) {
    if (NET_ONLY_TYPES.has(component.type)) { solved.add(component.id); touch(component); }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const component of graph.components.values()) {
      const isGate = LOGIC_COMPONENT_TYPES.has(component.type);
      if (solved.has(component.id) || !(DUAL_MODE_TYPES.has(component.type) || isGate)) continue;
      // вентиль уходит в SPICE только если его ВХОД подключён к аналоговому узлу (обратная связь без задержки такта)
      const triggers = isGate ? component.pins.filter((pin) => pin.direction === "input") : component.pins;
      if (triggers.some((pin) => signalRoots.has(netMap.find(pin.id)))) { solved.add(component.id); touch(component); changed = true; }
    }
  }
  const probes = [...graph.components.values()].filter((component) => PROBE_TYPES.has(component.type));
  return { solved, analogRoots, signalRoots, groundRoots, probes };
}

/** Строит SPICE-нетлист схемы и решает его. */
export class MixedSignalBridge {
  constructor() { this.previous = null; this.lastCircuit = null; }

  reset() { this.previous = null; }

  buildCircuit({ graph, netMap, domain, getDrive }) {
    const circuit = new Circuit();
    const elementsByComponent = new Map();
    const driveElements = new Map(); // pinId → element id
    const nodeOfPin = (pin) => {
      const root = netMap.find(pin.id);
      return domain.groundRoots.has(root) ? 0 : circuit.node(`n${root}`);
    };
    const add = (component, element) => {
      circuit.add(element);
      if (!elementsByComponent.has(component.id)) elementsByComponent.set(component.id, []);
      elementsByComponent.get(component.id).push(element.id);
      return element;
    };

    for (const component of graph.components.values()) {
      if (!domain.solved.has(component.id)) continue;
      const P = (name) => { const pin = component.getPin(name); return pin ? nodeOfPin(pin) : null; };
      const props = component.properties || {};
      const id = component.id;
      switch (component.type) {
        case "resistor": add(component, { type: "R", id, n1: P("A"), n2: P("B"), value: Math.max(1e-3, num(props.resistance, 220)) }); break;
        case "capacitor": add(component, { type: "C", id, n1: P("A"), n2: P("B"), value: Math.max(1e-12, num(props.capacitance, 100) * 1e-6) }); break;
        case "inductor": add(component, { type: "L", id, n1: P("A"), n2: P("B"), value: Math.max(1e-9, num(props.inductance, 10) * 1e-3) }); break;
        case "diode": add(component, { type: "D", id, n1: P("ANODE"), n2: P("CATHODE"), ...(diodeParams(props.part) || DIODE_KINDS[props.kind] || DIODE_KINDS.silicon) }); break;
        case "zener-diode": add(component, { type: "D", id, n1: P("ANODE"), n2: P("CATHODE"), ...DIODE_KINDS.silicon, bv: Math.max(1, ZENER_PARTS[props.part] ?? num(props.zenerVoltage, 5.1)) }); break;
        case "led": add(component, { type: "D", id, n1: P("ANODE"), n2: P("CATHODE"), ...ledParams(ledVf(props.color)) }); break;
        case "rgb-led":
          add(component, { type: "D", id: `${id}#R`, n1: P("R"), n2: P("GND"), ...ledParams(1.9) });
          add(component, { type: "D", id: `${id}#G`, n1: P("G"), n2: P("GND"), ...ledParams(3.0) });
          add(component, { type: "D", id: `${id}#B`, n1: P("B"), n2: P("GND"), ...ledParams(3.1) });
          break;
        case "seven-segment":
          for (const seg of ["A", "B", "C", "D", "E", "F", "G"]) add(component, { type: "D", id: `${id}#${seg}`, n1: P(seg), n2: P("GND"), ...ledParams(2.0) });
          break;
        case "motor": {
          const mid = circuit.node(`mid:${id}`);
          add(component, { type: "R", id: `${id}#R`, n1: P("+"), n2: mid, value: 15 });
          add(component, { type: "L", id: `${id}#L`, n1: mid, n2: P("−"), value: 2e-3 });
          break;
        }
        case "fan": add(component, { type: "R", id, n1: P("+"), n2: P("−"), value: 35 }); break;
        case "buzzer": add(component, { type: "R", id, n1: P("+"), n2: P("−"), value: 100 }); break;
        case "potentiometer": {
          const position = Math.min(1, Math.max(0, num(props.value, 512) / 1023));
          add(component, { type: "R", id: `${id}#1`, n1: P("VCC"), n2: P("SIG"), value: Math.max(1, 10000 * (1 - position)) });
          add(component, { type: "R", id: `${id}#2`, n1: P("SIG"), n2: P("GND"), value: Math.max(1, 10000 * position) });
          break;
        }
        case "transistor-npn": add(component, { type: "Q", id, c: P("C"), b: P("B"), e: P("E"), polarity: "npn", ...bjtParams(props.part, num(props.beta, 100)) }); break;
        case "transistor-pnp": add(component, { type: "Q", id, c: P("C"), b: P("B"), e: P("E"), polarity: "pnp", ...bjtParams(props.part, num(props.beta, 100)) }); break;
        case "mosfet-n": add(component, { type: "M", id, d: P("D"), g: P("G"), s: P("S"), polarity: "nmos", ...mosParams(props.part, num(props.vth, 2)) }); break;
        case "mosfet-p": add(component, { type: "M", id, d: P("D"), g: P("G"), s: P("S"), polarity: "pmos", ...mosParams(props.part, num(props.vth, 2)) }); break;
        case "voltage-source": add(component, { type: "V", id, n1: P("+"), n2: P("−"), value: num(props.voltage, 9) }); break;
        case "signal-generator":
          add(component, { type: "V", id, n1: P("OUT"), n2: P("GND"), wave: { kind: props.waveform || "sine", amp: num(props.amplitude, 2.5), freq: Math.max(0.01, num(props.frequency, 50)), offset: num(props.offset, 2.5) } });
          break;
        case "switch-spst": add(component, { type: "S", id, n1: P("A"), n2: P("B"), closed: props.closed === true || props.closed === "true", ron: 0.01, roff: 1e9 }); break;
        case "op-amp": {
          const spec = opampParams(props.part, num(props.supplyHigh, 5), num(props.supplyLow, 0));
          const element = { type: "O", id, np: P("IN+"), nm: P("IN−"), out: P("OUT"), vh: spec.vh, vl: spec.vl, gain: spec.gain, rout: 75 };
          if (spec.gbw) { // доминирующий полюс fp = GBW / A0: Rp·Cp = 1 / (2π·fp)
            element.ix = circuit.node(`pole:${id}`); element.rp = 1000;
            add(component, element);
            add(component, { type: "C", id: `${id}#pole`, n1: element.ix, n2: 0, value: 1 / (2 * Math.PI * (spec.gbw / spec.gain) * element.rp) });
          } else add(component, element);
          break;
        }
        case "ic-555": {
          const wired = (name) => (component.getPin(name)?.connections.size ?? 0) > 0;
          add(component, { type: "N555", id, trig: P("TRIG"), thr: P("THR"), reset: wired("RESET") ? P("RESET") : null, ctrl: wired("CTRL") ? P("CTRL") : null, out: P("OUT"), dis: P("DIS"), vcc: P("VCC"), gnd: P("GND"), rout: 10 });
          break;
        }
        case "gate-and": case "gate-or": case "gate-nand": case "gate-nor": case "gate-xor": case "gate-xnor":
          add(component, { type: "LG", id, fn: component.type, ins: [P("A"), P("B")], out: P("OUT"), vdd: 5, rout: 50 }); break;
        case "gate-not": case "buffer-gate":
          add(component, { type: "LG", id, fn: component.type, ins: [P("IN")], out: P("OUT"), vdd: 5, rout: 50 }); break;
        case "ammeter": add(component, { type: "R", id, n1: P("A"), n2: P("B"), value: 0.001 }); break;
        default: break;
      }
    }

    // Цифровые драйверы (выходы MCU, затворы, источники питания, кнопки) → источники Тевенина.
    for (const root of domain.analogRoots) {
      if (domain.groundRoots.has(root)) continue;
      for (const pinId of netMap.groups.get(root) || []) {
        const pin = graph.getPin(pinId);
        const component = pin && graph.getComponent(pin.componentId);
        if (!component || domain.solved.has(component.id)) continue;
        const drive = getDrive(pin, component);
        if (!drive) continue;
        const element = circuit.add({ type: "T", id: `T:${pin.id}`, n1: nodeOfPin(pin), v: drive.v, r: drive.r, wave: drive.wave });
        driveElements.set(pin.id, element.id);
      }
    }
    return { circuit, elementsByComponent, driveElements, nodeOfPin };
  }

  /** Решает схему на интервале dtSeconds. Возвращает карту напряжений пинов и токи элементов. */
  solve({ graph, netMap, domain, getDrive, dtSeconds, onSample }) {
    const built = this.buildCircuit({ graph, netMap, domain, getDrive });
    const sim = new AnalogSimulator(built.circuit);
    const first = !this.previous;
    if (this.previous) {
      for (const [id, state] of sim.state) {
        const old = this.previous.sim.state.get(id);
        if (old) Object.assign(state, old);
      }
      for (const [name, index] of built.circuit.nodeNames) {
        const oldIndex = this.previous.circuit.nodeNames.get(name);
        if (index > 0 && oldIndex > 0) sim.x[index - 1] = this.previous.sim.x[oldIndex - 1];
      }
      sim.time = this.previous.sim.time;
    } else if (built.circuit.elements.some((e) => e.type === "D" || e.type === "Q" || e.type === "M")) {
      sim.dcOperatingPoint();
      for (const el of built.circuit.elements) {
        if (el.type === "C") { sim.state.get(el.id).v = 0; }
        if (el.type === "L") { sim.state.get(el.id).i = 0; }
      }
    }

    // шаг ограничиваем самой быстрой формой сигнала (≥ 40 точек на период)
    let fastest = 0;
    for (const el of built.circuit.elements) if (el.wave?.freq) fastest = Math.max(fastest, el.wave.freq);
    const behavioral = built.circuit.elements.some((e) => e.type === "LG" || e.type === "N555");
    const maxSteps = behavioral ? 20000 : 6000;
    let dtMax = fastest ? 1 / (fastest * 40) : undefined;
    if (dtMax && dtSeconds / dtMax > maxSteps) dtMax = dtSeconds / maxSteps;
    const steps = sim.advance(dtSeconds, { maxSteps, dtMax, onStep: onSample ? (t, s) => onSample(t, (node) => s.v(node), built) : undefined });
    if (first && sim.nonConverged > 0 && !sim.dcOperatingPoint()) sim.warnings.push("Нет сходимости на первом шаге");

    this.previous = { sim, circuit: built.circuit };
    const pinVoltage = new Map();
    for (const root of domain.analogRoots) {
      for (const pinId of netMap.groups.get(root) || []) { const index = built.circuit.nodeNames.get(`n${root}`); pinVoltage.set(pinId, domain.groundRoots.has(root) || index === undefined ? 0 : sim.v(index)); }
    }
    const currents = new Map();
    for (const [componentId, ids] of built.elementsByComponent) currents.set(componentId, ids.map((id) => sim.current(id)));
    const driveCurrents = new Map();
    for (const [pinId, elementId] of built.driveElements) driveCurrents.set(pinId, sim.current(elementId));
    this.lastCircuit = built.circuit;
    return { pinVoltage, currents, driveCurrents, steps, iterations: sim.lastIterations, time: sim.time, nonConverged: sim.nonConverged, warnings: sim.warnings, built };
  }
}
