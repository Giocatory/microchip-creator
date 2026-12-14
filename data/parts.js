/**
 * Библиотека реальных деталей. Параметры — типичные справочные значения для Level-1/Эберс–Молл моделей
 * (подобраны по даташитам: hFE, Vf, Rds(on), GBW, размах выхода), а не копии SPICE-библиотек производителей.
 */
const BASE_BJT_PARTS = ({
  "2N2222": { polarity: "npn", is: 1.43e-14, bf: 255, br: 6, label: "2N2222 · NPN 800 мА · β≈255" },
  "2N3904": { polarity: "npn", is: 6.7e-15, bf: 416, br: 0.74, label: "2N3904 · NPN 200 мА · β≈416" },
  "BC547B": { polarity: "npn", is: 2.0e-14, bf: 330, br: 7, label: "BC547B · NPN 100 мА · β≈330" },
  "BC337": { polarity: "npn", is: 2.0e-14, bf: 400, br: 8, label: "BC337 · NPN 800 мА · β≈400" },
  "2N3906": { polarity: "pnp", is: 1.4e-14, bf: 180, br: 4, label: "2N3906 · PNP 200 мА · β≈180" },
  "BC557B": { polarity: "pnp", is: 2.0e-14, bf: 300, br: 6, label: "BC557B · PNP 100 мА · β≈300" },
  "2N2907": { polarity: "pnp", is: 1.0e-14, bf: 200, br: 4, label: "2N2907 · PNP 600 мА · β≈200" }
});

/** k = 1 / (Rds(on) · (Vgs − Vth)) — по Rds(on) из даташита. */
const BASE_MOS_PARTS = ({
  "2N7000": { polarity: "nmos", vth: 2.1, kp: 0.025, label: "2N7000 · N 60 В · 5 Ом" },
  "BS170": { polarity: "nmos", vth: 2.1, kp: 0.1, label: "BS170 · N 60 В · 1.2 Ом" },
  "IRF540N": { polarity: "nmos", vth: 3.0, kp: 3.2, label: "IRF540N · N 100 В 33 А · 44 мОм" },
  "IRLZ44N": { polarity: "nmos", vth: 1.8, kp: 14.2, label: "IRLZ44N · N logic-level 55 В 47 А · 22 мОм" },
  "IRF9540": { polarity: "pmos", vth: 3.5, kp: 1.3, label: "IRF9540 · P −100 В · 117 мОм" },
  "IRF4905": { polarity: "pmos", vth: 3.0, kp: 4.4, label: "IRF4905 · P −55 В · 20 мОм" }
});

/** gbw — произведение усиления на полосу, Гц; dropHigh/dropLow — насколько выход не доходит до шин, В. */
const BASE_OPAMP_PARTS = ({
  "LM358": { gain: 1e5, gbw: 1e6, dropHigh: 1.5, dropLow: 0.02, label: "LM358 · single supply · 1 МГц · выход до Vcc−1.5 В" },
  "LM324": { gain: 1e5, gbw: 1e6, dropHigh: 1.5, dropLow: 0.02, label: "LM324 · single supply · 1 МГц" },
  "LM741": { gain: 2e5, gbw: 1e6, dropHigh: 2, dropLow: 2, label: "LM741 · ±15 В · 1 МГц · выход до Vs−2 В" },
  "TL072": { gain: 2e5, gbw: 3e6, dropHigh: 1.5, dropLow: 1.5, label: "TL072 · JFET · 3 МГц" },
  "NE5532": { gain: 1e5, gbw: 1e7, dropHigh: 2, dropLow: 2, label: "NE5532 · аудио · 10 МГц" },
  "MCP6002": { gain: 1e5, gbw: 1e6, dropHigh: 0.025, dropLow: 0.025, label: "MCP6002 · rail-to-rail · 1 МГц" }
});

