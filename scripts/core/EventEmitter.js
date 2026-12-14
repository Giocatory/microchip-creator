/** Минимальная событийная шина для связи модели, рендереров и интерфейса. */
export class EventEmitter {
  constructor() {
    this.events = new Map();
  }

  on(eventName, listener) {
    if (typeof listener !== "function") throw new TypeError("Обработчик события должен быть функцией.");
    if (!this.events.has(eventName)) this.events.set(eventName, new Set());
    this.events.get(eventName).add(listener);
    return () => this.off(eventName, listener);
  }

  once(eventName, listener) {
    const unsubscribe = this.on(eventName, (payload) => {
      unsubscribe();
      listener(payload);
    });
    return unsubscribe;
  }

  off(eventName, listener) {
    const listeners = this.events.get(eventName);
    if (!listeners) return;
    listeners.delete(listener);
    if (listeners.size === 0) this.events.delete(eventName);
  }

  emit(eventName, payload) {
    const listeners = this.events.get(eventName);
    if (!listeners) return;
    [...listeners].forEach((listener) => listener(payload));
  }

  clear() {
    this.events.clear();
  }
}
