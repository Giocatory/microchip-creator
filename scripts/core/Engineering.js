/** Инженерная запись чисел: 4.7k, 4k7, 100n, 10µF, 1M, 2.2meg. */
const PREFIXES = [["G", 1e9], ["M", 1e6], ["k", 1e3], ["", 1], ["m", 1e-3], ["µ", 1e-6], ["n", 1e-9], ["p", 1e-12]];

/** Число в базовых единицах → «4.7 kΩ». unit — символ базовой единицы (Ω, F, H, Hz). */
export function formatEngineering(value, unit = "") {
  if (!Number.isFinite(value) || value === 0) return `0 ${unit}`.trim();
  const abs = Math.abs(value);
  const [prefix, factor] = PREFIXES.find(([, f]) => abs >= f * 0.9999999) || PREFIXES[PREFIXES.length - 1];
  const scaled = value / factor;
  return `${Number(scaled.toPrecision(4))} ${prefix}${unit}`.trim();
}

/**
 * Разбирает текст в значение в единицах настройки.
 * scale — сколько единиц настройки в одной базовой (µF: 1e6, mH: 1e3).
 * Число без приставки считается уже в единицах настройки («100» для µF = 100 µF).
 */
export function parseEngineering(text, { scale = 1 } = {}) {
  const source = String(text ?? "").trim().replace(/,/g, ".").replace(/\s+/g, "").replace(/ohm(s)?|ом/gi, "Ω");
  let m = source.match(/^([+-]?\d+)([kKMGmunpµ])(\d+)(?:[FHΩ]|Hz)?$/); // 4k7, 2u2
  if (m) { const mantissa = Number(`${m[1]}.${m[3]}`); return mantissa * prefixFactor(m[2]) * scale; }
  m = source.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(meg|[GMkKmunpµ])?(?:[FHΩ]|Hz|V|A|s)?$/i);
  if (!m) return NaN;
  const number = Number(m[1]);
  if (!m[2]) return number;
  return number * prefixFactor(m[2]) * scale;
}

function prefixFactor(prefix) {
  if (/^meg$/i.test(prefix)) return 1e6;
  if (prefix === "M") return 1e6;
  if (prefix === "G") return 1e9;
  if (prefix === "K" || prefix === "k") return 1e3;
  if (prefix === "m") return 1e-3;
  if (prefix === "u" || prefix === "µ") return 1e-6;
  if (prefix === "n") return 1e-9;
  if (prefix === "p") return 1e-12;
  return 1;
}
