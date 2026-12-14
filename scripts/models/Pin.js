export class Pin {
  constructor({
    id,
    componentId,
    name,
    label,
    direction = "inout",
    side = "left",
    offset = 50,
    state = "FLOATING",
    connections = []
  }) {
    if (!id || !componentId || !name) {
      throw new Error("Pin: необходимы id, componentId и name.");
    }
    if (!["input", "output", "inout"].includes(direction)) {
      throw new Error(`Pin ${name}: неизвестное направление ${direction}.`);
    }

    this.id = id;
    this.componentId = componentId;
    this.name = name;
    this.label = label || null;
    this.direction = direction;
    this.side = side;
    this.offset = Number(offset);
    this.state = state;
    this.connections = new Set(connections);
  }

  toJSON() {
    return {
      id: this.id,
      componentId: this.componentId,
      name: this.name,
      ...(this.label ? { label: this.label } : {}),
      direction: this.direction,
      side: this.side,
      offset: this.offset,
      state: this.state,
      connections: [...this.connections]
    };
  }
}
