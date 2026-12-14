/**
 * Перетаскиваемые разделители панелей: библиотека | поле | инспектор, высота монитора симуляции.
 * Размеры хранятся в CSS-переменных на :root и в localStorage; двойной щелчок — сброс.
 */
const STORAGE_KEY = "microchip-creator.layout.v1";
const DEFAULTS = { "--sidebar-width": 270, "--inspector-width": 330, "--monitor-height": 190 };
const LIMITS = { "--sidebar-width": [200, 560], "--inspector-width": [260, 760], "--monitor-height": [90, 520] };

export const clampSize = (variable, value) => Math.min(LIMITS[variable][1], Math.max(LIMITS[variable][0], Math.round(value)));

export class PanelResizer {
  constructor({ root = document.documentElement, storage = globalThis.localStorage } = {}) {
    this.root = root;
    this.storage = storage;
    this.sizes = { ...DEFAULTS };
    try { Object.assign(this.sizes, JSON.parse(storage?.getItem(STORAGE_KEY) || "{}")); } catch { /* повреждённые настройки игнорируем */ }
    for (const variable of Object.keys(DEFAULTS)) this._apply(variable, this.sizes[variable]);
  }

  _apply(variable, value) {
    this.sizes[variable] = clampSize(variable, value);
    this.root.style.setProperty(variable, `${this.sizes[variable]}px`);
  }

  _save() { try { this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.sizes)); } catch { /* хранилище недоступно */ } }

  /** Подключает разделитель: axis x — ширина, y — высота; sign = +1, если размер растёт при движении вправо/вниз. */
  attach(handle, { variable, axis = "x", sign = 1 }) {
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const start = axis === "x" ? event.clientX : event.clientY, initial = this.sizes[variable];
      handle.classList.add("is-active"); document.body.classList.add("is-resizing-panel");
      try { handle.setPointerCapture(event.pointerId); } catch { /* ignore */ }
      const move = (e) => this._apply(variable, initial + sign * ((axis === "x" ? e.clientX : e.clientY) - start));
      const up = () => {
        handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up); handle.removeEventListener("pointercancel", up);
        handle.classList.remove("is-active"); document.body.classList.remove("is-resizing-panel"); this._save();
        window.dispatchEvent(new Event("resize"));
      };
      handle.addEventListener("pointermove", move); handle.addEventListener("pointerup", up); handle.addEventListener("pointercancel", up);
    });
    handle.addEventListener("dblclick", () => { this._apply(variable, DEFAULTS[variable]); this._save(); window.dispatchEvent(new Event("resize")); });
    handle.addEventListener("keydown", (event) => {
      const step = event.shiftKey ? 40 : 10;
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const delta = (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1) * step * sign;
      this._apply(variable, this.sizes[variable] + delta); this._save();
    });
  }
}
