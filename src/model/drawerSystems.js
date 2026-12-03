// Systemy szuflad (metalowe boki + docinane samemu dno, a plecy — z płyty albo stalowe) — rejestr firm i modeli.
// ATM Futura (katalog „System szuflad FUTURA”) i Blum TANDEMBOX antaro. Kolejny system: nowy wpis w DRAWER_SYSTEMS — reszta
// (wybór w okienku szuflady, wymiary dna i pleców, formatki, akcesoria, podgląd 3D) działa sama.
//
// Wzory (dla systemu): LW — szerokość wewnętrzna korpusu (między bokami), NL — długość prowadnic,
//   dno: szerokość LW − bottom.widthOffset, długość NL − bottom.lengthOffset;
//   plecy: szerokość LW − back.widthOffset, wysokość — back.height modelu;
//   płyta: boardThickness mm; minimalna głębokość korpusu: NL + depthMargin.
// Szuflada przy szufladzie: part.system = { key, model, length (null — auto), color, edges? }.
// edges — obrzeże dna i pleców: { back: ['top', …], bottom: [] } (strony jak na szkicu: top / bottom / left / right);
//   bez edges — domyślnie DEFAULT_EDGES (plecy oklejone od góry — widoczna krawędź).
import { t } from '../i18n.js';
export const PIECE_SIDES = ['top', 'bottom', 'left', 'right'];
export const DEFAULT_EDGES = { back: ['top'], bottom: [] };
const normEdges = (v, def) => (Array.isArray(v) ? PIECE_SIDES.filter((k) => v.includes(k)) : [...def]);

export const DRAWER_SYSTEMS = [
  {
    key: 'atm-futura',
    brand: 'ATM',
    name: 'Futura',
    boardThickness: 16,
    bottom: { widthOffset: 75, lengthOffset: 24 },
    back: { widthOffset: 87 },
    depthMargin: 3, // LT = NL + 3 (głębokość korpusu co najmniej)
    // Prowadnice na bokach korpusu (katalog: „Wewnętrzna przestrzeń korpusu” i „Schemat wierceń”):
    //  axis — oś otworów prowadnicy nad spodem szuflady (dla najniższej szuflady: nad wierzchem wieńca dolnego, min. 34 mm),
    //  frontHole — pierwszy otwór od przedniej krawędzi korpusu (37 mm), prowadnica zaczyna się przy krawędzi korpusu.
    //  Spód szuflady: front nakładany — wierzch wieńca przy froncie na dole korpusu (front + grubość wieńca),
    //  szuflada wewnętrzna — czoło stoi na wieńcu (spód czoła − luz).
    rail: { axis: 34, frontHole: 37 },
    lengths: [300, 350, 400, 450, 500, 550],
    colors: [
      { key: 'P1', label: t('biały P1') },
      { key: 'P32', label: t('antracyt P32') },
    ],
    // sideH — wysokość boku, backH — wysokość pleców (do docięcia), minSpace — min. wolna wysokość w korpusie
    models: [
      { key: 'PK-1600', label: t('niska H90'), sideH: 90, backH: 84, minSpace: 112 },
      { key: 'PK-1601', label: t('średnia H122'), sideH: 122, backH: 116, minSpace: 144 },
      { key: 'PK-1602', label: t('wysoka H172'), sideH: 172, backH: 167, minSpace: 194 },
      { key: 'PK-1603', label: t('bardzo wysoka H203'), sideH: 203, backH: 199, minSpace: 230 },
    ],
    loadKg: 40,
  },
  {
    // Blum TANDEMBOX antaro (katalog Blum: dno z płyty 16 mm LW − 75 × NL − 24, LT min. = NL + 3, NL 270–650).
    // Plecy — stalowe, w komplecie (backType 'steel': nie ma ich w formatkach). Wysokości boków i minimalne
    // wolne wysokości — wg katalogu; położenie prowadnic (rail) — jak w Futurze (system zgodny wymiarami),
    // oznaczone verified: false — w programie z dopiskiem „sprawdź w instrukcji Blum”.
    key: 'blum-tandembox-antaro',
    brand: 'Blum',
    name: 'TANDEMBOX antaro',
    boardThickness: 16,
    bottom: { widthOffset: 75, lengthOffset: 24 },
    back: { widthOffset: 87 },
    backType: 'steel',
    depthMargin: 3,
    rail: { axis: 34, frontHole: 37, verified: false },
    lengths: [270, 300, 350, 400, 450, 500, 550, 600, 650],
    colors: [
      { key: 'SW', label: t('biały jedwabisty'), hex: '#f3f4f6' },
      { key: 'OR', label: t('szary orion'), hex: '#6b7280' },
    ],
    models: [
      { key: 'N', label: t('niska N (68)'), sideH: 68, backH: 63, minSpace: 89 },
      { key: 'M', label: t('średnia M (83)'), sideH: 83, backH: 78, minSpace: 104 },
      { key: 'K', label: t('wysoka K (115)'), sideH: 115, backH: 110, minSpace: 136 },
      { key: 'D', label: t('bardzo wysoka D (203)'), sideH: 203, backH: 198, minSpace: 224 },
    ],
    loadKg: 30,
  },
];