const BASE_DIODE_PARTS = ({
  "1N4148": { is: 2.52e-9, n: 1.752, label: "1N4148 · сигнальный (Vf≈0.69 В)" },
  "1N4007": { is: 7.0e-9, n: 1.8, label: "1N4007 · выпрямительный 1 А" },
  "1N5819": { is: 3.0e-7, n: 1.05, label: "1N5819 · Шоттки 1 А (Vf≈0.28 В)" },
  "BAT54": { is: 4.0e-7, n: 1.05, label: "BAT54 · Шоттки малосигнальный" }
});

export const LED_COLORS = Object.freeze({
  red: { vf: 1.9, label: "Красный (1.9 В)" }, yellow: { vf: 2.0, label: "Жёлтый (2.0 В)" }, green: { vf: 2.1, label: "Зелёный (2.1 В)" },
  blue: { vf: 3.0, label: "Синий (3.0 В)" }, white: { vf: 3.1, label: "Белый (3.1 В)" }, infrared: { vf: 1.2, label: "Инфракрасный (1.2 В)" }
});

const BASE_ZENER_PARTS = { "1N4728A": 3.3, "1N4733A": 5.1, "1N4742A": 12, "1N4744A": 15 };


// ======================= Расширенная библиотека (типовые значения) =======================
// BJT: [имя, полярность, hFE, описание]
const BJT_LIST = [
  ["2N2222A", "npn", 255, "800 мА · универсальный"], ["PN2222", "npn", 250, "600 мА"], ["2N2219A", "npn", 200, "800 мА"], ["2N4401", "npn", 200, "600 мА"], ["2N2369", "npn", 80, "быстрый ключ"], ["2N4124", "npn", 200, "200 мА"],
  ["BC107B", "npn", 290, "100 мА (металл)"], ["BC108B", "npn", 290, "100 мА"], ["BC109C", "npn", 520, "малошумящий"], ["BC546B", "npn", 290, "65 В"], ["BC547C", "npn", 520, "100 мА · высокий β"], ["BC548B", "npn", 290, "30 В"], ["BC549C", "npn", 520, "малошумящий"],
  ["BC338", "npn", 400, "800 мА"], ["BC639", "npn", 160, "1 А"], ["BC635", "npn", 160, "1 А"], ["BD135", "npn", 100, "1.5 А"], ["BD139", "npn", 100, "1.5 А"], ["BD437", "npn", 85, "4 А"],
  ["TIP31C", "npn", 50, "силовой 3 А"], ["TIP41C", "npn", 50, "силовой 6 А"], ["TIP120", "npn", 1000, "Дарлингтон 5 А"], ["TIP122", "npn", 1000, "Дарлингтон 5 А"], ["TIP140", "npn", 1000, "Дарлингтон 10 А"], ["2N3055", "npn", 50, "силовой 15 А"],
  ["2N5551", "npn", 150, "высоковольтный 160 В"], ["2N5550", "npn", 150, "140 В"], ["MPSA42", "npn", 100, "300 В"], ["MPSA06", "npn", 100, "80 В"], ["S8050", "npn", 200, "700 мА"], ["2SC1815", "npn", 200, "150 мА · аудио"], ["2SC945", "npn", 200, "150 мА"], ["2SC2383", "npn", 140, "1 А"],
  ["2N2907A", "pnp", 200, "600 мА"], ["PN2907", "pnp", 200, "600 мА"], ["2N4403", "pnp", 200, "600 мА"], ["BC556B", "pnp", 300, "65 В"], ["BC558B", "pnp", 300, "30 В"], ["BC559C", "pnp", 520, "малошумящий"], ["BC307B", "pnp", 290, "100 мА"],
  ["BC327", "pnp", 160, "800 мА"], ["BC328", "pnp", 160, "800 мА"], ["BC640", "pnp", 160, "1 А"], ["BD136", "pnp", 100, "1.5 А"], ["BD140", "pnp", 100, "1.5 А"], ["TIP32C", "pnp", 50, "силовой 3 А"], ["TIP42C", "pnp", 50, "силовой 6 А"],
  ["TIP125", "pnp", 1000, "Дарлингтон 5 А"], ["TIP127", "pnp", 1000, "Дарлингтон 5 А"], ["MJ2955", "pnp", 50, "силовой 15 А"], ["2N5401", "pnp", 150, "высоковольтный 150 В"], ["MPSA92", "pnp", 100, "300 В"], ["S8550", "pnp", 200, "700 мА"], ["2SA1015", "pnp", 200, "150 мА · аудио"], ["2SA733", "pnp", 200, "150 мА"]
];
// MOSFET: [имя, тип, Vth, Rds(on) Ом, Vgs измерения, описание]
const MOS_LIST = [
  ["2N7002", "nmos", 2.1, 7.5, 5, "60 В · SOT-23"], ["BSS138", "nmos", 1.3, 3.5, 4.5, "50 В · logic-level"], ["IRF510", "nmos", 3.5, 0.54, 10, "100 В 5.6 А"], ["IRF520", "nmos", 3.0, 0.27, 10, "100 В 9.2 А"], ["IRF530", "nmos", 3.0, 0.16, 10, "100 В 14 А"],
  ["IRF630", "nmos", 3.0, 0.4, 10, "200 В 9 А"], ["IRF640", "nmos", 3.0, 0.18, 10, "200 В 18 А"], ["IRF740", "nmos", 3.5, 0.55, 10, "400 В 10 А"], ["IRF830", "nmos", 3.5, 1.5, 10, "500 В 4.5 А"], ["IRF840", "nmos", 3.5, 0.85, 10, "500 В 8 А"],
  ["IRFZ24N", "nmos", 3.0, 0.07, 10, "55 В 17 А"], ["IRFZ34N", "nmos", 3.0, 0.04, 10, "55 В 29 А"], ["IRFZ44N", "nmos", 3.0, 0.0175, 10, "55 В 49 А"], ["IRF1405", "nmos", 3.0, 0.0053, 10, "55 В 169 А"], ["IRF3205", "nmos", 3.0, 0.008, 10, "55 В 110 А"],
  ["IRL520N", "nmos", 1.6, 0.18, 5, "100 В · logic-level"], ["IRL540N", "nmos", 1.5, 0.044, 5, "100 В 36 А · logic-level"], ["IRLZ34N", "nmos", 1.7, 0.035, 5, "55 В · logic-level"], ["IRLB8721", "nmos", 1.8, 0.0065, 10, "30 В 62 А"],
  ["IRLML2502", "nmos", 0.85, 0.045, 4.5, "20 В · SOT-23"], ["AO3400", "nmos", 1.0, 0.028, 4.5, "30 В · SOT-23"], ["SI2302", "nmos", 0.7, 0.085, 2.5, "20 В · low-Vth"], ["FQP30N06L", "nmos", 1.5, 0.035, 5, "60 В · logic-level"], ["STP55NF06", "nmos", 3.0, 0.018, 10, "60 В 50 А"],
  ["IRF9520", "pmos", 3.5, 0.6, 10, "−100 В"], ["IRF9630", "pmos", 3.5, 0.8, 10, "−200 В"], ["IRF9Z34N", "pmos", 3.5, 0.1, 10, "−55 В"], ["IRF5305", "pmos", 3.0, 0.06, 10, "−55 В 31 А"], ["FQP27P06", "pmos", 3.0, 0.07, 10, "−60 В"],
  ["BS250", "pmos", 2.5, 14, 10, "−45 В"], ["BSS84", "pmos", 1.7, 10, 5, "−50 В · SOT-23"], ["AO3401", "pmos", 1.0, 0.05, 4.5, "−30 В · SOT-23"], ["SI2301", "pmos", 0.9, 0.13, 4.5, "−20 В"], ["IRLML6402", "pmos", 0.9, 0.065, 4.5, "−20 В · SOT-23"]
];
// ОУ: [имя, A0, GBW Гц, падение сверху, падение снизу, описание]
const OPAMP_LIST = [
  ["LM301A", 1e5, 1e6, 2, 2, "универсальный"], ["TL061", 1e5, 1e6, 1.5, 1.5, "JFET · малый ток"], ["TL071", 2e5, 3e6, 1.5, 1.5, "JFET · малошумящий"], ["TL074", 2e5, 3e6, 1.5, 1.5, "JFET · счетверённый"], ["TL081", 2e5, 3e6, 1.5, 1.5, "JFET"], ["TL082", 2e5, 3e6, 1.5, 1.5, "JFET · сдвоенный"], ["TL084", 2e5, 3e6, 1.5, 1.5, "JFET · счетверённый"],
  ["NE5534", 1e5, 1e7, 2, 2, "аудио · 10 МГц"], ["OP07", 4e5, 6e5, 2, 2, "прецизионный"], ["OP27", 1.8e6, 8e6, 2, 2, "малошумящий"], ["OPA2134", 1e6, 8e6, 1.5, 1.5, "аудио JFET"], ["LM833", 3e5, 1.5e7, 1.5, 1.5, "аудио"], ["LM4562", 1e6, 5.5e7, 1.5, 1.5, "hi-fi аудио"],
  ["LF356", 2e5, 5e6, 2, 2, "JFET быстрый"], ["LF411", 2e5, 4e6, 1.5, 1.5, "JFET"], ["MCP6001", 1e5, 1e6, 0.025, 0.025, "rail-to-rail"], ["MCP6004", 1e5, 1e6, 0.025, 0.025, "rail-to-rail ×4"], ["MCP6021", 1e5, 1e7, 0.025, 0.025, "rail-to-rail 10 МГц"],
  ["AD8605", 1e6, 1e7, 0.03, 0.03, "rail-to-rail CMOS"], ["LM324A", 1e5, 1e6, 1.5, 0.02, "single supply ×4"], ["LM2904", 1e5, 1e6, 1.5, 0.02, "single supply ×2"], ["LM258", 1e5, 1e6, 1.5, 0.02, "single supply ×2"]
];
// Диоды: [имя, Vf при 10 мА, n, описание]
const DIODE_LIST = [
  ["1N914", 0.68, 1.75, "сигнальный"], ["1N4150", 0.72, 1.6, "быстрый сигнальный"], ["1N4448", 0.68, 1.75, "сигнальный"], ["BAV21", 0.8, 1.9, "100 В"],
  ["1N4001", 0.62, 1.8, "выпрямительный 50 В"], ["1N4002", 0.62, 1.8, "100 В"], ["1N4003", 0.62, 1.8, "200 В"], ["1N4004", 0.62, 1.8, "400 В"], ["1N4005", 0.62, 1.8, "600 В"], ["1N4006", 0.62, 1.8, "800 В"],
  ["1N5400", 0.6, 1.9, "выпрямительный 3 А"], ["1N5408", 0.6, 1.9, "3 А 1000 В"], ["UF4007", 0.8, 2.0, "ультрабыстрый"], ["FR107", 0.78, 2.0, "быстрый"],
  ["1N5817", 0.24, 1.05, "Шоттки 20 В"], ["1N5818", 0.25, 1.05, "Шоттки 30 В"], ["SB140", 0.3, 1.05, "Шоттки 40 В"], ["SB360", 0.32, 1.05, "Шоттки 60 В 3 А"], ["BAT42", 0.28, 1.05, "Шоттки малосигнальный"], ["BAT43", 0.26, 1.05, "Шоттки"],
  ["BAT46", 0.3, 1.05, "Шоттки 100 В"], ["SS14", 0.3, 1.05, "Шоттки SMD"], ["MBR0520", 0.25, 1.05, "Шоттки 20 В"], ["1N34A", 0.22, 1.3, "германиевый"], ["1N60", 0.25, 1.3, "германиевый"], ["OA91", 0.2, 1.3, "германиевый"]
];
const ZENER_VOLTS = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75];

