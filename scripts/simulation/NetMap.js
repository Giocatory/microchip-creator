/** Union-Find по пинам: провода (и замкнутые контакты клавиатуры) объединяют пины в электрические узлы. */
export class NetMap {
  constructor(graph, extraLinks = []) {
    this.parent = new Map();
    for (const pin of graph.pins.values()) this.parent.set(pin.id, pin.id);
    for (const wire of graph.wires.values()) this.union(wire.fromPinId, wire.toPinId);
    for (const [a, b] of extraLinks) this.union(a, b);
    this._groups = null;
  }
  find(id) {
    if (!this.parent.has(id)) return id;
    let root = id;
    while (this.parent.get(root) !== root) root = this.parent.get(root);
    let node = id;
    while (this.parent.get(node) !== root) { const next = this.parent.get(node); this.parent.set(node, root); node = next; }
    return root;
  }
  union(a, b) {
    if (!this.parent.has(a) || !this.parent.has(b)) return;
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) { this.parent.set(ra, rb); this._groups = null; }
  }
  get groups() {
    if (!this._groups) {
      this._groups = new Map();
      for (const id of this.parent.keys()) {
        const root = this.find(id);
        if (!this._groups.has(root)) this._groups.set(root, []);
        this._groups.get(root).push(id);
      }
    }
    return this._groups;
  }
  members(pinId) { return this.groups.get(this.find(pinId)) || [pinId]; }
}

/** Цифровое разрешение уровня узла по силе драйверов: сильный выход > слабая подтяжка; конфликт равных → FLOATING. */
export class LiveNets {
  constructor(graph, netMap, getDrive) {
    this.graph = graph; this.netMap = netMap; this.getDrive = getDrive; this.conflicts = new Set();
  }
  level(pinId) {
    let best = null, conflict = false;
    for (const memberId of this.netMap.members(pinId)) {
      const pin = this.graph.getPin(memberId);
      if (!pin) continue;
      const drive = this.getDrive(pin);
      if (!drive || (drive.level !== "HIGH" && drive.level !== "LOW")) continue;
      if (!best || drive.strength > best.strength) { best = drive; conflict = false; }
      else if (drive.strength === best.strength && drive.level !== best.level) conflict = true;
    }
    if (conflict) { this.conflicts.add(this.netMap.find(pinId)); return "FLOATING"; }
    return best ? best.level : "FLOATING";
  }
}
