export const WIRE_STYLES = Object.freeze(["smooth", "straight", "orthogonal"]);

export class Wire {
  constructor({ id, fromPinId, toPinId, points = [], style = "smooth" }) {
    if (!id || !fromPinId || !toPinId) {
      throw new Error("Wire: необходимы id, fromPinId и toPinId.");
    }
    this.id = id;
    this.fromPinId = fromPinId;
    this.toPinId = toPinId;
    this.state = "FLOATING";
    /** Путевые точки изгиба в мировых координатах рабочего поля. */
    this.points = (Array.isArray(points) ? points : []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)).map((p) => ({ x: p.x, y: p.y }));
    this.style = WIRE_STYLES.includes(style) ? style : "smooth";
  }

  toJSON() {
    return {
      id: this.id,
      fromPinId: this.fromPinId,
      toPinId: this.toPinId,
      ...(this.points.length ? { points: this.points.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })) } : {}),
      ...(this.style !== "smooth" ? { style: this.style } : {})
    };
  }
}