const kpFrom = (rds, vgs, vth) => Number((1 / (rds * Math.max(0.3, vgs - vth))).toPrecision(3));
export const diodeIsFromVf = (vf, n) => 0.01 / Math.exp(vf / (n * 0.025852));

const bjtExtra = Object.fromEntries(BJT_LIST.map(([name, polarity, bf, note]) => [name, { polarity, is: 1.5e-14, bf, br: 4, label: `${name} · ${polarity === "npn" ? "NPN" : "PNP"} ${note} · β≈${bf}` }]));
const mosExtra = Object.fromEntries(MOS_LIST.map(([name, polarity, vth, rds, vgs, note]) => [name, { polarity, vth, kp: kpFrom(rds, vgs, vth), label: `${name} · ${polarity === "nmos" ? "N" : "P"} ${note} · ${rds >= 1 ? `${rds} Ом` : `${Math.round(rds * 1000)} мОм`}` }]));
const opampExtra = Object.fromEntries(OPAMP_LIST.map(([name, gain, gbw, dropHigh, dropLow, note]) => [name, { gain, gbw, dropHigh, dropLow, label: `${name} · ${note} · ${gbw >= 1e6 ? `${gbw / 1e6} МГц` : `${gbw / 1e3} кГц`}` }]));
const diodeExtra = Object.fromEntries(DIODE_LIST.map(([name, vf, n, note]) => [name, { is: diodeIsFromVf(vf, n), n, label: `${name} · ${note} (Vf≈${vf} В)` }]));
const zenerExtra = {};
ZENER_VOLTS.forEach((volts, index) => {
  zenerExtra[`1N${4728 + index}A`] = volts;
  zenerExtra[`BZX55C${String(volts).replace(".", "V")}`] = volts;
});