// Kolor boków w podglądzie 3D (systemy bez hex — jasny, antracyt P32 — ciemny)
export const systemColorHex = (color) => color?.hex ?? (color?.key === 'P32' ? '#4b5563' : '#f3f4f6');

export const drawerSystem = (key) => DRAWER_SYSTEMS.find((s) => s.key === key) ?? null;
export const systemLabel = (s) => (s ? `${s.brand} ${s.name}` : '');

export function normalizeDrawerSystem(raw) {
  const s = drawerSystem(raw?.key);
  if (!s) return null;
  // model: null — „auto” (dobierany na bieżąco do wysokości frontu, jak długość prowadnic). Model wybrany ręcznie
  // jest zapisany z modelPinned: true; starsze zapisy (model dobrany raz przy wyborze systemu) — auto.
  const pinned = raw.modelPinned === true && s.models.some((m) => m.key === raw.model);
  const model = pinned ? raw.model : null;
  const length = s.lengths.includes(Number(raw.length)) ? Number(raw.length) : null;
  const color = s.colors.some((c) => c.key === raw.color) ? raw.color : s.colors[0].key;
  const out = { key: s.key, model, length, color };
  if (pinned) out.modelPinned = true;
  if (raw.edges && typeof raw.edges === 'object') out.edges = { back: normEdges(raw.edges.back, DEFAULT_EDGES.back), bottom: normEdges(raw.edges.bottom, DEFAULT_EDGES.bottom) };
  return out;
}

// Model dobrany do wysokości frontu szuflady: najwyższy, który się mieści (min. wolna wysokość).
export function suggestModel(system, frontHeight) {
  const fit = system.models.filter((m) => m.minSpace <= frontHeight + 20);
  return (fit.length ? fit[fit.length - 1] : system.models[0]).key;
}

// Wymiary szuflady w systemie: LW (szer. wewn. korpusu), LT (głębokość dostępna) → prowadnice, dno, plecy.
// → { system, model, color, NL, autoLength, bottom: { width, length, thickness }, back: { width, height, thickness },
//     sideH, warnings: [] } albo null
export function drawerSystemBox(sel, { LW, LT, height }) {
  const s = drawerSystem(sel?.key);
  if (!s) return null;
  // model „auto” — dobrany do wysokości frontu (bez wysokości — pierwszy)
  const autoModel = s.models.find((m) => m.key === (height != null ? suggestModel(s, height) : s.models[0].key)) ?? s.models[0];
  const model = (sel.model && s.models.find((m) => m.key === sel.model)) || autoModel;
  const fitting = s.lengths.filter((l) => l + s.depthMargin <= LT);
  const autoLength = fitting.length ? fitting[fitting.length - 1] : s.lengths[0];
  const NL = sel.length ?? autoLength;
  const warnings = [];
  if (NL + s.depthMargin > LT) warnings.push(t('Prowadnice {nl} mm wymagają głębokości korpusu co najmniej {min} mm (jest {is} mm).', { nl: NL, min: NL + s.depthMargin, is: Math.round(LT) }));
  if (height != null && height + 20 < model.minSpace) warnings.push(t('Szuflada {model} potrzebuje co najmniej {min} mm wolnej wysokości (front ma {h} mm).', { model: model.key, min: model.minSpace, h: Math.round(height) }));
  return {
    system: s,
    model,
    autoModel,
    color: s.colors.find((c) => c.key === sel.color) ?? s.colors[0],
    NL,
    autoLength,
    sideH: model.sideH,
    bottom: { width: Math.round(LW - s.bottom.widthOffset), length: NL - s.bottom.lengthOffset, thickness: s.boardThickness, edges: normEdges(sel.edges?.bottom, DEFAULT_EDGES.bottom) },
    // steel — plecy stalowe z kompletu (nie do cięcia, bez obrzeża)
    back:
      s.backType === 'steel'
        ? { steel: true, width: Math.round(LW - s.back.widthOffset), height: model.backH, thickness: 2, edges: [] }
        : { width: Math.round(LW - s.back.widthOffset), height: model.backH, thickness: s.boardThickness, edges: normEdges(sel.edges?.back, DEFAULT_EDGES.back) },
    warnings,
  };
}
