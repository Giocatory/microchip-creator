import { Component } from "../models/Component.js";
import { Wire } from "../models/Wire.js";
import { ANALOG_ELEMENT_TYPES } from "../../data/components.js";

export class CircuitGraph {
  constructor() {
    this.components = new Map();
    this.wires = new Map();
    this.pins = new Map();
  }

  addComponent(component) {
    if (!(component instanceof Component)) throw new TypeError("Ожидается экземпляр Component.");
    if (this.components.has(component.id)) throw new Error(`Компонент ${component.id} уже существует.`);
    this.components.set(component.id, component);
    component.pins.forEach((pin) => {
      if (this.pins.has(pin.id)) throw new Error(`Пин ${pin.id} уже существует.`);
      this.pins.set(pin.id, pin);
    });
    return component;
  }

  removeComponent(componentId) {
    const component = this.components.get(componentId);
    if (!component) return false;

    const pinIds = new Set(component.pins.map((pin) => pin.id));
    [...this.wires.values()].forEach((wire) => {
      if (pinIds.has(wire.fromPinId) || pinIds.has(wire.toPinId)) this.removeWire(wire.id);
    });

    component.pins.forEach((pin) => this.pins.delete(pin.id));
    this.components.delete(componentId);
    return true;
  }

  getComponent(componentId) {
    return this.components.get(componentId) || null;
  }

  getPin(pinId) {
    return this.pins.get(pinId) || null;
  }

  addWire(firstPinOrId, secondPinOrId, { id = createId("wire"), points = [], style = "smooth" } = {}) {
    const first = typeof firstPinOrId === "string" ? this.getPin(firstPinOrId) : firstPinOrId;
    const second = typeof secondPinOrId === "string" ? this.getPin(secondPinOrId) : secondPinOrId;
    if (!first || !second) throw new Error("Не удалось найти один из выбранных пинов.");
    if (first.id === second.id) throw new Error("Нельзя соединить пин сам с собой.");
    if (first.componentId === second.componentId && !(this.isNetPin(first) && this.isNetPin(second))) throw new Error("Нельзя соединять пины одного компонента.");
    if (this.wires.has(id)) throw new Error(`Соединение ${id} уже существует.`);

    // Пины аналоговых элементов (R, C, L, диоды, транзисторы, приборы...) образуют настоящие узлы цепи:
    // к ним можно подключать любые пины и сколько угодно проводов.
    const netPinInvolved = this.isNetPin(first) || this.isNetPin(second);
    let from, to;
    try {
      ({ from, to } = this._orientPins(first, second));
    } catch (error) {
      if (!netPinInvolved) throw error;
      ({ from, to } = this._orientLoose(first, second));
    }

    if (to.connections.size > 0 && !this.isNetPin(to)) {
      // Вход обычного цифрового компонента допускает только один ЦИФРОВОЙ источник (output).
      const hasDigitalSource = [...to.connections].some((wireId) => {
        const wire = this.wires.get(wireId);
        const other = this.getPin(wire.fromPinId === to.id ? wire.toPinId : wire.fromPinId);
        return other?.direction === "output" && !this.isNetPin(other);
      });
      if (hasDigitalSource && from.direction === "output") {
        throw new Error(`Вход ${to.name} уже подключён. У одного входа может быть только один источник.`);
      }
      if (!netPinInvolved && !hasDigitalSource) {
        throw new Error(`Вход ${to.name} уже подключён. У одного входа может быть только один источник.`);
      }
    }
    const duplicate = [...this.wires.values()].some((wire) =>
      wire.fromPinId === from.id && wire.toPinId === to.id
    );
    if (duplicate) throw new Error("Такое соединение уже существует.");

    const wire = new Wire({ id, fromPinId: from.id, toPinId: to.id, points, style });
    this.wires.set(wire.id, wire);
    from.connections.add(wire.id);
    to.connections.add(wire.id);
    return wire;
  }

  /** Пин «узлового» типа: аналоговый элемент или универсальный inout. */
  isNetPin(pin) {
    if (!pin) return false;
    const component = this.components.get(pin.componentId);
    return pin.direction === "inout" || ANALOG_ELEMENT_TYPES.has(component?.type);
  }

  /** Ориентация без требований «выход → вход»: источник (output) всегда слева, иначе порядок как задан. */
  _orientLoose(first, second) {
    if (second.direction === "output" && first.direction !== "output") return { from: second, to: first };
    return { from: first, to: second };
  }

  _orientPins(first, second) {
    const firstOut = first.direction === "output";
    const secondOut = second.direction === "output";
    const firstIn = first.direction === "input";
    const secondIn = second.direction === "input";

    if (firstOut && (secondIn || second.direction === "inout")) return { from: first, to: second };
    if (secondOut && (firstIn || first.direction === "inout")) return { from: second, to: first };
    if (first.direction === "inout" && secondIn) return { from: first, to: second };
    if (second.direction === "inout" && firstIn) return { from: second, to: first };

    throw new Error("Соедините выходной пин с входным. Направления пинов не подходят.");
  }

  removeWire(wireId) {
    const wire = this.wires.get(wireId);
    if (!wire) return false;
    this.getPin(wire.fromPinId)?.connections.delete(wireId);
    this.getPin(wire.toPinId)?.connections.delete(wireId);
    this.wires.delete(wireId);
    return true;
  }

  clear() {
    this.components.clear();
    this.wires.clear();
    this.pins.clear();
  }

  /** Список соседних компонентов в направлении от источника к потребителю. */
  getOutgoing(componentId) {
    const result = [];
    for (const wire of this.wires.values()) {
      const fromPin = this.getPin(wire.fromPinId);
      const toPin = this.getPin(wire.toPinId);
      if (fromPin?.componentId === componentId && toPin) {
        result.push({ component: this.getComponent(toPin.componentId), wire, fromPin, toPin });
      }
    }
    return result;
  }

  /** BFS-обход ориентированного графа, полезный для будущего движка симуляции. */
  traverseFrom(componentId) {
    if (!this.components.has(componentId)) return [];
    const queue = [componentId];
    const visited = new Set(queue);
    const order = [];

    while (queue.length) {
      const currentId = queue.shift();
      order.push(this.getComponent(currentId));
      for (const edge of this.getOutgoing(currentId)) {
        const nextId = edge.component?.id;
        if (nextId && !visited.has(nextId)) {
          visited.add(nextId);
          queue.push(nextId);
        }
      }
    }
    return order;
  }

  toJSON() {
    return {
      components: [...this.components.values()].map((component) => component.toJSON()),
      wires: [...this.wires.values()].map((wire) => wire.toJSON())
    };
  }
}

function createId(prefix) {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `${prefix}-${uuid || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`}`;
}