export const BJT_PARTS = Object.freeze({ ...bjtExtra, ...BASE_BJT_PARTS });
export const MOS_PARTS = Object.freeze({ ...mosExtra, ...BASE_MOS_PARTS });
export const OPAMP_PARTS = Object.freeze({ ...opampExtra, ...BASE_OPAMP_PARTS });
export const DIODE_PARTS = Object.freeze({ ...diodeExtra, ...BASE_DIODE_PARTS });
export const ZENER_PARTS = Object.freeze({ ...zenerExtra, ...BASE_ZENER_PARTS });

const options = (table, polarity, baseOnly) => [
  { value: "generic", label: "Универсальный (параметры вручную)" },
  ...Object.entries(table).filter(([name]) => !baseOnly || name in baseOnly).filter(([, part]) => !polarity || part.polarity === polarity).map(([value, part]) => ({ value, label: part.label }))
];
export const partOptions = Object.freeze({
  npn: options(BJT_PARTS, "npn", BASE_BJT_PARTS), pnp: options(BJT_PARTS, "pnp", BASE_BJT_PARTS), nmos: options(MOS_PARTS, "nmos", BASE_MOS_PARTS), pmos: options(MOS_PARTS, "pmos", BASE_MOS_PARTS),
  opamp: options(OPAMP_PARTS, undefined, BASE_OPAMP_PARTS), diode: options(DIODE_PARTS, undefined, BASE_DIODE_PARTS),
  led: Object.entries(LED_COLORS).map(([value, part]) => ({ value, label: part.label })),
  zener: [{ value: "generic", label: "Универсальный (напряжение вручную)" }, ...Object.entries(BASE_ZENER_PARTS).map(([value, volts]) => ({ value, label: `${value} · ${volts} В` }))]
});

export const bjtParams = (part, beta) => (BJT_PARTS[part] ? { is: BJT_PARTS[part].is, bf: BJT_PARTS[part].bf, br: BJT_PARTS[part].br } : { bf: beta });
export const mosParams = (part, vth) => (MOS_PARTS[part] ? { vth: MOS_PARTS[part].vth, kp: MOS_PARTS[part].kp } : { vth });
export const diodeParams = (part) => (DIODE_PARTS[part] ? { is: DIODE_PARTS[part].is, n: DIODE_PARTS[part].n } : null);
export const ledVf = (color) => LED_COLORS[color]?.vf ?? 2.0;
export function opampParams(part, high, low) {
  const spec = OPAMP_PARTS[part];
  if (!spec) return { vh: high, vl: low, gain: 1e5 };
  return { vh: high - spec.dropHigh, vl: low + spec.dropLow, gain: spec.gain, gbw: spec.gbw };
}
