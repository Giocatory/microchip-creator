import { Pin } from "./Pin.js";

export class Component {
  constructor({ id, type, name, x = 0, y = 0, pins = [], properties = {}, size = null }) {
    if (!id || !type) throw new Error("Component: необходимы id и type.");
    this.id = id;
    this.type = type;
    this.name = name || type;
    this.position = { x: Number(x) || 0, y: Number(y) || 0 };
    this.pins = pins.map((pin) => pin instanceof Pin ? pin : new Pin({ ...pin, componentId: id }));
    this.properties = { ...properties };
    /** Пользовательский размер карточки (px в мировых координатах) или null — размер по умолчанию. */
    this.size = size && Number.isFinite(size.width) && Number.isFinite(size.height) ? { width: size.width, height: size.height } : null;
  }

  static create({ id, type, name, x = 0, y = 0, definition, properties = {} }) {
    if (!definition) throw new Error(`Для компонента ${type} не передано описание.`);
    const pins = definition.pins.map((pin) => new Pin({
      ...pin,
      id: `${id}:${pin.name}`,
      componentId: id
    }));
    return new Component({ id, type, name: name || definition.title, x, y, pins, properties });
  }

  static fromJSON(data) {
    const pins = (data.pins || []).map(({ connections, ...pin }) => ({ ...pin, connections: [] }));
    return new Component({ ...data, pins, properties: data.properties || {} });
  }

  getPin(pinName) {
    return this.pins.find((pin) => pin.name === pinName) || null;
  }

  moveTo(x, y) {
    this.position.x = Number(x) || 0;
    this.position.y = Number(y) || 0;
  }

  rename(name) {
    const normalized = String(name ?? "").trim();
    if (!normalized) throw new Error("Имя компонента не может быть пустым.");
    this.name = normalized;
  }

  toJSON() {
    return {
      id: this.id,
      type: this.type,
      name: this.name,
      x: this.position.x,
      y: this.position.y,
      pins: this.pins.map((pin) => pin.toJSON()),
      properties: { ...this.properties },
      ...(this.size ? { size: { ...this.size } } : {})
    };
  }
}
