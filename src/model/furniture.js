import { LIMITS, isPointInside, describeOutside, slopePlanes, DEFAULT_SLOPE_GAP, DEFAULT_CEILING_GAP, segmentAt } from './space.js';
import { normalizeDrawerSystem } from './drawerSystems.js';
import { freeWidth, backLimit, frontLimit, outlineEdges, edgeOutward, straightenSlantedSides, isSideWallNormal } from './outline.js';
import { FRONT_DECORS, DECOR_LIMITS, DECOR_GAP_LIMITS, describeDecor } from './decor.js';
import { cabinetMaterials, trimMaterial, normalizeColor, withColor } from './materials.js';
import { boxSolid, clipSolid, isClippedBy, solidBounds, extentAlong, solidsOverlap, vertices, outline2d } from './solid.js';
import { t } from '../i18n.js';

// Mebel (na razie: prosty korpus) — wymiary w mm, w układzie współrzędnych przestrzeni.
// Pozycja (x, y, z) to narożnik lewy‑dolny‑tylny całego mebla (z = odległość pleców od tylnej ściany).
// Jeśli mebel ma nóżki, korpus zaczyna się na wysokości y + wysokość nóżek;
// `height` to zawsze wysokość samego korpusu (bez nóżek).

export const BOARD_THICKNESSES = [12, 16, 18, 22, 25, 28, 36];

export const LEG_DIAMETER = 40;
export const LEG_INSET = 50; // odległość osi nóżki od krawędzi korpusu
export const LEG_HEIGHTS = [50, 80, 100, 120, 150];
export const LEG_LIMITS = { min: 10, max: 500 };

// Plecy HDF nakładane są mniejsze od korpusu o tyle z każdej strony (mm).
export const HDF_BACK_INSET = 5;

// Montaż korpusu: 'floor' — stoi na podłodze (albo na nóżkach), 'wall' — wiszący na ścianie: bez nóżek, zawieszony
// na zawieszkach regulowanych (w górnych narożnikach, od środka) na szynie montażowej przykręconej do ściany;
// plecy cofnięte o backSetback mm od tylnej krawędzi boków (miejsce na szynę — zawieszka chowa się za plecami).
export const MOUNT_TYPES = [
  { key: 'floor', label: t('Stojący (na podłodze / nóżkach)') },
  { key: 'wall', label: t('Wiszący na ścianie') },
];
export const DEFAULT_BACK_SETBACK = 18; // mm — typowo 16–20 mm (szyna montażowa ok. 13–15 mm + luz)
export const DEFAULT_HANG_HEIGHT = 1400; // mm — spód szafki wiszącej nad podłogą (kuchnia: blat 900 + ok. 500)
export const isWallMounted = (cabinet) => cabinet?.mount === 'wall';

export const BACK_TYPES = [
  { key: 'hdf', label: t('HDF (nakładane)') },
  { key: 'board', label: t('Z płyty (wpuszczane)') },
  { key: 'none', label: t('Brak') },
];

// Sposób łączenia wieńca z bokami.
//  inset   — wieniec między bokami, boki na całą wysokość,
//  overlay — wieniec na całą szerokość korpusu; boki stoją na wieńcu dolnym / wieniec górny leży na bokach.
export const JOINT_TYPES = {
  bottom: [
    { key: 'inset', label: t('Między bokami') },
    { key: 'overlay', label: t('Pod bokami (boki stoją na wieńcu)') },
  ],
  top: [
    { key: 'inset', label: t('Między bokami') },
    { key: 'overlay', label: t('Na bokach (leży na bokach)') },
  ],
};

// Góra korpusu: pełny wieniec albo dwa trawersy (poprzeczki pod blat) o zadanej szerokości.
export const TOP_TYPES = [
  { key: 'full', label: t('Pełny wieniec') },
  { key: 'rails', label: t('Dwa trawersy (pod blat)') },
];
export const DEFAULT_RAIL_WIDTH = 120;

// Poprzeczki usztywniające: pionowe listwy z płyty tuż przed plecami, między bokami.
// Mieszczą się w korpusie — nie zmieniają wymiarów mebla.
// „Równo rozłożone” (even) — domyślne: wszystkie takie poprzeczki dzielą wnętrze na równe części
// i rozstawiają się na nowo po dodaniu / usunięciu poprzeczki albo zmianie wysokości korpusu.
export const STIFFENER_POSITIONS = [
  { key: 'even', label: t('Tył – równo rozłożone') },
  { key: 'backTop', label: t('Tył – pod górą') },
  { key: 'backBottom', label: t('Tył – nad dołem') },
  { key: 'backAt', label: t('Tył – na wysokości…') },
];
export const DEFAULT_STIFFENER_HEIGHT = 100;

export function createStiffener(cabinet) {
  return { id: newId(), position: 'even', height: DEFAULT_STIFFENER_HEIGHT, y: Math.round(cabinet.height / 2) };
}

export const stiffenerKey = (s) => `stiff-${s.id}`;

// Fronty (nakładane — płyty przed korpusem): drzwi pojedyncze, drzwi podwójne albo szuflady.
// Szczeliny frontów (dwie, ustawiane osobno):
//  gap  — boczna (lewa + prawa razem): po połowie przy bokach korpusu (sąsiednie korpusy mają między
//         frontami pełną szczelinę), cała między drzwiami podwójnymi; domyślnie 5 mm (2,5 + 2,5),
//  gapV — pionowa (góra + dół razem): cała między szufladami; od dołu — tylko gdy pod korpusem stoi
//         inny korpus (wtedy połowa), inaczej dolny front schodzi do dołu korpusu; od góry — cała
//         (połowa, gdy na korpusie stoi inny korpus); domyślnie 3 mm.
// Pod blendą górną front kończy się szczeliną blendy. Szuflady — na razie same fronty (bez skrzynek), równej wysokości.

// Czy pod korpusem (bezpośrednio pod jego dnem, w tym samym pasie X i głębokości) stoi inny korpus.
function hasCabinetBelow(cabinet, project) {
  if (!project?.furniture || cabinet.y <= 0.5) return false;
  return project.furniture.some((o) => o.id !== cabinet.id && Math.abs(o.y + legHeight(o) + o.height - cabinet.y) < 1 && sameColumn(o, cabinet));
}

// Czy na korpusie (bezpośrednio na jego górze) stoi inny korpus.
function hasCabinetAbove(cabinet, project) {
  if (!project?.furniture) return false;
  const top = cabinet.y + legHeight(cabinet) + cabinet.height;
  return project.furniture.some((o) => o.id !== cabinet.id && Math.abs(o.y - top) < 1 && sameColumn(o, cabinet));
}

// Czy dwa korpusy zachodzą na siebie w rzucie z góry (pas X i głębokość).
function sameColumn(o, cabinet) {
  return (
    o.x < cabinet.x + cabinet.width - 0.5 &&
    cabinet.x < o.x + o.width - 0.5 &&
    o.z < cabinet.z + cabinet.depth - 0.5 &&
    cabinet.z < o.z + o.depth - 0.5
  );
}
export const FRONT_TYPES = [
  { key: 'none', label: t('Brak') },
  { key: 'door', label: t('Drzwi pojedyncze') },
  { key: 'doubleDoor', label: t('Drzwi podwójne') },
  { key: 'drawers', label: t('Szuflady') },
];
export const FRONT_LIMITS = { drawersMax: 10, gapMax: 20 };
export const DEFAULT_FRONT_GAP = 5; // szczelina boczna (lewa + prawa)
export const DEFAULT_FRONT_GAP_V = 3; // szczelina pionowa (góra + dół)

// Frez uchwytowy (uchwyt wyfrezowany w krawędzi frontu — zamiast uchwytu przykręcanego):
// krawędź górna, dolna albo krawędź otwierania drzwi (przeciwna do zawiasów; w szufladach — górna).
export const HANDLE_GROOVES = [
  { key: 'none', label: t('Brak (uchwyt przykręcany)') },
  { key: 'top', label: t('Górna krawędź') },
  { key: 'bottom', label: t('Dolna krawędź') },
  { key: 'opening', label: t('Krawędź otwierania') },
];
export const HANDLE_GROOVE_SIZE = 20; // mm — szerokość frezu od krawędzi (do widoku)

// Frezy dekoracyjne lica frontu (ramki, rowki, łuk, romby…) — wzory w model/decor.js.
export { FRONT_DECORS, DECOR_LIMITS, DECOR_GAP_LIMITS } from './decor.js';

// Uchwyty: listwowy (dwa otwory w rozstawie) albo gałka (jeden otwór). W drzwiach — pionowo przy
// krawędzi otwierania, w szufladach — poziomo na środku szerokości. Położenie na wysokości frontu:
// góra / środek / dół. Dwa wymiary, każdy osobno (null — domyślny, patrz handleOffsets):
//  offsetX — drzwi: odległość osi uchwytu od krawędzi otwierania; szuflady: przesunięcie od środka (w prawo +),
//  offsetY — „góra” / „dół”: odległość skrajnego otworu od górnej / dolnej krawędzi; „środek”: przesunięcie
//            od środka wysokości (w górę +).
// edgeOffset — dawny jeden wymiar (domyślna odległość od krawędzi), zostaje jako wartość domyślna.
export const HANDLE_TYPES = [
  { key: 'none', label: t('Brak') },
  { key: 'bar', label: t('Uchwyt listwowy (2 otwory)') },
  { key: 'knob', label: t('Gałka (1 otwór)') },
];
export const HANDLE_POSITIONS = [
  { key: 'top', label: t('Góra') },
  { key: 'center', label: t('Środek') },
  { key: 'bottom', label: t('Dół') },
];
// Standardowe rozstawy otworów uchwytów meblowych (mm).
export const HANDLE_SPACINGS = [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 416, 448, 480, 512, 640, 800];
export const HANDLE_LIMITS = { spacingMin: 16, spacingMax: 2000, holeMin: 2, holeMax: 20, offsetMin: 10, offsetMax: 1000, shiftMax: 2000 };
export const defaultHandle = () => ({ type: 'bar', spacing: 128, hole: 5, position: 'center', edgeOffset: 40, offsetX: null, offsetY: null });

// Obowiązujące wymiary uchwytu (ustawione albo domyślne). door — front z zawiasami (drzwi).
export function handleOffsets(spec, door) {
  const def = spec.edgeOffset ?? 40;
  return {
    x: spec.offsetX ?? (door ? def : 0),
    y: spec.offsetY ?? (spec.position === 'center' ? 0 : def),
  };
}

// Wymiary uchwytu, które dają podany środek uchwytu (cx, cy — względem lewego dolnego narożnika frontu
// w × h) — do przeciągania uchwytu myszką w widoku 3D.
export function handleOffsetsFor(spec, front, cx, cy) {
  const { width: w, height: h } = front;
  const hinge = front.opening?.hinge;
  const half = spec.type === 'bar' && hinge ? spec.spacing / 2 : 0; // w drzwiach uchwyt jest pionowy
  const x = hinge === 'left' ? w - cx : hinge === 'right' ? cx : cx - w / 2;
  const y = spec.position === 'top' ? h - cy - half : spec.position === 'bottom' ? cy - half : cy - h / 2;
  return { offsetX: Math.round(x), offsetY: Math.round(y) };
}

export const defaultFronts = () => ({
  type: 'none',
  drawers: 3,
  hingeSide: 'left',
  gap: DEFAULT_FRONT_GAP,
  gapV: DEFAULT_FRONT_GAP_V,
  groove: 'none',
  decor: 'none',
  decorMargin: 60, // odległość frezu od krawędzi frontu
  decorSpacing: 100, // rozstaw rowków
  decorGap: 20, // odstęp między liniami ramki podwójnej / potrójnej, ścięcie albo promień narożnika
  handle: defaultHandle(),
  bottomDrawers: defaultBottomDrawers(),
});

// Układ frontów korpusu (od dołu): szuflady (fronts.bottomDrawers) i nad nimi drzwi albo nic (fronts.type):
//  - bottomDrawers.count — liczba szuflad (0 — bez szuflad),
//  - bottomDrawers.zone — do jakiej wysokości (mm od dołu frontów) sięgają szuflady; null — automatycznie:
//    bez drzwi na całą wysokość, z drzwiami po DRAWER_FRONT_DEFAULT mm na szufladę,
//  - bottomDrawers.heights — wysokości frontów (czół) kolejnych szuflad od góry (szuflada 1 — najwyżej);
//    null — automatycznie (szuflady bez wysokości dzielą resztę strefy po równo); gdy wszystkie mają wysokość,
//    strefa szuflad wynika z ich sumy,
//  - bottomDrawers.kind — 'external' (fronty szuflad w linii frontów; drzwi nad nimi) albo 'internal'
//    (czoła szuflad za drzwiami, między bokami; drzwi na całą wysokość, zawiasy omijają szuflady),
//  - fronts.type — nad szufladami: 'none' (otwarte), 'door', 'doubleDoor'. (Dawny rodzaj 'drawers' — same
//    szuflady na całą wysokość — to 'none' + szuflady bez wysokości; patrz frontLayout.)
export const BOTTOM_DRAWER_KINDS = [
  { key: 'external', label: t('zewnętrzne (front w linii)') },
  { key: 'internal', label: t('wewnętrzne (za drzwiami)') },
];
export const UPPER_FRONTS = [
  { key: 'none', label: t('Brak (otwarte)') },
  { key: 'door', label: t('Drzwi pojedyncze') },
  { key: 'doubleDoor', label: t('Drzwi podwójne') },
];
export const DRAWER_FRONT_DEFAULT = 180;
export const FIRST_DRAWER_HEIGHT = 250; // nowa sekcja szuflad — wysokość frontu pierwszej szuflady
export const BOTTOM_DRAWER_LIMITS = { countMax: 10, zoneMin: 60 };
export function defaultBottomDrawers() {
  return { count: 0, zone: null, kind: 'external', heights: [] };
}
// Układ frontów niezależnie od zapisu: { upper: 'none' | 'door' | 'doubleDoor', count, zone, kind }.
const fitHeights = (heights, count) => Array.from({ length: count }, (_, i) => heights?.[i] ?? null);
export function frontLayout(fr) {
  const f = fr ?? { type: 'none' };
  if (f.type === 'drawers') {
    const count = Math.max(1, Math.round(f.drawers ?? 1));
    return { upper: 'none', count, zone: null, kind: 'external', heights: fitHeights([], count) };
  }
  const bd = f.bottomDrawers ?? defaultBottomDrawers();
  const count = Math.max(0, Math.round(bd.count ?? 0));
  return {
    upper: f.type === 'door' || f.type === 'doubleDoor' ? f.type : 'none',
    count,
    zone: bd.zone ?? null,
    kind: bd.kind === 'internal' ? 'internal' : 'external',
    heights: fitHeights(bd.heights, count),
  };
}

// Wysokości frontów szuflad (od góry) w strefie o wysokości zone (mm) ze szczeliną gv między nimi:
// wpisane zostają, automatyczne dzielą resztę po równo. → { heights, zone (gdy wszystkie wpisane — ich suma) }.
export function drawerHeights(lay, zone, gv) {
  const n = lay.count;
  const fixed = lay.heights.filter((h) => h != null);
  if (fixed.length === n) return { heights: [...lay.heights], zone: fixed.reduce((s, h) => s + h, 0) + (n - 1) * gv };
  const auto = (zone - (n - 1) * gv - fixed.reduce((s, h) => s + h, 0)) / (n - fixed.length);
  return { heights: lay.heights.map((h) => h ?? auto), zone };
}
// Zmiana układu frontów (patch: upper, count, zone, kind). Gdy korpus dostaje fronty po raz pierwszy, a ich
// materiał jest domyślny (bez wybranego koloru frontów) — fronty dostają materiał i kolor korpusu.
export function setFrontLayout(cabinet, patch, project) {
  const before = cabinet.fronts ?? defaultFronts();
  const l = { ...frontLayout(before), ...patch };
  l.count = Math.max(0, Math.min(BOTTOM_DRAWER_LIMITS.countMax, Math.round(l.count ?? 0)));
  const fronts = { ...before, type: l.upper, bottomDrawers: { count: l.count, zone: l.zone ?? null, kind: l.kind, heights: fitHeights(l.heights, l.count) } };
  const next = { ...cabinet, fronts };
  const defaultMdf = project?.materials?.find((m) => m.type === 'mdf')?.id ?? null;
  const autoMaterial = !cabinet.frontMaterialId || cabinet.frontMaterialId === defaultMdf;
  if (!hasAnyFronts(before) && hasAnyFronts(fronts) && autoMaterial && !cabinet.colors?.front) {
    return { ...next, frontMaterialId: cabinet.materialId, colors: { ...cabinet.colors, front: cabinet.colors?.body ?? null } };
  }
  return next;
}
// Czoło szuflady wewnętrznej: luz od boków korpusu i od wieńca dolnego, cofnięcie od krawędzi korpusu
// (drzwi zamykają się przed nim).
const INTERNAL_DRAWER = { sideGap: 2, bottomGap: 3, setback: 2 };
// Dystanse pod prowadnice szuflad wewnętrznych (fronts.innerSpacers): listwy na bokach korpusu, na których montuje się
// prowadnice — szuflada wewnętrzna jest węższa o 2 × INNER_SPACER mm i mija prowadniki zawiasów drzwi.
export const INNER_SPACER = 25;
// Zalecana największa szerokość drzwi na zawiasach puszkowych (szersze — ostrzeżenie).
export const DOOR_MAX_WIDTH = 600;
// Zapas między środkiem zawiasu a szufladą wewnętrzną (prowadnik zawiasu na boku korpusu ma ok. 50 mm wysokości).
export const HINGE_DRAWER_CLEAR = 35;
// Najmniejsza odległość środka zawiasu od górnej / dolnej krawędzi drzwi.
const HINGE_MIN_END = 70;

// Uchwyt na froncie (panel — płyta frontu w układzie przestrzeni): otwory { x, y } na licu frontu,
// kierunek (vertical / horizontal) i czy mieści się na froncie (z zapasem 10 mm od krawędzi).
function placeHandle(panel, spec) {
  const { x, y, width: w, height: h } = panel;
  const hinge = panel.opening?.hinge; // drzwi: zawiasy po lewej → uchwyt przy prawej krawędzi
  const vertical = !!hinge;
  const off = handleOffsets(spec, vertical);
  const half = spec.type === 'bar' ? spec.spacing / 2 : 0;
  // środek uchwytu: w drzwiach — przy krawędzi otwierania, w szufladach — od środka szerokości;
  // w pionie — od górnej / dolnej krawędzi (do skrajnego otworu) albo od środka wysokości
  const halfV = vertical ? half : 0;
  const cx = vertical ? (hinge === 'left' ? x + w - off.x : x + off.x) : x + w / 2 + off.x;
  const cy = { top: y + h - off.y - halfV, center: y + h / 2 + off.y, bottom: y + off.y + halfV }[spec.position];
  const holes =
    spec.type === 'knob'
      ? [{ x: cx, y: cy }]
      : vertical
        ? [{ x: cx, y: cy - half }, { x: cx, y: cy + half }]
        : [{ x: cx - half, y: cy }, { x: cx + half, y: cy }];
  const margin = 10;
  const fits = holes.every((p) => p.x >= x + margin && p.x <= x + w - margin && p.y >= y + margin && p.y <= y + h - margin);
  return { type: spec.type, spacing: spec.spacing, hole: spec.hole, vertical, holes, fits };
}

// Opis otworów pod uchwyt do listy formatek: współrzędne od lewego dolnego narożnika frontu (patrząc od przodu),
// np. „otwory pod uchwyt (rozstaw 128 mm): 2 × Ø5 mm — (623; 935), (623; 1063) mm od lewego dolnego narożnika”.
export function describeHandle(panel) {
  const hd = panel.handle;
  if (!hd) return '';
  const r = (v) => Math.round(v * 10) / 10;
  const pts = hd.holes.map((p) => `(${r(p.x - panel.x)}; ${r(p.y - panel.y)})`).join(', ');
  const what = hd.type === 'knob' ? t('otwór pod gałkę') : t('otwory pod uchwyt (rozstaw {s} mm)', { s: hd.spacing });
  return t('{what}: {n} × Ø{d} mm — {pts} mm od lewego dolnego narożnika', { what, n: hd.holes.length, d: hd.hole, pts });
}

// Krawędź frontu (jak w obrzeżu: xMin / xMax / yMin / yMax), na której jest frez uchwytowy.
function grooveEdge(groove, frontKind) {
  if (groove === 'top') return 'yMax';
  if (groove === 'bottom') return 'yMin';
  if (groove !== 'opening') return null;
  // krawędź otwierania: drzwi z zawiasami po lewej — prawa krawędź; szuflady — górna
  return { doorLeftHinge: 'xMax', doorRightHinge: 'xMin', drawer: 'yMax' }[frontKind];
}

// Opis frezów frontu do listy formatek, np. „frez uchwytowy: górna krawędź; frez dekoracyjny: ramka 60 mm”.
export function describeMilling(panel) {
  const m = panel.milling;
  if (!m) return '';
  const edge = { yMax: t('górna krawędź'), yMin: t('dolna krawędź'), xMin: t('lewa krawędź'), xMax: t('prawa krawędź') }[m.groove];
  return [
    edge && t('frez uchwytowy: {edge}', { edge }),
    describeDecor(m),
  ]
    .filter(Boolean)
    .join('; ');
}
export const frontKey = (i) => `front-${i}`;


// --- układ frontów jako lista sekcji (od dołu do góry) ---
// fronts.sections: [{ type, height, … }] — kolejne sekcje frontu od dołu korpusu:
//  - type: 'drawers' (szuflady: count, heights — wysokości frontów od góry, null — automatycznie),
//          'door' (drzwi pojedyncze: hingeSide), 'doubleDoor' (drzwi podwójne), 'open' (bez frontu),
//  - height: wysokość sekcji (mm, z jej frontami); null — automatycznie: sekcje bez wysokości dzielą resztę po równo
//    (szuflady ze wszystkimi wysokościami wpisanymi mają wysokość z ich sumy),
//  - inner (drzwi / otwarte): szuflady wewnętrzne w tej sekcji { count, zone (do wysokości od dołu sekcji; null —
//    po DRAWER_FRONT_DEFAULT na szufladę), heights } — za drzwiami; zawiasy tych drzwi je omijają.
// Starsze zapisy (fronts.type + bottomDrawers, dawny rodzaj „Szuflady”) — przeliczane w frontSections.
export const SECTION_TYPES = [
  { key: 'drawers', label: t('Szuflady') },
  { key: 'door', label: t('Drzwi pojedyncze') },
  { key: 'doubleDoor', label: t('Drzwi podwójne') },
  { key: 'open', label: t('Otwarte (bez frontu)') },
];
export const SECTION_LIMITS = { sections: 12, drawers: 10, minHeight: 1 };
const fitList = (list, count) => Array.from({ length: count }, (_, i) => (list?.[i] == null || !Number.isFinite(Number(list[i])) ? null : Math.max(SECTION_LIMITS.minHeight, Number(list[i]))));
const optNum = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(SECTION_LIMITS.minHeight, Number(v)));

export function normalizeSection(s, fr) {
  const type = SECTION_TYPES.some((t) => t.key === s?.type) ? s.type : 'open';
  const out = { type, height: optNum(s?.height) };
  if (type === 'drawers') {
    out.count = Math.max(1, Math.min(SECTION_LIMITS.drawers, Math.round(Number(s.count) || 1)));
    out.heights = fitList(s.heights, out.count);
  } else {
    if (type === 'door') out.hingeSide = (s.hingeSide ?? fr?.hingeSide) === 'right' ? 'right' : 'left';
    const ic = Math.max(0, Math.min(SECTION_LIMITS.drawers, Math.round(Number(s.inner?.count) || 0)));
    if (ic) out.inner = { count: ic, zone: optNum(s.inner.zone), heights: fitList(s.inner.heights, ic) };
  }
  return out;
}

// Sekcje frontu (znormalizowane, od dołu) — także ze starszych zapisów.
export function frontSections(fr) {
  const f = fr ?? { type: 'none' };
  if (Array.isArray(f.sections)) return f.sections.slice(0, SECTION_LIMITS.sections).map((s) => normalizeSection(s, f));
  const l = frontLayout(f);
  const gv = f.gapV ?? DEFAULT_FRONT_GAP_V;
  const secs = [];
  if (l.count && l.kind !== 'internal') {
    // dawne szuflady od dołu: strefa wpisana albo (z drzwiami) po DRAWER_FRONT_DEFAULT na szufladę
    const zone = l.zone ?? (l.upper !== 'none' && l.heights.some((h) => h == null) ? l.heights.reduce((s, h) => s + (h ?? DRAWER_FRONT_DEFAULT), 0) + (l.count - 1) * gv : null);
    secs.push({ type: 'drawers', height: zone, count: l.count, heights: l.heights });
    if (l.upper !== 'none') secs.push({ type: l.upper, height: null, hingeSide: f.hingeSide });
    else if (l.zone != null) secs.push({ type: 'open', height: null });
  } else if (l.count) {
    secs.push({ type: l.upper === 'none' ? 'open' : l.upper, height: null, hingeSide: f.hingeSide, inner: { count: l.count, zone: l.zone, heights: l.heights } });
  } else if (l.upper !== 'none') secs.push({ type: l.upper, height: null, hingeSide: f.hingeSide });
  return secs.map((s) => normalizeSection(s, f));
}

// --- układ frontów: wnętrze (szuflady, wolne przestrzenie) i drzwi przykrywające wybrane części wnętrza ---
// fronts.parts: [{ id, type: 'drawer' | 'space', height }] — części wnętrza od dołu; height null — automatycznie
//   (części bez wysokości dzielą resztę po równo),
// fronts.doors: [{ id, type: 'door' | 'doubleDoor', hingeSide, covers: [id części] }] — drzwi przykrywają ciągły zakres
//   części (od najniższej do najwyższej z covers). Szuflada przykryta drzwiami jest wewnętrzna (czoło za drzwiami,
//   zawiasy ją omijają), nieprzykryta — ma własny front; wolna przestrzeń nieprzykryta — korpus tam jest otwarty.
// Starsze zapisy (sekcje, fronts.type + bottomDrawers, dawny rodzaj „Szuflady”) — przeliczane w frontParts.
export const PART_TYPES = [
  { key: 'drawer', label: t('Szuflada (z frontem)') },
  { key: 'innerDrawer', label: t('Szuflada wewnętrzna') },
  { key: 'space', label: t('Wolna przestrzeń') },
];
export const PART_LIMITS = { parts: 16, doors: 6, minHeight: 1 };
export const FRONT_PART_MIN = 40; // najmniejsza szuflada / część przy zmianie wysokości myszką
const partHeight = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(PART_LIMITS.minHeight, Number(v)));

// Zakres części [od, do] (indeksy) przykrytych drzwiami.
export function doorSpan(door, parts) {
  const idx = door.covers.map((id) => parts.findIndex((p) => p.id === id)).filter((i) => i >= 0);
  return idx.length ? [Math.min(...idx), Math.max(...idx)] : null;
}

function normalizeParts(raw) {
  const parts = (Array.isArray(raw?.parts) ? raw.parts : [])
    .slice(0, PART_LIMITS.parts)
    .map((p) => {
      const type = p?.type === 'drawer' || p?.type === 'innerDrawer' ? p.type : 'space';
      const part = { id: typeof p?.id === 'string' && p.id ? p.id : newId(), type, height: partHeight(p?.height) };
      // system szuflady (metalowe boki, docinane dno i plecy) — model/drawerSystems.js
      const system = type !== 'space' ? normalizeDrawerSystem(p?.system) : null;
      if (system) part.system = system;
      return part;
    });
  const used = new Set();
  const doors = [];
  for (const d of (Array.isArray(raw?.doors) ? raw.doors : []).slice(0, PART_LIMITS.doors)) {
    const span = doorSpan({ covers: Array.isArray(d?.covers) ? d.covers : [] }, parts);
    if (!span) continue;
    // ciągły zakres; części należące już do innych drzwi — pomijamy (drzwi się nie nakładają)
    const covers = parts.slice(span[0], span[1] + 1).map((p) => p.id).filter((id) => !used.has(id));
    if (!covers.length) continue;
    covers.forEach((id) => used.add(id));
    const door = { id: typeof d?.id === 'string' && d.id ? d.id : newId(), type: d?.type === 'doubleDoor' ? 'doubleDoor' : 'door', hingeSide: d?.hingeSide === 'right' ? 'right' : 'left', covers };
    const hinges = normalizeDoorHinges(d?.hinges);
    if (hinges) door.hinges = hinges;
    doors.push(door);
  }
  return { parts, doors };
}

// Starsze sekcje → części wnętrza i drzwi.
function partsFromSections(secs, gv) {
  const parts = [];
  const doors = [];
  const add = (type, height) => {
    const p = { id: newId(), type, height: height ?? null };
    parts.push(p);
    return p.id;
  };
  for (const s of secs) {
    if (s.type === 'drawers') {
      [...s.heights].reverse().forEach((h) => add('drawer', h)); // (w sekcji od góry, części — od dołu)
      continue;
    }
    const covered = [];
    if (s.inner) {
      // szuflady wewnętrzne bez wysokości: dzieliły strefę „do wysokości” (albo po DRAWER_FRONT_DEFAULT mm)
      const n = s.inner.count;
      const fixed = s.inner.heights.filter((h) => h != null);
      const zone = s.inner.zone ?? (n * DRAWER_FRONT_DEFAULT + (n - 1) * gv);
      const auto = n > fixed.length ? Math.max(FRONT_PART_MIN, (zone - (n - 1) * gv - fixed.reduce((a, b) => a + b, 0)) / (n - fixed.length)) : null;
      [...s.inner.heights].reverse().forEach((h) => covered.push(add('drawer', h ?? Math.round(auto))));
    }
    const innerSum = s.inner && s.inner.heights.every((h) => h != null) ? s.inner.heights.reduce((a, b) => a + b, 0) + s.inner.count * gv : s.inner ? null : 0;
    const rest = s.height != null && innerSum != null ? s.height - innerSum : null;
    covered.push(add('space', rest != null && rest > 0 ? rest : s.inner ? null : s.height));
    if (s.type === 'door' || s.type === 'doubleDoor') doors.push({ type: s.type, hingeSide: s.hingeSide, covers: covered });
  }
  return { parts, doors };
}

// Wnętrze i drzwi (znormalizowane) — także ze starszych zapisów.
export function frontParts(fr) {
  const f = fr ?? {};
  if (Array.isArray(f.parts)) return normalizeParts(f);
  return normalizeParts(partsFromSections(frontSections(f), f.gapV ?? DEFAULT_FRONT_GAP_V));
}

export const hasAnyFronts = (fr) => {
  const st = frontParts(fr);
  return st.doors.length > 0 || st.parts.some((p) => p.type !== 'space');
};

// Zapis wnętrza i drzwi. Gdy korpus dostaje fronty po raz pierwszy, a ich materiał jest domyślny (bez wybranego
// koloru frontów) — fronty dostają materiał i kolor korpusu.
export function setFrontParts(cabinet, state, project) {
  const before = cabinet.fronts ?? defaultFronts();
  const st = normalizeParts(state);
  const fronts = { ...before, parts: st.parts, doors: st.doors };
  const next = { ...cabinet, fronts };
  const defaultMdf = project?.materials?.find((m) => m.type === 'mdf')?.id ?? null;
  const autoMaterial = !cabinet.frontMaterialId || cabinet.frontMaterialId === defaultMdf;
  if (!hasAnyFronts(before) && hasAnyFronts(fronts) && autoMaterial && !cabinet.colors?.front) {
    return { ...next, frontMaterialId: cabinet.materialId, colors: { ...cabinet.colors, front: cabinet.colors?.body ?? null } };
  }
  return next;
}

// Zakresy części [od, do] (mm) w obrębie frontów [y0, y1] ze szczeliną gv między częściami.
// Gdy wpisane wysokości się nie mieszczą, części są zmniejszone proporcjonalnie, żeby nie wychodziły poza korpus;
// o ile za dużo — ranges.overflow (mm, do ostrzeżenia).
// extra[i] — dodatkowe miejsce nad częścią i (np. odstęp na palce nad szufladą wewnętrzną) — nie wlicza się do jej wysokości
// Wolne przestrzenie z wpisaną wysokością dopasowują się same: gdy części się nie mieszczą, najpierw (proporcjonalnie)
// zmniejszają się wolne przestrzenie, a dopiero gdy to nie wystarczy — szuflady. ranges.fittedSpaces — były zmniejszone.
export function partRanges(parts, y0, y1, gv, extra = []) {
  const extraSum = parts.reduce((a, _, i) => a + (i < parts.length - 1 ? extra[i] ?? 0 : 0), 0);
  const avail = Math.max(0, y1 - y0 - (parts.length - 1) * gv - extraSum);
  const isSpace = (p) => p.type === 'space';
  const fixedSpaces = parts.filter((p) => p.height != null && isSpace(p)).reduce((a, p) => a + p.height, 0);
  const fixedOther = parts.filter((p) => p.height != null && !isSpace(p)).reduce((a, p) => a + p.height, 0);
  const fixed = fixedSpaces + fixedOther;
  const autos = parts.filter((p) => p.height == null).length;
  // za dużo: najpierw przestrzenie (do zera), potem reszta proporcjonalnie
  const excess = Math.max(0, fixed - avail);
  const spaceScale = fixedSpaces > 0 ? Math.max(0, (fixedSpaces - excess) / fixedSpaces) : 1;
  const otherScale = fixedOther > avail && fixedOther > 0 ? avail / fixedOther : 1;
  const used = fixedSpaces * spaceScale + fixedOther * otherScale;
  const autoH = autos ? Math.max(0, (avail - used) / autos) : 0;
  let cur = y0;
  const ranges = parts.map((p, i) => {
    const h = p.height != null ? p.height * (isSpace(p) ? spaceScale : otherScale) : autoH;
    const r = [cur, cur + h];
    cur += h + gv + (extra[i] ?? 0);
    return r;
  });
  ranges.overflow = Math.max(0, fixedOther - avail); // (przestrzenie się dopasowują — nie są błędem)
  ranges.fittedSpaces = spaceScale < 1;
  return ranges;
}

// Kolejność frontów (klucze front-N): najpierw drzwi (od najwyżej sięgających) — drzwi zachowują front-0 / front-1
// i swoje ustawienia; potem fronty szuflad nieprzykrytych (od góry). Czoła szuflad przykrytych — idrawer-N (od góry).
// → { fronts: [{ door, part: 'door' | 'left' | 'right' } | { index, part: 'drawer' }], inner: [{ index, door }] }
export function frontSlots(st) {
  const { parts, doors } = st;
  const coveredBy = new Map();
  doors.forEach((d, j) => d.covers.forEach((id) => coveredBy.set(id, j)));
  const order = doors.map((_, j) => j).sort((a, b) => (doorSpan(doors[b], parts)?.[1] ?? 0) - (doorSpan(doors[a], parts)?.[1] ?? 0));
  const fronts = [];
  for (const j of order) {
    if (doors[j].type === 'door') fronts.push({ door: j, part: 'door' });
    else fronts.push({ door: j, part: 'left' }, { door: j, part: 'right' });
  }
  const inner = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].type === 'space') continue;
    // szuflada wewnętrzna (zawsze) albo szuflada przykryta drzwiami — czoło w korpusie; inaczej — własny front
    if (parts[i].type === 'innerDrawer' || coveredBy.has(parts[i].id)) inner.push({ index: i, door: coveredBy.get(parts[i].id) ?? null });
    else fronts.push({ index: i, part: 'drawer' });
  }
  return { fronts, inner };
}

// Zmiana rodzaju frontu (dawne pole „Rodzaj”): drzwi na całą wysokość albo bez frontów.
export function setFrontType(cabinet, type, project) {
  if (type !== 'door' && type !== 'doubleDoor') return setFrontParts(cabinet, { parts: [], doors: [] }, project);
  const id = newId();
  return setFrontParts(cabinet, { parts: [{ id, type: 'space', height: null }], doors: [{ type, hingeSide: 'left', covers: [id] }] }, project);
}


// Rodzaje zawiasów puszkowych (do wyboru w okienku „Zawias”). cup — średnica puszki (mm), angle — kąt otwarcia.
// Później: marka / producent / model (door.hinges.brand, .model).
export const HINGE_TYPES = [
  { key: 'overlay', label: t('Zawias nakładany (110°)'), cup: 35, angle: 110, accessory: t('Zawias puszkowy Ø35 nakładany 110°') },
  { key: 'zero155', label: t('Zawias z zerowym uskokiem (155°)'), cup: 35, angle: 155, accessory: t('Zawias puszkowy Ø35 z zerowym uskokiem 155°') },
];
export const DEFAULT_HINGE_TYPE = 'overlay';
export const hingeType = (key) => HINGE_TYPES.find((t) => t.key === key) ?? HINGE_TYPES[0];
// najmniejsza odległość środka zawiasu od górnej / dolnej krawędzi drzwi przy ręcznym ustawianiu (mm)
export const HINGE_EDGE_MIN = 50;
export const HINGE_LIMITS = { min: 1, max: 8 };

// Ustawienia zawiasów drzwi (fronts.doors[j].hinges): { type, pos: { door | left | right: [mm od dołu skrzydła] } } —
// pos[skrzydło] brak — zawiasy automatyczne (liczba z wysokości drzwi, standardowe położenia).
function normalizeDoorHinges(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = { type: hingeType(raw.type).key };
  const pos = {};
  for (const w of ['door', 'left', 'right']) {
    const ys = raw.pos?.[w];
    if (Array.isArray(ys)) {
      const clean = ys.map(Number).filter(Number.isFinite).slice(0, HINGE_LIMITS.max);
      if (clean.length >= HINGE_LIMITS.min) pos[w] = clean;
    }
  }
  if (Object.keys(pos).length) out.pos = pos;
  return out;
}

// Liczba zawiasów puszkowych na drzwi o danej wysokości (typowe zalecenia producentów).
export const hingesFor = (height) => (height <= 900 ? 2 : height <= 1600 ? 3 : height <= 2000 ? 4 : 5);

// Otwory pod zawiasy puszkowe w drzwiach (wiercone od tyłu frontu): puszka Ø35 mm, głębokość 12 mm,
// środek 22,5 mm od krawędzi z zawiasami; skrajne zawiasy 100 mm od górnej i dolnej krawędzi,
// pozostałe — równo między nimi. Liczba zawiasów — hingesFor(wysokość).
export const HINGE_CUP = { diameter: 35, depth: 12, edgeDistance: 22.5, endDistance: 100 };

// Zawiasy drzwi z pasami zakazanymi (bands — [od, do] w mm w układzie przestrzeni, np. wysokości szuflad
// wewnętrznych z zapasem): standardowe położenia, a gdy któryś zawias wypada w zakazanym pasie — zawiasy
// przenoszą się na najdłuższy wolny odcinek drzwi (skrajne co najmniej HINGE_MIN_END od krawędzi, zwykle
// endDistance), rozłożone równo. → { holes, moved (przesunięte), conflict (nie da się ominąć) }.
export function hingePlacement(panel, bands = []) {
  const holes = hingeHoles(panel);
  if (!holes.length || !bands.length) return { holes, moved: false, conflict: false };
  const { y, height: h } = panel;
  const forb = bands.map(([a, b]) => [a - y, b - y]).filter(([a, b]) => b > 0 && a < h);
  const ok = (v) => forb.every(([a, b]) => v <= a || v >= b);
  if (holes.every((p) => ok(p.y - y))) return { holes, moved: false, conflict: false };
  // wolne odcinki [HINGE_MIN_END, h − HINGE_MIN_END] bez pasów zakazanych
  let free = [[HINGE_MIN_END, h - HINGE_MIN_END]];
  for (const [a, b] of forb) free = free.flatMap(([p, q]) => [[p, Math.min(q, a)], [Math.max(p, b), q]]).filter(([p, q]) => q > p);
  const best = free.reduce((m, s) => (s[1] - s[0] > m[1] - m[0] ? s : m), [0, -1]);
  const { endDistance: d } = HINGE_CUP;
  const lo = Math.max(best[0], Math.min(d, best[1]));
  const hi = Math.min(best[1], Math.max(h - d, best[0]));
  const span = hi - lo;
  if (span < 100) return { holes, moved: false, conflict: true }; // za mało miejsca na dwa zawiasy
  const n = Math.max(2, Math.min(holes.length, Math.floor(span / 100) + 1));
  const x = holes[0].x;
  const moved = Array.from({ length: n }, (_, i) => ({ x, y: y + lo + (span * i) / (n - 1) }));
  return { holes: moved, moved: true, conflict: false };
}

// custom — położenia ustawione ręcznie (mm od dołu skrzydła; null — automatyczne), w granicach drzwi
export function hingeHoles(panel, custom = null) {
  const side = panel.opening?.hinge;
  if (!side) return [];
  const { x, y, width: w, height: h } = panel;
  if (custom?.length) {
    const cx = side === 'left' ? x + HINGE_CUP.edgeDistance : x + w - HINGE_CUP.edgeDistance;
    const lo = Math.min(HINGE_EDGE_MIN, h / 2);
    return custom.map((v) => ({ x: cx, y: y + Math.min(h - lo, Math.max(lo, v)) }));
  }
  const n = hingesFor(h);
  const { edgeDistance: e, endDistance: d } = HINGE_CUP;
  const span = Math.max(0, h - 2 * d);
  const cx = side === 'left' ? x + e : x + w - e;
  return Array.from({ length: n }, (_, i) => ({ x: cx, y: y + d + (n > 1 ? (span * i) / (n - 1) : span / 2) }));
}

// Opis otworów pod zawiasy do listy formatek: strona i wysokości środków od dolnej krawędzi (odległość od
// krawędzi bocznej jest standardowa dla zawiasu — wierci ją producent frontów).
export function describeHinges(panel) {
  if (!panel.hinges?.length) return '';
  const r = (v) => Math.round(v * 10) / 10;
  const ys = panel.hinges.map((p) => r(p.y - panel.y)).join(', ');
  const { depth } = HINGE_CUP;
  const ht = hingeType(panel.hingeType);
  const diameter = ht.cup;
  const v = { type: ht.label.toLowerCase(), n: panel.hinges.length, d: diameter, depth, ys };
  return panel.opening?.hinge === 'right'
    ? t('otwory pod zawiasy (od tyłu, {type}): {n} × Ø{d} mm, gł. {depth} mm, przy prawej krawędzi (od przodu), odległość od krawędzi standardowa — wysokości od dołu: {ys} mm', v)
    : t('otwory pod zawiasy (od tyłu, {type}): {n} × Ø{d} mm, gł. {depth} mm, przy lewej krawędzi (od przodu), odległość od krawędzi standardowa — wysokości od dołu: {ys} mm', v);
}

// Półki: position 'even' — równo rozłożone (domyślnie), 'at' — na wysokości y (od dołu korpusu);
// depth: null = pełna głębokość wnętrza (od pleców do przodu), liczba — półka płytsza (skrócona od przodu).
export function createShelf(cabinet) {
  return { id: newId(), position: 'even', y: Math.round(cabinet.height / 2), depth: null };
}
export const shelfKey = (s) => `shelf-${s.id}`;
// półka nad najwyższą szufladą (część szuflad, fronts.drawerShelf) — osobny klucz, nie „shelf-…” (nie ma jej
// w cabinet.shelves: nie przeciąga się jak zwykła półka, idzie razem z szufladą)
export const DRAWER_SHELF_KEY = 'dshelf';

// Usunięcie półek korpusu po kluczach płyt („shelf-<id>”); pozostałe półki rozłożone równo dalej się rozkładają.
export const removeShelves = (cabinet, keys) => ({ ...cabinet, shelves: (cabinet.shelves ?? []).filter((s) => !keys.includes(shelfKey(s))) });

// Ręczna zmiana wysokości jednej półki: pozostałe półki zostają dokładnie tam, gdzie są
// (równo rozłożone są „zamrażane” na swoich wysokościach), a zmieniana dostaje wysokość y.
export function setShelfY(cabinet, shelfId, y, project) {
  const frozen = new Map(cabinet.shelves.map((s) => [s.id, Math.round(shelfPlacement(cabinet, s, project).y)]));
  return {
    ...cabinet,
    shelves: cabinet.shelves.map((s) =>
      s.id === shelfId ? { ...s, position: 'at', y } : s.position === 'even' ? { ...s, position: 'at', y: frozen.get(s.id) } : s,
    ),
  };
}

// Wszystkie półki korpusu z powrotem równo rozłożone.
export const spreadShelvesEvenly = (cabinet) => ({
  ...cabinet,
  shelves: cabinet.shelves.map((s) => ({ ...s, position: 'even' })),
});

// Nowa półka: gdy wszystkie półki są równo rozłożone — też równo (rozkład przelicza się dla wszystkich);
// gdy są ustawione ręcznie — w środku największego prześwitu (pozostałe się nie ruszają).
export function addShelf(cabinet, project) {
  const shelf = createShelf(cabinet);
  const shelves = cabinet.shelves ?? [];
  if (shelves.every((s) => s.position === 'even')) return { ...cabinet, shelves: [...shelves, shelf] };
  const panels = cabinetPanels(cabinet, project);
  const base = cabinet.y + legHeight(cabinet);
  const bottom = panels.find((p) => p.key === 'bottom');
  const tops = panels.filter((p) => ['top', 'topSlope', 'railFront', 'railBack'].includes(p.key));
  const t = panels.find((p) => p.key.startsWith('shelf-'))?.height ?? 18;
  // zajęte pasy: wieniec dolny, półki, wieniec górny
  const bands = [
    [-Infinity, bottom ? bottom.y + bottom.height - base : 0],
    ...panels.filter((p) => p.key.startsWith('shelf-')).map((p) => [p.y - base, p.y - base + p.height]),
    [tops.length ? Math.min(...tops.map((p) => p.y - base)) : cabinet.height, Infinity],
  ].sort((a, b) => a[0] - b[0]);
  let best = null;
  for (let i = 0; i < bands.length - 1; i++) {
    const [from, to] = [bands[i][1], bands[i + 1][0]];
    if (to - from > t && (!best || to - from > best[1] - best[0])) best = [from, to];
  }
  const y = best ? Math.round((best[0] + best[1] - t) / 2) : shelf.y;
  return { ...cabinet, shelves: [...shelves, { ...shelf, position: 'at', y }] };
}

// Położenie (spód półki od dołu korpusu, bez nóżek) i głębokość półki — tak, jak ją rozmieszcza cabinetPanels.
export function shelfPlacement(cabinet, shelf, project) {
  const panel = cabinetPanels(cabinet, project).find((p) => p.key === shelfKey(shelf));
  if (!panel) return { y: shelf.y ?? 0, depth: shelf.depth ?? cabinet.depth };
  const y = panel.y - cabinet.y - legHeight(cabinet);
  // głębokość z modelu (przycięcie pod skos nie zmienia ustawionej głębokości)
  const base = cabinet.shelves.find((s) => s.id === shelf.id);
  return { y, depth: base?.depth ?? panel.depth };
}

// Wysokość spodu poprzeczki od dołu korpusu (bez nóżek) — tak, jak ją rozmieszcza cabinetPanels.
export function stiffenerY(cabinet, st, project) {
  const panel = cabinetPanels(cabinet, project).find((p) => p.key === stiffenerKey(st));
  return panel ? panel.y - cabinet.y - legHeight(cabinet) : (st.y ?? 0);
}
const stiffenerName = (s) =>
  ({ backTop: t('Poprzeczka tylna górna'), backBottom: t('Poprzeczka tylna dolna'), backAt: t('Poprzeczka tylna'), even: t('Poprzeczka tylna') })[s.position] ?? t('Poprzeczka tylna');

// Nazwy płyt i frontów liczone w cabinetPanels (tam „t” to grubość płyty — stąd funkcje na zewnątrz).
const SHELF_NAME = () => t('Półka');
const DRAWER_SHELF_NAME = () => t('Półka nad szufladami');
const doorFrontName = (m, d, part) =>
  d.type === 'door'
    ? d.hingeSide === 'right' ? t('Front drzwi{m} (zawiasy prawe)', { m }) : t('Front drzwi{m} (zawiasy lewe)', { m })
    : part === 'left' ? t('Front drzwi{m} lewy', { m }) : t('Front drzwi{m} prawy', { m });
const drawerFrontName = (n) => t('Front szuflady {n}', { n });
const innerDrawerFrontName = (n) => t('Czoło szuflady wewnętrznej {n}', { n });
const wallName = (side) => (side === 'left' ? t('ściana lewa') : t('ściana prawa'));
const obstacleName = () => t('przeszkoda');

// Blendy boczne (osobno dla lewej i prawej strony).
//  plinth — cokół boczny: płyta pod korpusem w płaszczyźnie boku, zasłania nóżki z boku,
//  full   — panel boczny na pełną wysokość (od podłogi do góry korpusu), przy boku korpusu,
//  filler — blenda boczna: pas w płaszczyźnie frontu przy boku (wypełnia szczelinę do ściany);
//           opcjonalnie (wallPanel) z panelem na pełną wysokość po zewnętrznej stronie blendy,
//           przylegającym do ściany: korpus → blenda boczna → panel → ściana.
export const SIDE_BLEND_TYPES = [
  { key: 'none', label: t('Brak') },
  { key: 'plinth', label: t('Cokół boczny (pod korpusem)') },
  { key: 'full', label: t('Panel na pełną wysokość') },
  { key: 'filler', label: t('Blenda boczna') },
];

// Elementy korpusu. `thicknessAxis` — oś, wzdłuż której mierzymy grubość płyty
// (dla listwy przy ścianie grubość jest w osi Z — patrz cabinetPanels).
export const PANEL_DEFS = [
  { key: 'left', name: t('Bok lewy'), thicknessAxis: 'x' },
  { key: 'right', name: t('Bok prawy'), thicknessAxis: 'x' },
  { key: 'bottom', name: t('Wieniec dolny'), thicknessAxis: 'y' },
  { key: 'top', name: t('Wieniec górny'), thicknessAxis: 'y' },
  { key: 'topSlope', name: t('Wieniec górny skośny'), thicknessAxis: 'y' },
  { key: 'sideSlopeLeft', name: t('Bok lewy skośny'), thicknessAxis: 'x' },
  { key: 'sideSlopeRight', name: t('Bok prawy skośny'), thicknessAxis: 'x' },
  { key: 'railFront', name: t('Trawers przedni'), thicknessAxis: 'y' },
  { key: 'railBack', name: t('Trawers tylny'), thicknessAxis: 'y' },
  { key: 'back', name: t('Plecy'), thicknessAxis: 'z' },
  { key: 'blendLeft', name: t('Blenda lewa'), thicknessAxis: 'x' },
  { key: 'blendRight', name: t('Blenda prawa'), thicknessAxis: 'x' },
  { key: 'wallPanelLeft', name: t('Panel lewy (przy ścianie)'), thicknessAxis: 'x' },
  { key: 'wallPanelRight', name: t('Panel prawy (przy ścianie)'), thicknessAxis: 'x' },
];

// Ręczne zmiany elementu: wymiary (sx, sy, sz) i przesunięcia (dx, dy, dz) w osiach X/Y/Z.
// Element jest domyślnie powiązany z korpusem: jego wymiary (poza grubością) wynikają z wymiarów
// korpusu, a ich zmiana zmienia korpus (patrz resizePanelLinked). Flaga `free` odłącza element —
// wtedy ręczne wymiary dotyczą tylko jego.
export const OVERRIDE_KEYS = ['sx', 'sy', 'sz', 'dx', 'dy', 'dz'];

const AXIS_PROP = { x: 'width', y: 'height', z: 'depth' };

export const CABINET_LIMITS = { sizeMin: 50, sizeMax: LIMITS.spaceMax };

export function defaultAccessories() {
  return {
    legs: { enabled: false, height: 80 },
    sideBlends: {
      left: { ...defaultSideBlend() },
      right: { ...defaultSideBlend() },
    },
  };
}

// flushFront — panel boczny / listwa wysunięte do linii frontu (o grubość blendy górnej / frontu),
// extend     — ręczne wysunięcie do przodu, gdy flushFront jest wyłączone.
function defaultSideBlend() {
  // allowance — zapas na docięcie listwy (w stronę ściany); nie liczy się do kolizji
  // hidden — blendy tej strony ukryte w widoku 3D
  // width: null = automatycznie (wypełnia wolne miejsce do ściany / sąsiada — patrz sideBlendWidth)
  // wallPanelDepth — głębokość panelu przy ścianie liczona od frontu (null = pełna głębokość korpusu);
  //                  zwykle widać tylko jego przód, więc nie ma sensu ciąć go na całą głębokość
  return {
    type: 'none',
    width: null,
    wallPanel: false,
    wallPanelDepth: DEFAULT_WALL_PANEL_DEPTH,
    // fullPanelDepth — to samo dla panelu na pełną wysokość; domyślnie pełna głębokość (bok zwykle widać cały)
    fullPanelDepth: null,
    flushFront: false,
    extend: 0,
    allowance: 0,
    hidden: false,
    // toCeiling — blenda / panel górą do sufitu albo skosu (docięta pod kąt skosu), gdy korpus
    // sam sięga sufitu lub skosu; wyłączone — wysokość korpusu.
    toCeiling: true,
  };
}

// O ile panel boczny danej strony wystaje przed korpus.
export function sidePanelExtension(cabinet, side, project) {
  const sb = cabinet.sideBlends?.[side];
  if (!sb) return 0;
  return sb.flushFront ? cabinetContext(cabinet, project).frontThickness : (sb.extend ?? 0);
}

// Góra korpusu pod skos (skos przy tylnej albo przedniej ścianie): korpus stojący pod skosem
// dostaje skośną górę — boki, plecy i blendy są docięte równolegle do skosu, a wieniec górny
// leży pod kątem. `gap` — luz montażowy między korpusem a skosem (mm, prostopadle do skosu);
// null = luz ustawiony przy skosie (Przestrzeń → skos), liczba = wyjątek dla tego korpusu.
export const SLOPE_TOP_GAP = DEFAULT_SLOPE_GAP;
export const defaultSlopeTop = () => ({ enabled: true, gap: null });
const gapFor = (cabinet, plane) => cabinet.slopeTop?.gap ?? plane.gap ?? SLOPE_TOP_GAP;

// Luz do skosu, który obowiązuje korpus (do wyświetlenia): własny albo ze skosu w głąb.
export function slopeTopGap(cabinet, project) {
  const plane = slopePlanes(project.space).find((pl) => pl.side === 'back' || pl.side === 'front');
  return plane ? gapFor(cabinet, plane) : (cabinet.slopeTop?.gap ?? SLOPE_TOP_GAP);
}

// Płaszczyzna, pod którą dopasowujemy górę korpusu: normal · p <= outer (normal jednostkowy),
// albo null, gdy korpus nie sięga skosu (albo skośna góra jest wyłączona).
// Na razie tylko skosy biegnące w głąb (przy tylnej / przedniej ścianie).
export function slopeTopPlane(cabinet, project) {
  if (!project?.space || cabinet.slopeTop?.enabled === false) return null;
  const top = cabinet.y + legHeight(cabinet) + cabinet.height;
  for (const pl of slopePlanes(project.space)) {
    if (pl.side !== 'back' && pl.side !== 'front') continue;
    const l = Math.hypot(...pl.normal);
    const normal = pl.normal.map((v) => v / l);
    const outer = pl.offset / l - gapFor(cabinet, pl);
    const cuts = [cabinet.z, cabinet.z + cabinet.depth].some((z) => normal[1] * top + normal[2] * z > outer + 0.01);
    if (cuts) return { normal, outer, side: pl.side };
  }
  return null;
}

// --- korpus przy skośnej ścianie (kształt podłogi, model/outline.js) ---
// Korpus przysunięty do skośnej ściany bocznej dostaje skośny bok równoległy do ściany (jak skośna góra pod skosem):
// wieńce, półki, poprzeczki i plecy są docięte pod kątem, a prosty bok zostaje tylko tam, gdzie mieści się za
// skośnym. `gap` — luz między skośnym bokiem a ścianą (mm, prostopadle do ściany); null — WALL_FIT_GAP.
export const WALL_FIT_GAP = 10;
export const defaultWallFit = () => ({ enabled: true, gap: null });
export const SIDE_SLOPE_KEY = { left: 'sideSlopeLeft', right: 'sideSlopeRight' };

// Płaszczyzny skośnych ścian, w które wchodzi korpus: [{ side: 'left' | 'right', normal (jednostkowy, poziomy),
// outer (normal · p <= outer — po stronie korpusu, z luzem), angle (° od ściany bocznej) }] — najwyżej jedna na stronę.
// Ściany skośne „tylne” (za korpusem, bliżej poziomu w rzucie) pomijamy — wtedy korpus odsuwa się do przodu
// (fitCabinetToSpace); ściany boczne pod każdym kątem (także ścinające przedni narożnik) dają skośny bok.
export function wallFitPlanes(cabinet, project) {
  const space = project?.space;
  if (!space?.outline || cabinet.wallFit?.enabled === false) return [];
  const gap = cabinet.wallFit?.gap ?? WALL_FIT_GAP;
  const [x0, x1, z0, z1] = [cabinet.x, cabinet.x + cabinet.width, cabinet.z, cabinet.z + cabinet.depth];
  const corners = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]];
  const found = {};
  for (const e of outlineEdges(space)) {
    if (e.open) continue;
    const [dx, dz] = [e.b[0] - e.a[0], e.b[1] - e.a[1]];
    if (Math.abs(dx) < 1 || Math.abs(dz) < 1) continue; // ściana prosta — korpus jej nie dociąga
    const [nx, nz] = edgeOutward(e, space.outline);
    if (!isSideWallNormal(nx, nz)) continue; // ściana za korpusem (skośna tylna) albo prawie równoległa do przodu
    // ściana musi biec wzdłuż korpusu (w jego głębokości), a środek korpusu — być po wewnętrznej stronie
    if (Math.max(e.a[1], e.b[1]) < z0 || Math.min(e.a[1], e.b[1]) > z1) continue;
    const outer = nx * e.a[0] + nz * e.a[1] - gap;
    if (nx * (x0 + x1) / 2 + nz * (z0 + z1) / 2 > outer) continue;
    const depth = Math.max(...corners.map(([x, z]) => nx * x + nz * z - outer));
    if (depth <= 0.5) continue;
    const side = nx < 0 ? 'left' : 'right';
    if (!found[side] || depth > found[side].depth) {
      found[side] = { side, normal: [nx, 0, nz], outer, depth, angle: (Math.atan2(Math.abs(nz), Math.abs(nx)) * 180) / Math.PI, zRange: [Math.min(e.a[1], e.b[1]), Math.max(e.a[1], e.b[1])] };
    }
  }
  return Object.values(found);
}

// Największa wysokość korpusu (bez nóżek) w danym miejscu: pod sufitem i skosami.
// Skos w głąb (tył / przód) przy włączonej skośnej górze ogranicza tylko najwyższy punkt
// korpusu (resztę załatwia skośna góra), pozostałe skosy — najniższy.
// Luz do sufitu, który obowiązuje korpus: własny (wyjątek) albo z przestrzeni.
export function ceilingGapFor(cabinet, project) {
  return cabinet.ceilingGap ?? project?.space?.ceilingGap ?? DEFAULT_CEILING_GAP;
}

export function maxCabinetHeight(cabinet, project, x = cabinet.x, w = cabinet.width) {
  const { space } = project;
  const slanted = cabinet.slopeTop?.enabled !== false;
  let top = space.height - ceilingGapFor(cabinet, project);
  // pod wypustem od sufitu (okapem) — jak pod sufitem: do jego dołu, z luzem
  for (const o of space.obstacles) {
    if (o.kind !== 'hood') continue;
    const overX = x < o.x + o.width - 0.5 && x + w > o.x + 0.5;
    const overZ = cabinet.z < o.z + o.depth - 0.5 && cabinet.z + cabinet.depth > o.z + 0.5;
    if (overX && overZ) top = Math.min(top, o.y - ceilingGapFor(cabinet, project));
  }
  for (const pl of slopePlanes(space)) {
    const { normal: [a, b, c], offset, side } = pl;
    const tops = [x, x + w].flatMap((px) => [cabinet.z, cabinet.z + cabinet.depth].map((pz) => (offset - a * px - c * pz) / b));
    if (slanted && (side === 'back' || side === 'front')) {
      top = Math.min(top, Math.max(...tops) - (gapFor(cabinet, pl) * Math.hypot(a, b, c)) / b);
    } else top = Math.min(top, Math.min(...tops));
  }
  return top - cabinet.y - legHeight(cabinet);
}

// Czy korpus sięga sufitu albo skosu (wtedy jego blendy mogą iść „do sufitu / skosu”).
export function cabinetReachesTop(cabinet, project) {
  return !!project?.space && cabinet.height >= maxCabinetHeight(cabinet, project) - 1;
}

// Skosy przestrzeni jako płaszczyzny docinające (z luzem korpusu): [normal jednostkowy, offset],
// część bryły z normal · p > offset jest odcinana.
export function ceilingClipPlanes(cabinet, project) {
  return slopePlanes(project.space).map((pl) => {
    const l = Math.hypot(...pl.normal);
    return [pl.normal.map((v) => v / l), pl.offset / l - gapFor(cabinet, pl)];
  });
}

// Prostopadłościan przycięty płaszczyznami (np. blenda do skosu): zwraca obrys z bryłą
// (solid, frame — układ płyty z grubością w osi thicknessAxis) albo sam prostopadłościan, gdy nic nie odcięto.
export function clipBox(box, planes, thicknessAxis) {
  let solid = boxSolid(box);
  let clipped = false;
  for (const [n, off] of planes) {
    if (!solid.length || !isClippedBy(solid, n, off)) continue;
    solid = clipSolid(solid, n, off);
    clipped = true;
  }
  if (!clipped) return box;
  if (!solid.length) return { ...box, height: 0 };
  const [a, b] = FACE_AXES_OF[thicknessAxis];
  const V = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  return { ...box, ...solidBounds(solid), solid, frame: { u: V[a], v: V[b], w: V[thicknessAxis] } };
}

// Czy blenda górna idzie do sufitu / skosu: opcja włączona i wszystkie objęte korpusy sięgają sufitu lub skosu.
export function topBlendToCeiling(trim, project) {
  const cabs = trimCabinets(trim, project);
  return trim.type === 'topBlend' && trim.toCeiling !== false && cabs.length > 0 && cabs.every((c) => cabinetReachesTop(c, project));
}

// Położenie blendy górnej: pas na szerokość objętych korpusów, w płaszczyźnie frontów, przy górnej
// krawędzi korpusów. Przy „do sufitu / skosu” blenda zachowuje wysokość, ale podnosi się tak, żeby
// górą dochodziła do sufitu albo skosu; wtedy clipPlanes — skosy, którymi trzeba ją dociąć.
export function topBlendPlacement(trim, project) {
  const cabs = trimCabinets(trim, project);
  const left = Math.min(...cabs.map((c) => c.x));
  const right = Math.max(...cabs.map((c) => c.x + c.width));
  const top = Math.max(...cabs.map((c) => c.y + legHeight(c) + c.height));
  const thickness = trimMaterial(trim, project).thickness;
  const box = { x: left, y: top - trim.height, z: trimFront(trim, project), width: right - left, height: trim.height, depth: thickness };
  if (!topBlendToCeiling(trim, project)) return { box, clipPlanes: null };
  const planes = ceilingClipPlanes(cabs[0], project);
  const ceiling = Math.min(project.space.height - ceilingGapFor(cabs[0], project), ...planes.map(([n, off]) => planeTopOver(n, off, box)));
  return { box: { ...box, y: Math.max(box.y, ceiling - trim.height) }, clipPlanes: planes };
}

// Najwyższe miejsce pod płaszczyzną (normal · p <= off) nad paskiem blendy: skos w głąb (tył / przód)
// sięga najwyżej przy jednej z powierzchni blendy (resztę docina cięcie pod kątem), skos z boku —
// ogranicza najniższy punkt na długości blendy.
function planeTopOver([a, b, c], off, box) {
  const at = (x, z) => (off - a * x - c * z) / b;
  const xs = [box.x, box.x + box.width];
  const zs = [box.z, box.z + box.depth];
  const alongDepth = Math.abs(a) < 1e-9;
  return alongDepth ? Math.max(...zs.map((z) => at(box.x, z))) : Math.min(...xs.map((x) => Math.max(...zs.map((z) => at(x, z)))));
}

// Wycinek bryły (albo prostopadłościanu) w przedziale X [x0, x1] — np. odcinek blendy między panelami.
export function sliceX(box, x0, x1) {
  if (!box.solid) return { ...box, x: x0, width: x1 - x0 };
  const solid = clipSolid(clipSolid(box.solid, [-1, 0, 0], -x0), [1, 0, 0], x1);
  return solid.length ? { ...box, ...solidBounds(solid), solid } : { ...box, x: x0, width: 0 };
}

export function createCabinet(project, overrides = {}) {
  const { space, furniture } = project;
  const width = Math.min(800, space.width);
  const depth = Math.min(560, space.depth);

  // Stawiamy obok ostatniego mebla, jeśli się zmieści; inaczej w lewym narożniku.
  const rightmost = Math.max(0, ...furniture.map((c) => c.x + c.width));
  const x = rightmost + width <= space.width ? rightmost : 0;
  const draft = { x, y: 0, z: 0, width, depth, legs: { enabled: false }, slopeTop: defaultSlopeTop() };
  const height = Math.min(2000, Math.floor(maxCabinetHeight(draft, project)));

  return {
    id: newId(),
    name: t('Korpus {n}', { n: furniture.length + 1 }),
    x,
    y: 0,
    z: 0,
    width,
    height: Math.max(CABINET_LIMITS.sizeMin, height),
    depth,
    materialId: project.materials?.find((m) => m.type === 'chipboard')?.id ?? null,
    shelfMaterialId: null, // półki z tego samego materiału co korpus (inny — w sekcji „Półki”)
    blendMaterialId: project.materials?.find((m) => m.type === 'mdf')?.id ?? null,
    // fronty domyślnie z tego samego materiału co korpus (inny — do wybrania w sekcji „Fronty”)
    frontMaterialId: project.materials?.find((m) => m.type === 'chipboard')?.id ?? null,
    // kolory niezależne od materiału (null — jak w materiale), patrz model/materials.js
    colors: { body: null, blend: null, front: null },
    fronts: defaultFronts(),
    backType: 'hdf',
    bottomJoint: 'inset',
    topJoint: 'inset',
    topType: 'full',
    railWidth: DEFAULT_RAIL_WIDTH,
    stiffeners: [],
    shelves: [],
    backGap: 0, // odstęp pleców od tylnej ściany (np. na rury) — patrz setBackGap
    slopeTop: defaultSlopeTop(),
    wallFit: defaultWallFit(), // skośny bok przy skośnej ścianie (patrz wallFitPlanes)
    ceilingGap: null, // luz do sufitu — z przestrzeni (patrz ceilingGapFor)
    ...defaultAccessories(),
    panelOverrides: {},
    ...overrides,
  };
}

export const legHeight = (cabinet) => (cabinet.legs?.enabled && cabinet.mount !== 'wall' ? cabinet.legs.height : 0); // (wiszący — bez nóżek)

// --- blendy wspólne (blenda dolna, blenda górna) — patrz model/trims.js ---
// Tu tylko to, czego potrzebuje sam korpus, żeby się do nich dopasować.

// Blenda dolna i blat nie dotyczą szafek wiszących (nie ma pod nimi cokołu, a na nich blatu) — są pomijane,
// nawet gdy zostały zaznaczone (np. dołączone razem z rzędem).
export const trimSkipsWallCabinets = (trim) => trim.type === 'plinth' || trim.type === 'countertop';
export const trimCabinets = (trim, project) =>
  project.furniture.filter((c) => trim.cabinetIds.includes(c.id) && !(trimSkipsWallCabinets(trim) && c.mount === 'wall'));

// Linia frontu blendy: najbardziej wysunięty front objętych korpusów.
export const trimFront = (trim, project) =>
  Math.max(...trimCabinets(trim, project).map((c) => c.z + c.depth));

// Wysokość blendy dolnej: ręczna (trim.height) albo automatyczna — nóżki − szczelina,
// a gdy objęte korpusy nie mają nóżek — PLINTH_DEFAULT_HEIGHT.
export const PLINTH_DEFAULT_HEIGHT = 80;
export function plinthHeight(trim, project) {
  if (trim.height != null) return trim.height;
  const cabs = trimCabinets(trim, project);
  const L = cabs.length ? Math.min(...cabs.map(legHeight)) : 0;
  return L > 0 ? L - trim.gap : PLINTH_DEFAULT_HEIGHT;
}

// Szerokość pasów frontu przy bokach korpusu (listwy przy ścianie) — blendy i cokoły je obejmują.
export function frontSpan(cabinet, project) {
  const w = (side) => sideBlendWidth(cabinet, side, project);
  return [cabinet.x - w('left'), cabinet.x + cabinet.width + w('right')];
}

// Szerokość blendy bocznej (0, gdy po tej stronie nie ma blendy). Ręczna — albo automatyczna:
// wypełnia wolne miejsce od boku korpusu do ściany / sąsiedniego mebla / przeszkody,
// pomniejszone o panel przy ścianie. Gdy po tej stronie nie ma ściany ani sąsiada — DEFAULT_FILLER_WIDTH.
// Nowo dodana blenda boczna: przy wolnym miejscu obok — automatyczna, przy korpusie dosuniętym do ściany /
// sąsiada — DEFAULT_FILLER_WIDTH jako szerokość ręczna (patrz setSideBlendField).
export const DEFAULT_FILLER_WIDTH = 40;
export const DEFAULT_WALL_PANEL_DEPTH = 60;
export function sideBlendWidth(cabinet, side, project) {
  const sb = cabinet.sideBlends?.[side];
  if (sb?.type !== 'filler') return 0;
  if (sb.width != null) return sb.width;
  const gap = sideGap(cabinet, side, project);
  if (gap == null) return DEFAULT_FILLER_WIDTH;
  const mats = cabinetMaterials(cabinet, project);
  const key = side === 'left' ? 'wallPanelLeft' : 'wallPanelRight';
  const panel = sb.wallPanel ? (cabinet.panelOverrides?.[key]?.sx ?? mats.blend.thickness) : 0;
  return gap - panel;
}

// Wolne miejsce od boku korpusu do najbliższej przeszkody po danej stronie (w pasie frontu,
// na wysokości korpusu) albo null, gdy nic tam nie ma. Sąsiednie meble liczymy z ich panelami
// bocznymi, ale bez ich blend bocznych (żeby dwie automatyczne blendy nie zależały od siebie).
function sideGap(cabinet, side, project) {
  if (!project) return null;
  const { space } = project;
  const L = legHeight(cabinet);
  const t = cabinetMaterials(cabinet, project).blend.thickness;
  const zFront = cabinet.z + cabinet.depth + sidePanelExtension(cabinet, side, project);
  const y0 = cabinet.y + L;
  const y1 = y0 + cabinet.height;
  const inBand = (o) => o.y < y1 && o.y + o.height > y0 && o.z < zFront && o.z + o.depth > zFront - t;

  const neighbour = (c) => {
    const panel = (s) => (c.sideBlends?.[s]?.type === 'full' ? cabinetMaterials(c, project).blend.thickness : 0);
    const x = c.x - panel('left');
    const ext = Math.max(sidePanelExtension(c, 'left', project), sidePanelExtension(c, 'right', project));
    return { x, y: c.y, z: c.z, width: c.width + panel('left') + panel('right'), height: legHeight(c) + c.height, depth: c.depth + ext };
  };
  const others = [
    ...project.furniture.filter((c) => c.id !== cabinet.id).map(neighbour),
    ...space.obstacles,
  ].filter(inBand);

  if (side === 'left') {
    let limit = space.walls.left ? 0 : null;
    for (const o of others) {
      if (o.x + o.width <= cabinet.x + 0.01) limit = Math.max(limit ?? -Infinity, o.x + o.width);
    }
    return limit == null ? null : cabinet.x - limit;
  }
  let limit = space.walls.right ? space.width : null;
  for (const o of others) {
    if (o.x >= cabinet.x + cabinet.width - 0.01) limit = Math.min(limit ?? Infinity, o.x);
  }
  return limit == null ? null : limit - (cabinet.x + cabinet.width);
}

// Zmiana pola blendy bocznej, np. setSideBlendField(c, 'sideBlends.left.type', 'filler', project).
// Wybranie blendy bocznej: gdy obok korpusu jest wolne miejsce do ściany / sąsiada — szerokość
// automatyczna (blenda wypełnia całe to miejsce); gdy korpus jest do nich dosunięty (albo nie znamy
// projektu) — DEFAULT_FILLER_WIDTH jako szerokość ręczna, żeby korpusy w pełnym rzędzie mogły zrobić
// jej miejsce (patrz model/layout.js).
export function setSideBlendField(cabinet, path, value, project = null) {
  let next = setPath(cabinet, path, value);
  const [, side, field] = path.split('.');
  const wasFiller = cabinet.sideBlends?.[side]?.type === 'filler';
  // Pierwsza blenda boczna korpusu, a materiał blend jest domyślny (bez wybranego koloru blend) — blendy dostają
  // materiał i kolor frontów (gdy korpus ma fronty) albo korpusu; inaczej byłyby w kolorze domyślnego MDF.
  const anyBlend = (c) => ['left', 'right'].some((sd) => (c.sideBlends?.[sd]?.type ?? 'none') !== 'none');
  if (field === 'type' && value !== 'none' && !anyBlend(cabinet)) {
    const defaultMdf = project?.materials?.find((m) => m.type === 'mdf')?.id ?? null;
    const autoMaterial = !cabinet.blendMaterialId || cabinet.blendMaterialId === defaultMdf;
    if (autoMaterial && !cabinet.colors?.blend) {
      const fronts = hasAnyFronts(cabinet.fronts);
      next = {
        ...next,
        blendMaterialId: fronts ? cabinet.frontMaterialId ?? cabinet.materialId : cabinet.materialId,
        colors: { ...next.colors, blend: (fronts ? cabinet.colors?.front : null) ?? cabinet.colors?.body ?? null },
      };
    }
  }
  if (field === 'type' && value === 'filler' && !wasFiller) {
    const gap = project ? sideGap(cabinet, side, project) : null;
    return setPath(next, `sideBlends.${side}.width`, gap != null && gap > 0.5 ? null : DEFAULT_FILLER_WIDTH);
  }
  return next;
}

// Zapas na docięcie listwy przy ścianie po danej stronie korpusu (0, gdy nie ma listwy).
export function fillerAllowance(cabinet, side) {
  const sb = cabinet.sideBlends?.[side];
  return sb?.type === 'filler' ? (sb.allowance ?? 0) : 0;
}

// Jak blendy wspólne wpływają na korpus:
//  plinthBack   — tylna krawędź blendy dolnej (względem korpusu): do niej sięgają cokoły boczne,
//                 a przednie nóżki stoją za nią,
//  plinthHeight — wysokość blendy dolnej (cokół boczny ma taką samą).
export function cabinetContext(cabinet, project) {
  const trims = project?.trims ?? [];
  const plinth = cabinet.mount === 'wall' ? null : trims.find((t) => t.type === 'plinth' && t.cabinetIds.includes(cabinet.id)); // (szafka wisząca — bez cokołu)
  const L = legHeight(cabinet);
  // Grubość warstwy frontu: fronty korpusu, jeśli są; inaczej blenda górna, jeśli obejmuje korpus;
  // inaczej zakładamy front z materiału blend korpusu.
  const topBlend = trims.find((t) => t.type === 'topBlend' && t.cabinetIds.includes(cabinet.id));
  const mats = cabinetMaterials(cabinet, project);
  const hasFronts = hasAnyFronts(cabinet.fronts);
  const frontThickness = hasFronts
    ? mats.front.thickness
    : topBlend
      ? trimMaterial(topBlend, project).thickness
      : mats.blend.thickness;
  // Blenda górna nad frontami: front kończy się szczeliną pod nią (wysokość blendy liczona od góry korpusu).
  const ctx = {
    plinthBack: null,
    plinthHeight: null,
    frontThickness,
    // spód blendy górnej względem korpusu (bez nóżek) — fronty kończą się szczelinę niżej
    topBlendBottom: topBlend ? topBlendPlacement(topBlend, project).box.y - cabinet.y - L : null,
    topBlendGap: topBlend?.gap ?? 0,
  };
  if (plinth && L > 0) {
    ctx.plinthBack = trimFront(plinth, project) - plinth.setback - trimMaterial(plinth, project).thickness - cabinet.z;
    ctx.plinthHeight = plinthHeight(plinth, project);
  }
  return ctx;
}

// Zmiana odstępu od tylnej ściany: front zostaje na miejscu, plecy przesuwają się,
// więc korpus robi się płytszy (albo głębszy). Blat liczy się od ściany, więc się nie zmienia.
export function setBackGap(cabinet, gap) {
  const delta = gap - (cabinet.backGap ?? 0);
  const depth = cabinet.depth - delta;
  if (depth < CABINET_LIMITS.sizeMin) return null;
  return { ...cabinet, backGap: gap, z: cabinet.z + delta, depth };
}

// Największa wysokość, jaką może mieć bryła o podstawie (x, z, w, d) stojąca na wysokości y0,
// żeby nie wyjść ponad sufit ani przez skosy.
export function maxHeightAt(space, x, z, w, d, y0 = 0) {
  let top = space.height;
  for (const { normal: [a, b, c], offset } of slopePlanes(space)) {
    for (const px of [x, x + w])
      for (const pz of [z, z + d]) top = Math.min(top, (offset - a * px - c * pz) / b);
  }
  return top - y0;
}

// Wypełnia całą wnękę (przy występie ściany, np. kominku — tę, w której stoi korpus) razem z blendami bocznymi; wysokość korpusu obniżona o nóżki
// i tak, żeby mebel zmieścił się pod skosami.
export function fitCabinetToSpace(cabinet, project) {
  const { space } = project;
  // Ile elementy (np. panele boczne, listwy) wystają poza korpus z każdej strony.
  const b = cabinetBounds(cabinet, project);
  // (nie mniej niż 0 — skośny bok przy skośnej ścianie bywa węższy niż sam korpus)
  const extraL = Math.max(0, cabinet.x - b.x);
  const extraR = Math.max(0, b.x + b.width - (cabinet.x + cabinet.width));
  const extraBack = Math.max(0, cabinet.z - b.z);
  const extraFront = Math.max(0, b.z + b.depth - (cabinet.z + cabinet.depth));
  const { sizeMin } = CABINET_LIMITS;
  // Wnęka, w której stoi korpus — przy występie ściany (np. kominku) tylko ta po jego stronie.
  // (szafka na wysokości okapu — wnęka obok niego; pod okapem — cała szerokość, wysokość do dołu okapu)
  let [segLeft, segRight] = segmentAt(space, b.x + b.width / 2, [cabinet.y + legHeight(cabinet), cabinet.y + legHeight(cabinet) + cabinet.height]);
  // Kształt podłogi (skośne / wklęsłe ściany): dwie możliwości — mebel od tylnej ściany (węższy, mieści się
  // na całej głębokości) albo odsunięty do przodu (szerszy, płytszy); wybieramy tę o większej podstawie.
  let backZ = 0;
  let frontZ = space.depth; // z przodu: przód przestrzeni albo ściana prawie równoległa do przodu
  if (space.outline) {
    // korpus z bokiem pod skośną ścianę może sięgać do ściany — skośne ściany boczne liczymy jak proste
    const shape = cabinet.wallFit?.enabled === false ? space : { ...space, outline: straightenSlantedSides(space) };
    const f1 = frontLimit(shape, segLeft, segRight, 0);
    const [l1, r1] = freeWidth(shape, 0, f1, segLeft, segRight);
    const zb = backLimit(shape, segLeft, segRight);
    const f2 = frontLimit(shape, segLeft, segRight, zb);
    const [l2, r2] = freeWidth(shape, zb, f2, segLeft, segRight);
    const useBack = (r2 - l2) * (f2 - zb) > (r1 - l1) * f1 + 1;
    [segLeft, segRight] = useBack ? [l2, r2] : [l1, r1];
    backZ = useBack ? zb : 0;
    frontZ = Math.floor(useBack ? f2 : f1);
    segLeft = Math.ceil(segLeft);
    segRight = Math.floor(segRight);
    backZ = Math.ceil(backZ);
  }
  const fitted = {
    ...cabinet,
    x: segLeft + extraL,
    y: 0,
    z: backZ + extraBack + (cabinet.backGap ?? 0),
    width: Math.max(sizeMin, segRight - segLeft - extraL - extraR),
    depth: Math.max(sizeMin, frontZ - backZ - extraBack - extraFront - (cabinet.backGap ?? 0)),
  };
  // Wysokość pod sufitem i skosami (z nóżkami; przy skośnej górze — w najwyższym miejscu).
  const height = Math.floor(maxCabinetHeight(fitted, project, segLeft, segRight - segLeft));
  return { ...fitted, height: Math.max(sizeMin, height) };
}

// Cięcie płyty przy skośnej ścianie (płaszczyzna pionowa normal · p <= off). Płyty leżące (wieńce, półki) tniemy
// pod kątem — to zwykłe skośne cięcie formatki. Płyty stojące (boki, fronty, plecy, poprzeczki) tniemy prostopadle,
// tak żeby w całości zmieściły się po wewnętrznej stronie płaszczyzny: bok — krótszy (cięcie w poprzek głębokości),
// front / plecy — węższe. Inaczej z płyty grubości 18 mm zostawałby ukośny klin (cienka „drzazga” na styku).
function wallCutFor(panel, axis, normal, off) {
  const [nx, , nz] = normal;
  if (axis === 'x' && Math.abs(nz) > 1e-6) {
    const zs = [panel.x, panel.x + panel.width].map((x) => (off - nx * x) / nz);
    return nz > 0 ? [[0, 0, 1], Math.min(...zs)] : [[0, 0, -1], -Math.max(...zs)];
  }
  if (axis === 'z' && Math.abs(nx) > 1e-6) {
    const xs = [panel.z, panel.z + panel.depth].map((z) => (off - nz * z) / nx);
    return nx > 0 ? [[1, 0, 0], Math.min(...xs)] : [[-1, 0, 0], -Math.max(...xs)];
  }
  return [normal, off];
}

// Rozkład mebla na płyty. Każda płyta: prostopadłościan w układzie przestrzeni.
//  - boki i wieńce łączone zgodnie z bottomJoint / topJoint (patrz JOINT_TYPES),
//  - plecy: HDF nakładany z tyłu na cały korpus albo płyta wpuszczona między boki i wieńce,
//  - blendy boczne (patrz SIDE_BLEND_TYPES), dopasowane do blendy dolnej
//    obejmujących korpus (te są osobnymi elementami projektu — model/trims.js).
// Grubość każdego elementu może być zmieniona ręcznie — sąsiednie elementy się do niej dopasowują.
// Pozostałe ręczne zmiany (wymiary, przesunięcia) nakładane są na końcu.
// `project` jest potrzebny tylko do dopasowania do blend wspólnych (może go nie być).
export function cabinetPanels(cabinet, project) {
  const { width: W, height: H, depth: D, backType } = cabinet;
  const ctx = cabinetContext(cabinet, project);
  const ov = cabinet.panelOverrides ?? {};
  const mats = cabinetMaterials(cabinet, project);
  const thickAt = (key, axis, fallback = mats.body.thickness) => ov[key]?.[`s${axis}`] ?? fallback;
  const thick = (key, fallback) => thickAt(key, PANEL_DEFS.find((p) => p.key === key).thicknessAxis, fallback);

  const L = legHeight(cabinet);
  const tL = thick('left');
  const tR = thick('right');
  const tB = thick('bottom');
  // Skośna góra pod skos (patrz slopeTopPlane) — wtedy zawsze pełny wieniec (bez trawersów).
  const slant = slopeTopPlane(cabinet, project);
  const rails = cabinet.topType === 'rails' && !slant;
  const tT = thick(rails ? 'railFront' : 'top');

  // Połączenia wieńców z bokami: zakres boków w pionie i wieńców w poziomie.
  const bottomOverlay = cabinet.bottomJoint === 'overlay';
  const topOverlay = cabinet.topJoint === 'overlay';
  const sideY0 = bottomOverlay ? tB : 0;
  const sideH = (topOverlay ? H - tT : H) - sideY0;
  const span = (overlay) => (overlay ? [0, W] : [tL, W - tL - tR]); // [x, szerokość] wieńca

  // Domyślne bryły: [x, y, z, sx, sy, sz] względem narożnika korpusu (y = 0 na spodzie korpusu).
  const base = {};
  let zTop; // zakres głębokości wieńca górnego (do rozmieszczenia trawersów)
  let zInner; // przednia powierzchnia pleców — tu stoją poprzeczki usztywniające
  const [bx, bw] = span(bottomOverlay);
  const [tx, tw] = span(topOverlay);
  if (isWallMounted(cabinet) && backType !== 'none') {
    // korpus wiszący: plecy (HDF albo płyta) cofnięte o backSetback, między bokami i wieńcami;
    // boki i wieńce na pełną głębokość — za plecami zostaje miejsce na szynę montażową i zawieszki
    const sb = cabinet.backSetback ?? DEFAULT_BACK_SETBACK;
    const tK = backType === 'board' ? thick('back') : thick('back', mats.hdf.thickness);
    zInner = sb + tK;
    base.left = [0, sideY0, 0, tL, sideH, D];
    base.right = [W - tR, sideY0, 0, tR, sideH, D];
    base.bottom = [bx, 0, 0, bw, tB, D];
    base.top = [tx, H - tT, 0, tw, tT, D];
    zTop = [0, D];
    base.back = [tL, tB, sb, W - tL - tR, H - tB - tT, tK];
  } else if (backType === 'board') {
    const tK = thick('back');
    zInner = tK;
    base.left = [0, sideY0, 0, tL, sideH, D];
    base.right = [W - tR, sideY0, 0, tR, sideH, D];
    // Plecy siedzą między wieńcami (w pionie), więc wieńce mają pełną głębokość.
    base.bottom = [bx, 0, 0, bw, tB, D];
    base.top = [tx, H - tT, 0, tw, tT, D];
    zTop = [0, D];
    base.back = [tL, tB, 0, W - tL - tR, H - tB - tT, tK];
  } else {
    const b = backType === 'hdf' ? thick('back', mats.hdf.thickness) : 0;
    zInner = b;
    base.left = [0, sideY0, b, tL, sideH, D - b];
    base.right = [W - tR, sideY0, b, tR, sideH, D - b];
    base.bottom = [bx, 0, b, bw, tB, D - b];
    base.top = [tx, H - tT, b, tw, tT, D - b];
    zTop = [b, D];
    // Plecy HDF nakładane od zewnątrz: mniejsze od korpusu o HDF_BACK_INSET z każdej strony
    // (np. korpus 600 × 720 → plecy 590 × 710), żeby nie wystawały poza obrys korpusu.
    if (b) base.back = [HDF_BACK_INSET, HDF_BACK_INSET, 0, W - 2 * HDF_BACK_INSET, H - 2 * HDF_BACK_INSET, b];
  }
  // Płaszczyzny skosu w układzie przestrzeni: zewnętrzna (góra korpusu) i wewnętrzna
  // (spód skośnego wieńca). Wysokość płaszczyzny (bez nóżek, względem korpusu) w danym z korpusu.
  const inner = slant ? slant.outer - tT : null;
  const planeTopAt = (offset, zLocal) =>
    (offset - slant.normal[2] * (cabinet.z + zLocal)) / slant.normal[1] - cabinet.y - L;

  // Półki — między bokami, od pleców do przodu (głębokość skraca półkę od przodu).
  // „Równo rozłożone” dzielą wnętrze (od wieńca dolnego do górnego) na równe prześwity:
  // jedna — dwa równe prześwity, dwie — trzy itd. Pod skośną górą liczymy wnętrze z przodu,
  // a półki sięgające skosu są docinane pod jego kąt.
  const shelves = cabinet.shelves ?? [];
  const shelfT = (s) => thickAt(shelfKey(s), 'y', mats.shelf.thickness); // grubość z materiału półek
  const evenShelves = shelves.filter((s) => s.position === 'even');
  const innerTop = slant ? Math.min(H - tT, planeTopAt(inner, D)) : H - tT;
  const clear = (innerTop - tB - evenShelves.reduce((sum, s) => sum + shelfT(s), 0)) / (evenShelves.length + 1);
  let evenY = tB;
  const evenPos = new Map();
  for (const s of evenShelves) {
    evenY += clear;
    evenPos.set(s.id, Math.round(evenY)); // pełne milimetry
    evenY += shelfT(s);
  }
  const shelfDefs = [];
  const occupied = []; // zajęte pasy wysokości przy plecach: [od, do] — półki, potem poprzeczki
  for (const s of shelves) {
    const key = shelfKey(s);
    const depth = Math.min(s.depth ?? D - zInner, D - zInner);
    const y = s.position === 'even' ? evenPos.get(s.id) : s.y;
    base[key] = [tL, y, zInner, W - tL - tR, shelfT(s), depth];
    shelfDefs.push({ key, name: SHELF_NAME(), thicknessAxis: 'y', shelf: s });
    occupied.push([y, y + shelfT(s)]);
  }

  // Poprzeczki usztywniające — między bokami, tuż przed plecami (grubość w osi Z).
  // „Równo rozłożone” dzielą wnętrze korpusu (od wieńca dolnego do górnego) na równe części:
  // jedna — na środku, dwie — na 1/3 i 2/3 wysokości itd. (środek poprzeczki na linii podziału).
  // Poprzeczka nie może nachodzić na półkę (półki sięgają pleców) ani na inną poprzeczkę —
  // wtedy przesuwa się najbliżej, jak się da: tuż nad albo tuż pod przeszkodę.
  const stiffDefs = [];
  const evenIds = (cabinet.stiffeners ?? []).filter((s) => s.position === 'even').map((s) => s.id);
  for (const st of cabinet.stiffeners ?? []) {
    const key = stiffenerKey(st);
    const t = thickAt(key, 'z');
    const h = st.height;
    // Pod skośną górą „tylna górna” siedzi tuż pod skośnym wieńcem.
    const topLimit = slant ? Math.min(H - tT, planeTopAt(inner, zInner), planeTopAt(inner, zInner + t)) : H - tT;
    const k = evenIds.indexOf(st.id);
    // (zaokrąglone do pełnego milimetra)
    const even = k >= 0 ? Math.round(tB + ((topLimit - tB) * (k + 1)) / (evenIds.length + 1) - h / 2) : null;
    const wanted = { backTop: topLimit - h, backBottom: tB, backAt: st.y, even }[st.position];
    const y = freeSpot(wanted, h, tB, topLimit, occupied);
    occupied.push([y, y + h]);
    base[key] = [tL, y, zInner, W - tL - tR, h, t];
    stiffDefs.push({ key, name: stiffenerName(st), thicknessAxis: 'z', stiffener: st });
  }

  // Trawersy zamiast pełnego wieńca: przedni przy froncie, tylny przy plecach.
  if (rails) {
    const [z0, z1] = zTop;
    const w = cabinet.railWidth;
    const tBack = thickAt('railBack', 'y', tT);
    base.railFront = [tx, H - tT, z1 - w, tw, tT, w];
    base.railBack = [tx, H - tBack, z0, tw, tBack, w];
    delete base.top;
  }
  // Skośny wieniec: między bokami, na całej głębokości wieńca — bryła przycinana niżej
  // do pasa między płaszczyzną zewnętrzną i wewnętrzną.
  if (slant) base.topSlope = [tx, 0, zTop[0], tw, H, zTop[1] - zTop[0]];
  // Skośny bok przy skośnej ścianie: na całej szerokości i głębokości korpusu, w pionie jak prosty bok —
  // bryła przycinana niżej do pasa między płaszczyzną zewnętrzną i wewnętrzną (grubość boku).
  // zJ — styk prostego boku ze skośnym: tam, gdzie wewnętrzna powierzchnia skośnego boku spotyka wewnętrzną
  // powierzchnię prostego boku. Prosty bok kończy się tam prostopadłym cięciem, a skośny dokładnie tam zaczyna
  // (bez szpary i bez nachodzenia). front — skośna ściana ścina przedni narożnik (nz > 0), inaczej tylny.
  const wallCuts = wallFitPlanes(cabinet, project).map((wc) => {
    const t = wc.side === 'left' ? tL : tR;
    const inner = wc.outer - t;
    const [nx, , nz] = wc.normal;
    const faceX = cabinet.x + (wc.side === 'left' ? t : W - t);
    const zJ = Math.abs(nz) > 1e-6 ? (inner - nx * faceX) / nz : null;
    return { ...wc, inner, zJ, front: nz > 0 };
  });
  for (const wc of wallCuts) {
    const b = base[wc.side];
    if (b) base[SIDE_SLOPE_KEY[wc.side]] = [0, b[1], b[2], W, b[4], b[5]];
  }

  // Korpus stoi na nóżkach.
  for (const k of Object.keys(base)) base[k][1] += L;

  // --- blendy ---
  const blends = cabinet.sideBlends ?? {};
  const blendKey = { left: 'blendLeft', right: 'blendRight' };
  const wallPanelKey = { left: 'wallPanelLeft', right: 'wallPanelRight' };
  const thicknessAxis = {}; // dla elementów, w których oś grubości zależy od wariantu
  const allowance = {}; // zapas na docięcie wzdłuż osi X: { min, max } (tylko do formatki i podglądu)
  const fillerWidth = (side) => sideBlendWidth(cabinet, side, project);
  // Panele boczne sięgają od podłogi do góry korpusu.
  const fullHeight = L + H;
  // Blendy „do sufitu / skosu”: gdy korpus sam sięga sufitu lub skosu, blenda i panele boczne
  // idą w górę do sufitu, a potem są docinane skosami (z luzem) — patrz ceilingClips niżej.
  const reaches = cabinetReachesTop(cabinet, project);
  const toCeiling = (side) => reaches && blends[side]?.toCeiling !== false;
  // sufit (z luzem) względem korpusu
  const ceilingTop = project?.space ? project.space.height - ceilingGapFor(cabinet, project) - cabinet.y : null;
  const ceilingKeys = new Set();

  for (const side of ['left', 'right']) {
    const key = blendKey[side];
    const type = blends[side]?.type;
    if (type === 'plinth' && L > 0) {
      // Cokół boczny: tej samej wysokości co blenda dolna, sięga do jej tylnej krawędzi.
      const t = thickAt(key, 'x', mats.blend.thickness);
      base[key] = [side === 'left' ? 0 : W - t, 0, 0, t, ctx.plinthHeight ?? L, ctx.plinthBack ?? D];
    } else if (type === 'full') {
      const t = thickAt(key, 'x', mats.blend.thickness);
      // Może być skrócony od tyłu — przednia krawędź zostaje na linii frontu.
      const fullDepth = D + sidePanelExtension(cabinet, side, project);
      const pd = Math.min(blends[side].fullPanelDepth ?? fullDepth, fullDepth);
      base[key] = [side === 'left' ? -t : W, 0, fullDepth - pd, t, toCeiling(side) ? ceilingTop : fullHeight, pd];
      if (toCeiling(side)) ceilingKeys.add(key);
    } else if (type === 'filler') {
      // Listwa: przednia krawędź na linii frontu korpusu, albo wysunięta (do linii frontu / ręcznie).
      const t = thickAt(key, 'z', mats.blend.thickness);
      const w = fillerWidth(side);
      const ext = sidePanelExtension(cabinet, side, project);
      thicknessAxis[key] = 'z';
      base[key] = [side === 'left' ? -w : W, L, D + ext - t, w, toCeiling(side) ? ceilingTop - L : H, t];
      if (toCeiling(side)) ceilingKeys.add(key);
      const a = fillerAllowance(cabinet, side);
      if (a) allowance[key] = side === 'left' ? { min: a, max: 0 } : { min: 0, max: a };

      // Panel przy ścianie — za listwą, od podłogi do góry, na całą głębokość (wysunięty razem z listwą).
      if (blends[side].wallPanel) {
        const pk = wallPanelKey[side];
        const tp = thickAt(pk, 'x', mats.blend.thickness);
        // Skrócony od tyłu — przednia krawędź zostaje na linii frontu (D + ext).
        const fullDepth = D + ext;
        const pd = Math.min(blends[side].wallPanelDepth ?? fullDepth, fullDepth);
        base[pk] = [side === 'left' ? -w - tp : W + w, 0, fullDepth - pd, tp, toCeiling(side) ? ceilingTop : fullHeight, pd];
        if (toCeiling(side)) ceilingKeys.add(pk);
      }
    }
  }

  // --- fronty (nakładane, przed korpusem) ---
  const frontDefs = [];
  const hingeBands = []; // wysokości szuflad wewnętrznych (z zapasem) — zawiasy drzwi je omijają
  const internalDefs = []; // czoła szuflad wewnętrznych (za drzwiami)
  const fr = cabinet.fronts ?? defaultFronts();
  const fp = frontParts(fr);
  let partRangesOut = [];
  let frontOverflowOut = 0; // o ile wpisane wysokości części wnętrza przekraczają wysokość frontów (mm)
  let frontAreaOut = null; // [od, do] — obszar frontów (od dołu korpusu)
  let doorRangesOut = []; // [od, do] drzwi (indeks jak fp.doors; od dołu korpusu)
  if (hasAnyFronts(fr)) {
    const g = fr.gap ?? DEFAULT_FRONT_GAP; // boczna (lewa + prawa)
    const gv = fr.gapV ?? DEFAULT_FRONT_GAP_V; // pionowa (góra + dół)
    const t = mats.front.thickness;
    const x0 = g / 2;
    const x1 = W - g / 2;
    // Od dołu szczelina tylko wtedy, gdy pod korpusem stoi inny korpus (połowa — druga połowa jest
    // przy froncie korpusu niżej). Inaczej (na podłodze, na nóżkach) dolny front schodzi do dołu korpusu.
    const y0 = L + (hasCabinetBelow(cabinet, project) ? gv / 2 : 0);
    // Od góry — cała szczelina pionowa (połowa, gdy na korpusie stoi inny korpus); pod blendą górną — jej szczelina.
    const yTopGap = hasCabinetAbove(cabinet, project) ? gv / 2 : gv;
    const y1 = ctx.topBlendBottom != null ? L + ctx.topBlendBottom - ctx.topBlendGap : L + H - yTopGap;
    // kind — do frezu uchwytowego na krawędzi otwierania: drzwi z zawiasami po lewej / prawej, szuflada;
    // meta — { door (indeks drzwi), part (indeks części wnętrza) } — do panelu i zawiasów
    const add = (name, x, y, w, h, kind, meta) => {
      const key = frontKey(frontDefs.length);
      base[key] = [x, y, D, w, h, t];
      const milling = {
        groove: grooveEdge(fr.groove ?? 'none', kind),
        // frez wybrany dla tego frontu (menu prawego przycisku) albo wspólny dla frontów korpusu
        decor: ov[key]?.decor ?? fr.decor ?? 'none',
        decorMargin: fr.decorMargin ?? 60,
        decorSpacing: fr.decorSpacing ?? 100,
        decorGap: fr.decorGap ?? 20,
      };
      const hasMilling = milling.groove || milling.decor !== 'none';
      // jak się otwiera (do widoku „otwarte”): drzwi — obrót na zawiasach po lewej / prawej, szuflada — wysunięcie
      const opening = kind === 'drawer' ? { drawer: true } : { hinge: kind === 'doorRightHinge' ? 'right' : 'left' };
      // uchwyt — tylko gdy front nie ma frezu uchwytowego
      const hs = fr.handle ?? defaultHandle();
      const handleSpec = hs.type !== 'none' && !milling.groove ? hs : null;
      frontDefs.push({ key, name, thicknessAxis: 'z', milling: hasMilling ? milling : null, opening, handleSpec, ...meta });
    };
    // Części wnętrza od dołu — zakresy wysokości; drzwi od dolnej krawędzi najniższej do górnej najwyższej przykrytej.
    // odstęp na palce nad szufladą wewnętrzną (czoło bez uchwytu), gdy bezpośrednio nad nią jest inna szuflada —
    // dodatkowe miejsce nad czołem (wysokość szuflady = pełna wysokość czoła)
    const gripGapMm = fr.innerGrip === 'groove' ? 0 : Number.isFinite(fr.innerGripGap) ? fr.innerGripGap : 30;
    const coveredIds = new Set(fp.doors.flatMap((d) => d.covers));
    const isInnerPart = (p) => p && (p.type === 'innerDrawer' || (p.type === 'drawer' && coveredIds.has(p.id)));
    const isDrawerPart = (p) => p && (p.type === 'drawer' || p.type === 'innerDrawer');
    const gripExtra = fp.parts.map((p, i) => (gripGapMm && isInnerPart(p) && isDrawerPart(fp.parts[i + 1]) ? gripGapMm : 0));
    // najniższa część to szuflada wewnętrzna — liczona od wieńca dolnego (czoło stoi na nim; wysokość = pełne czoło)
    const yStart = isInnerPart(fp.parts[0]) ? Math.max(y0, L + tB + INTERNAL_DRAWER.bottomGap) : y0;
    const ranges = partRanges(fp.parts, yStart, y1, gv, gripExtra);
    partRangesOut = ranges.map(([a, b]) => [a - L, b - L]);
    frontOverflowOut = ranges.overflow;
    frontAreaOut = [y0 - L, y1 - L];
    const slots = frontSlots(fp);
    const doorOrder = [...new Set(slots.fronts.filter((s) => s.door != null).map((s) => s.door))];
    // drzwi przykrywające najniższą / najwyższą część sięgają do krawędzi obszaru frontów (gdy wpisane wysokości
    // części nie wypełniają całego korpusu — bez szpary pod / nad drzwiami)
    const doorRange = (j) => {
      const [lo, hi] = doorSpan(fp.doors[j], fp.parts);
      return [lo === 0 ? y0 : ranges[lo][0], hi === fp.parts.length - 1 ? y1 : ranges[hi][1]];
    };
    doorRangesOut = fp.doors.map((_, j) => doorRange(j).map((v) => v - L));
    const doorName = (j, part) => {
      const d = fp.doors[j];
      const m = doorOrder.length > 1 ? ` ${doorOrder.indexOf(j) + 1}` : '';
      return doorFrontName(m, d, part);
    };
    let drawerNo = 0;
    for (const slot of slots.fronts) {
      if (slot.door != null) {
        const d = fp.doors[slot.door];
        const [sy0, sy1] = doorRange(slot.door);
        if (slot.part === 'door') add(doorName(slot.door), x0, sy0, x1 - x0, sy1 - sy0, d.hingeSide === 'right' ? 'doorRightHinge' : 'doorLeftHinge', { door: slot.door, wing: 'door' });
        else {
          const w = (x1 - x0 - g) / 2;
          // drzwi podwójne otwierają się na środku: lewe mają zawiasy po lewej, prawe — po prawej
          add(doorName(slot.door, slot.part), slot.part === 'left' ? x0 : x0 + w + g, sy0, w, sy1 - sy0, slot.part === 'left' ? 'doorLeftHinge' : 'doorRightHinge', { door: slot.door, wing: slot.part });
        }
      } else {
        const [py0, py1] = ranges[slot.index];
        drawerNo += 1; // numeracja od góry: szuflada 1 — najwyżej
        add(drawerFrontName(drawerNo), x0, py0, x1 - x0, py1 - py0, 'drawer', { part: slot.index });
      }
    }
    // czoła szuflad przykrytych drzwiami (między bokami, za drzwiami); najniższe stoją na wieńcu dolnym
    const tb = mats.body.thickness;
    const floor = L + tB + INTERNAL_DRAWER.bottomGap;
    const grip = fr.innerGrip === 'groove' ? 'groove' : 'gap';
    const gripGap = Number.isFinite(fr.innerGripGap) ? fr.innerGripGap : 30;
    slots.inner.forEach((slot, n) => {
      const [py0, py1] = ranges[slot.index];
      const yy = Math.max(py0, floor);
      // nad szufladą jest inna szuflada — bez frezu uchwytowego czoło niższe o odstęp na palce (żeby ją chwycić od góry)
      const above = fp.parts[slot.index + 1];
      const drawerAbove = above && (above.type === 'drawer' || above.type === 'innerDrawer');
      const lower = grip === 'gap' && drawerAbove ? gripGap : 0; // (odstęp nad czołem — w zakresach części)
      const h = py1 - yy;
      if (h <= 0) return;
      const key = `idrawer-${n}`;
      const sp = fr.innerSpacers ? INNER_SPACER : 0; // dystanse pod prowadnice — czoło węższe
      base[key] = [tL + INTERNAL_DRAWER.sideGap + sp, yy, D - INTERNAL_DRAWER.setback - tb, W - tL - tR - 2 * (INTERNAL_DRAWER.sideGap + sp), h, tb];
      const gripMilling = grip === 'groove' ? { groove: 'yMax', decor: 'none' } : null; // frez uchwytowy w górnej krawędzi
      internalDefs.push({ key, name: innerDrawerFrontName(n + 1), thicknessAxis: 'z', milling: gripMilling, opening: { drawer: true }, handleSpec: null, part: slot.index, door: slot.door, gripGap: lower });
      if (slot.door != null) hingeBands.push({ door: slot.door, range: [cabinet.y + yy - HINGE_DRAWER_CLEAR, cabinet.y + yy + h + HINGE_DRAWER_CLEAR] });
    });
    frontDefs.push(...internalDefs);
    // Półka nad najwyższą szufladą (fronts.drawerShelf) — część szuflad: liczona z położenia najwyższej szuflady, więc
    // idzie razem z nią. Szuflada z frontem — półka schowana za frontem (górna krawędź = górna krawędź frontu, nie wyżej
    // niż spód wieńca górnego); szuflada wewnętrzna — nad czołem z odstępem na palce (przy frezie uchwytowym 5 mm).
    if (fr.drawerShelf) {
      const top = fp.parts.findLastIndex(isDrawerPart);
      if (top >= 0 && ranges[top]) {
        const sT = thickAt(DRAWER_SHELF_KEY, 'y', mats.shelf.thickness);
        const caps = ['top', 'topSlope', 'railFront', 'railBack'].filter((k) => base[k]).map((k) => base[k][1]);
        const capY = caps.length ? Math.min(...caps) : L + H;
        const yy = isInnerPart(fp.parts[top]) ? ranges[top][1] + (grip === 'groove' ? 5 : gripGap) : Math.min(ranges[top][1], capY) - sT;
        if (yy >= L + tB && yy + sT <= capY + 0.5) {
          base[DRAWER_SHELF_KEY] = [tL, yy, zInner, W - tL - tR, sT, D - zInner];
          shelfDefs.push({ key: DRAWER_SHELF_KEY, name: DRAWER_SHELF_NAME(), thicknessAxis: 'y' });
        }
      }
    }
  }

  // Którą płaszczyzną skosu przycinamy płytę: wieniec płaski, plecy wpuszczane, poprzeczki
  // i boki pod wieńcem nakładanym — wewnętrzną (są pod skośnym wieńcem); reszta — zewnętrzną.
  const clipOffset = (key) => {
    if (key === 'top' || key === 'bottom' || key.startsWith('stiff-') || key.startsWith('shelf-') || key === DRAWER_SHELF_KEY) return inner;
    if (key === 'left' || key === 'right') return topOverlay ? inner : slant.outer;
    if (key === 'back') return backType === 'board' || isWallMounted(cabinet) ? inner : slant.outer;
    return slant.outer;
  };
  const AXIS_VEC = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  // Którą płaszczyzną skośnej ściany przycinamy płytę: prosty bok po tej stronie, wieńce i trawersy wpuszczane
  // między boki, półki, poprzeczki i plecy z płyty — wewnętrzną (są za skośnym bokiem); reszta — zewnętrzną.
  const wallClipOffset = (key, wc) => {
    if (key === wc.side || key.startsWith('shelf-') || key === DRAWER_SHELF_KEY || key.startsWith('stiff-')) return wc.inner;
    if (key === 'bottom') return bottomOverlay ? wc.outer : wc.inner;
    if (key === 'top' || key === 'topSlope' || key === 'railFront' || key === 'railBack') return topOverlay ? wc.outer : wc.inner;
    if (key === 'back') return backType === 'board' || isWallMounted(cabinet) ? wc.inner : wc.outer;
    return wc.outer;
  };
  // Skosy przestrzeni (z luzem) — docinają blendy idące do sufitu: [normal, offset].
  const ceilingClips = ceilingKeys.size ? ceilingClipPlanes(cabinet, project) : [];

  const panels = [];
  for (const def of [...PANEL_DEFS, ...stiffDefs, ...shelfDefs, ...frontDefs]) {
    if (!base[def.key]) continue;
    const axis = thicknessAxis[def.key] ?? def.thicknessAxis;
    const [x, y, z, sx, sy, sz] = base[def.key];
    // Skośny wieniec ma kształt wyliczany ze skosu — ręczne wymiary go nie dotyczą.
    const o = def.key === 'topSlope' ? { hidden: ov.topSlope?.hidden } : (ov[def.key] ?? {});
    // Ręczny wymiar obowiązuje zawsze dla grubości; dla pozostałych osi — tylko w elemencie niezależnym.
    const size = (a, auto) => (a === axis || o.free ? (o[`s${a}`] ?? auto) : auto);
    const overridden = OVERRIDE_KEYS.filter((k) => o[k] != null && (k[0] === 'd' || k[1] === axis || o.free));
    const side = { blendLeft: 'left', blendRight: 'right' }[def.key] ?? null;
    const group = def.key.startsWith('front-')
      ? 'front'
      : BLEND_KEYS.includes(def.key)
        ? 'blend'
        : def.key === 'back' && backType === 'hdf'
          ? 'hdf'
          : 'body';
    // front / blenda boczna z własnym kolorem (panelOverrides[klucz].color) — materiał w tym kolorze
    const material =
      o.color && group === 'front'
        ? withColor(mats.frontBase, o.color)
        : o.color && group === 'blend'
          ? withColor(mats.blendBase, o.color)
          : def.key.startsWith('shelf-') || def.key === DRAWER_SHELF_KEY
            ? mats.shelf // półki mogą być z innej płyty niż korpus (cabinet.shelfMaterialId)
            : mats[group];
    const panel = {
      key: def.key,
      name: def.name,
      kind: group === 'hdf' ? 'hdf' : 'board',
      group,
      material,
      color: material.color,
      thicknessAxis: axis,
      side,
      blendType: side ? blends[side].type : null,
      x: cabinet.x + x + (o.dx ?? 0),
      y: cabinet.y + y + (o.dy ?? 0),
      z: cabinet.z + z + (o.dz ?? 0),
      width: size('x', sx),
      height: size('y', sy),
      depth: size('z', sz),
      free: !!o.free,
      // zapas na docięcie (mm) po stronie mniejszego / większego X — poza wymiarem nominalnym
      allowanceMin: allowance[def.key]?.min ?? 0,
      allowanceMax: allowance[def.key]?.max ?? 0,
      // ukryta tylko w widoku 3D: sama płyta, cała strona blend bocznych albo wszystkie fronty korpusu
      hidden: !!o.hidden || !!blends[BLEND_SIDE[def.key]]?.hidden || (def.key.startsWith('front-') && fr.hidden === true),
      overridden,
      // frezy frontu (uchwytowy, dekoracyjny) — patrz describeMilling
      milling: def.milling ?? null,
      // otwieranie frontu w widoku: { hinge: 'left' | 'right' } albo { drawer: true }
      opening: def.opening ?? null,
      door: def.door ?? null, // drzwi (indeks) — fronty drzwi i czoła szuflad za nimi
      wing: def.wing ?? null, // skrzydło drzwi: 'door' (pojedyncze), 'left' / 'right' (podwójne)
      part: def.part ?? null, // część wnętrza (indeks) — szuflady
    };
    panel.valid = panel.width > 0 && panel.height > 0 && panel.depth > 0;

    // Płaszczyzny, które docinają płytę: skośna góra korpusu, skośne ściany i (dla blend do sufitu) skosy przestrzeni.
    const clips = [];
    if (slant && def.key !== 'topSlope') clips.push([slant.normal, clipOffset(def.key)]);
    const band = wallCuts.find((wc) => SIDE_SLOPE_KEY[wc.side] === def.key); // ten skośny bok
    for (const wc of wallCuts) {
      if (wc === band) continue;
      // prosty bok po stronie skośnej ściany — do styku ze skośnym
      if (def.key === wc.side && wc.zJ != null) clips.push(wc.front ? [[0, 0, 1], wc.zJ] : [[0, 0, -1], -wc.zJ]);
      else clips.push(wallCutFor(panel, axis, wc.normal, wallClipOffset(def.key, wc)));
    }
    if (ceilingKeys.has(def.key)) clips.push(...ceilingClips);

    if (panel.valid && (clips.length || band || (slant && def.key === 'topSlope'))) {
      let solid = boxSolid(panel);
      let frame = null;
      let clipped = false;
      if (def.key === 'topSlope') {
        // Pas między płaszczyznami: góra na skosie, spód o grubość wieńca niżej.
        const n = slant.normal;
        solid = clipSolid(clipSolid(solid, n, slant.outer), n.map((v) => -v), -inner);
        frame = { u: [1, 0, 0], v: [0, n[2], -n[1]], w: n };
        clipped = true;
      }
      if (band) {
        // Pas wzdłuż skośnej ściany: zewnętrzna powierzchnia z luzem do ściany, wewnętrzna o grubość boku dalej.
        const n = band.normal;
        solid = clipSolid(clipSolid(solid, n, band.outer), n.map((v) => -v), -band.inner);
        // tylko na długości skośnej ściany (dalej ściana jest prosta — tam stoi zwykły bok), z zapasem na grubość
        const t = band.outer - band.inner;
        // od styku z prostym bokiem (zJ) do końca skośnej ściany (z zapasem na grubość po drugiej stronie)
        const [zFrom, zTo] = band.front
          ? [band.zJ ?? band.zRange[0] - t, band.zRange[1] + t]
          : [band.zRange[0] - t, band.zJ ?? band.zRange[1] + t];
        solid = clipSolid(clipSolid(solid, [0, 0, -1], -zFrom), [0, 0, 1], zTo);
        frame = { u: [0, 1, 0], v: [n[2], 0, -n[0]], w: n };
        clipped = true;
      }
      for (const [n, off] of clips) {
        if (!solid.length || !isClippedBy(solid, n, off)) continue;
        solid = clipSolid(solid, n, off);
        clipped = true;
      }
      // płyta w całości pod skosem — zostaje prostopadłościanem
      if (clipped) {
        // Wieniec płaski lub skośny może zniknąć (cały korpus pod skosem / poniżej), a prosty bok — schować się
        // w całości za skośnym (korpus przy skośnej ścianie) — wtedy je pomijamy.
        const droppable = ['top', 'topSlope', 'left', 'right', 'sideSlopeLeft', 'sideSlopeRight'];
        // (front schowany w całości za skośną ścianą — też; tej części korpusu i tak nie widać)
        if (!solid.length && (droppable.includes(def.key) || (wallCuts.length && def.key.startsWith('front-')))) continue;
        if (solid.length) {
          Object.assign(panel, solidBounds(solid));
          const [a, b] = FACE_AXES_OF[axis];
          panel.solid = solid;
          panel.frame = frame ?? { u: AXIS_VEC[a], v: AXIS_VEC[b], w: AXIS_VEC[axis] };
        } else panel.valid = false;
      }
    }
    // uchwyt i zawiasy frontu — liczone z gotowego położenia płyty (już po docięciu, np. przy skośnej ścianie)
    if (def.handleSpec && panel.valid) panel.handle = placeHandle(panel, def.handleSpec);
    if (panel.opening?.hinge && panel.valid) {
      // zawiasy zawsze w standardowych miejscach, na całej wysokości drzwi (przesunięte w jedno miejsce drzwi by opadały);
      // zawias na wysokości szuflady wewnętrznej (bez dystansów pod prowadnice) — ostrzeżenie
      const hs = fp.doors[def.door]?.hinges;
      const custom = hs?.pos?.[def.wing] ?? null;
      panel.hinges = hingeHoles(panel, custom);
      panel.hingeType = hs?.type ?? DEFAULT_HINGE_TYPE;
      panel.hingeCustom = !!custom; // położenia ustawione ręcznie
      const bands = fr.innerSpacers ? [] : hingeBands.filter((b) => b.door === def.door).map((b) => b.range);
      panel.hingeClash = panel.hinges.filter((h) => bands.some(([a, b]) => h.y > a && h.y < b)).map((h) => Math.round(h.y - panel.y));
    }
    panels.push(panel);
  }
  panels.partRanges = partRangesOut; // zakresy części wnętrza (od dołu korpusu) — do panelu i uchwytów w 3D
  panels.frontOverflow = frontOverflowOut;
  panels.frontArea = frontAreaOut;
  panels.doorRanges = doorRangesOut; // zakresy drzwi (od dołu korpusu) — do panelu
  return panels;
}

const FACE_AXES_OF = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] };

// Najbliższe miejsce (spód elementu o wysokości h) dla `wanted`, w którym element nie nachodzi
// na zajęte pasy [od, do] i mieści się w [min, max − h]. Gdy nigdzie się nie mieści — `wanted`.
function freeSpot(wanted, h, min, max, occupied) {
  const fits = (y) => y >= min - 0.01 && y + h <= max + 0.01 && occupied.every(([a, b]) => y + h <= a + 0.01 || y >= b - 0.01);
  const candidates = [wanted, ...occupied.flatMap(([a, b]) => [b, a - h]), min, max - h];
  let best = null;
  for (const y of candidates) {
    if (fits(y) && (best === null || Math.abs(y - wanted) < Math.abs(best - wanted))) best = y;
  }
  return best ?? wanted;
}

// Bryła płyty (skośnie docięta albo prostopadłościan).
export const panelSolid = (p) => p.solid ?? boxSolid(p);
export const panelVertices = (p) => (p.solid ? vertices(p.solid) : boxCorners(p));

// Prawdziwe nachodzenie płyt (z uwzględnieniem skośnych cięć).
export function panelsOverlap(a, b) {
  if (!a.solid && !b.solid) return boxesOverlap(a, b);
  return boxesOverlap(a, b) && solidsOverlap(panelSolid(a), panelSolid(b));
}

// Skośne cięcia płyty — do opisu formatki: przy każdym ściętym rogu długość cięcia
// wzdłuż długości i szerokości formatki oraz kąt, np. { alongLength: 470, alongWidth: 560, angle: 40 }.
export function panelShapeCuts(panel) {
  if (!panel.solid) return [];
  const { u, v } = panel.frame;
  const lengthFirst = extentAlong(panel.solid, u) >= extentAlong(panel.solid, v);
  const hull = outline2d(panel.solid, u, v);
  const cuts = [];
  for (let i = 0; i < hull.length; i++) {
    const [p, q] = [hull[i], hull[(i + 1) % hull.length]];
    const du = Math.abs(q[0] - p[0]);
    const dv = Math.abs(q[1] - p[1]);
    if (du < 1 || dv < 1) continue; // krawędź prosta (albo pomijalnie mały skos)
    const [alongLength, alongWidth] = lengthFirst ? [du, dv] : [dv, du];
    cuts.push({ alongLength, alongWidth, angle: (Math.atan2(Math.min(du, dv), Math.max(du, dv)) * 180) / Math.PI });
  }
  return cuts;
}

// Krawędzie cięte skośnie w poprzek grubości (np. końce skośnego wieńca, górna krawędź pleców
// z płyty pod skośnym wieńcem): kąt cięcia względem prostopadłego. Pomijamy cienkie płyty (HDF).
export function panelBevels(panel) {
  if (!panel.solid) return [];
  const { u, v, w } = panel.frame;
  const angles = [];
  for (const axis of [u, v]) {
    for (const [a, b] of pairs(outline2d(panel.solid, axis, w))) {
      const da = Math.abs(b[0] - a[0]);
      const dw = Math.abs(b[1] - a[1]);
      if (da < 3 || dw < 3) continue;
      const angle = Math.round((Math.atan2(da, dw) * 180) / Math.PI * 10) / 10;
      if (!angles.includes(angle)) angles.push(angle);
    }
  }
  return angles;
}

const pairs = (pts) => pts.map((p, i) => [p, pts[(i + 1) % pts.length]]);

// Nóżki: 4 w narożnikach (oś LEG_INSET mm od krawędzi), przy szerokich korpusach dodatkowa para
// pośrodku. Przednie nóżki stoją za blendą dolną.
export function cabinetLegs(cabinet, project) {
  const L = legHeight(cabinet);
  if (!L) return [];
  const { width: W, depth: D } = cabinet;
  const frontLimit = Math.min(D, cabinetContext(cabinet, project).plinthBack ?? D);

  const xs = W > 1000 ? [LEG_INSET, W / 2, W - LEG_INSET] : [LEG_INSET, W - LEG_INSET];
  const zBack = LEG_INSET;
  const zFront = frontLimit - LEG_INSET;
  const zs = zFront > zBack ? [zBack, zFront] : [frontLimit / 2];

  // Przy skośnej ścianie nóżka w odciętym narożniku przesuwa się wzdłuż X pod skośny bok (tak, żeby stała
  // w odległości LEG_INSET od jego zewnętrznej powierzchni).
  const cuts = wallFitPlanes(cabinet, project);
  const inside = (x, z) => {
    let px = x;
    for (const { normal: [nx, , nz], outer } of cuts) {
      const over = nx * px + nz * z - (outer - LEG_INSET * Math.abs(nx));
      if (over > 0) px -= over / nx;
    }
    return px;
  };
  return xs.flatMap((x) =>
    zs.map((z) => ({ x: inside(cabinet.x + x, cabinet.z + z), y: cabinet.y, z: cabinet.z + z, diameter: LEG_DIAMETER, height: L })),
  );
}

// Ścieżka w obiekcie korpusu, której dotyczy zmiana wymiaru powiązanego elementu w danej osi.
function linkedTarget(panel, axis, cabinet) {
  if (axis === 'z' && panel.key.startsWith('shelf-')) {
    const i = (cabinet.shelves ?? []).findIndex((s) => shelfKey(s) === panel.key);
    return `shelves.${i}.depth`;
  }
  if (axis === 'y' && panel.key.startsWith('stiff-')) {
    const i = (cabinet.stiffeners ?? []).findIndex((st) => stiffenerKey(st) === panel.key);
    return `stiffeners.${i}.height`;
  }
  if (axis === 'z' && (panel.key === 'railFront' || panel.key === 'railBack')) return 'railWidth';
  if (axis === 'y' && panel.blendType === 'plinth') return 'legs.height';
  if (axis === 'z' && panel.blendType === 'full') return `sideBlends.${panel.side}.fullPanelDepth`;
  if (axis === 'z' && (panel.key === 'wallPanelLeft' || panel.key === 'wallPanelRight')) {
    return `sideBlends.${BLEND_SIDE[panel.key]}.wallPanelDepth`;
  }
  if (axis === 'x' && panel.blendType === 'filler') return `sideBlends.${panel.side}.width`;
  return AXIS_PROP[axis];
}

const LINKED_LIMITS = {
  railWidth: [10, CABINET_LIMITS.sizeMax],
  'legs.height': [LEG_LIMITS.min, LEG_LIMITS.max],
  'sideBlends.left.width': [1, CABINET_LIMITS.sizeMax],
  'sideBlends.right.width': [1, CABINET_LIMITS.sizeMax],
};

// Zmiana wymiaru elementu powiązanego (oś inna niż grubość) przekłada się na wymiar korpusu
// (albo wysokość nóżek / szerokość listwy), dzięki czemu pozostałe elementy dopasowują się same.
// Np. szerokość boku (Z) → głębokość korpusu, długość wieńca (X) → szerokość korpusu,
// wysokość cokołu bocznego (Y) → wysokość nóżek.
// Zwraca nowy korpus albo null, jeśli wartość wyszłaby poza dozwolony zakres.
export function resizePanelLinked(cabinet, key, axis, value, project) {
  const panel = cabinetPanels(cabinet, project).find((p) => p.key === key);
  if (!panel) return null;
  const path = linkedTarget(panel, axis, cabinet);
  const next = (getPath(cabinet, path) ?? panel[AXIS_PROP[axis]]) + (value - panel[AXIS_PROP[axis]]);
  const [min, max] =
    LINKED_LIMITS[path] ??
    (path.startsWith('stiffeners.') || path.startsWith('shelves.') ? [1, CABINET_LIMITS.sizeMax] : [CABINET_LIMITS.sizeMin, CABINET_LIMITS.sizeMax]);
  if (next < min || next > max) return null;
  return setPath(cabinet, path, next);
}

export function getPath(obj, path) {
  return path.split('.').reduce((o, k) => o?.[k], obj);
}

// Niemutująca zmiana zagnieżdżonego pola, np. setPath(c, 'legs.height', 120).
export function setPath(obj, path, value) {
  const [head, ...rest] = path.split('.');
  const next = rest.length ? setPath(obj?.[head] ?? {}, rest.join('.'), value) : value;
  if (Array.isArray(obj)) {
    const copy = [...obj];
    copy[Number(head)] = next;
    return copy;
  }
  return { ...obj, [head]: next };
}

// Strona korpusu, do której należy element blendy bocznej.
const BLEND_SIDE = { blendLeft: 'left', wallPanelLeft: 'left', blendRight: 'right', wallPanelRight: 'right' };

// Elementy z materiału blend (pozostałe — z materiału korpusu, plecy HDF — z HDF).
const BLEND_KEYS = ['blendLeft', 'blendRight', 'wallPanelLeft', 'wallPanelRight'];

// Wymiary formatki: długość × szerokość × grubość (dwa większe wymiary + najmniejszy)
// oraz wymiar do cięcia — pomniejszony o obrzeże: taśma na długiej krawędzi zmniejsza szerokość,
// na krótkiej — długość. Obrzeże ma tylko materiał z ustawioną grubością obrzeża.
// `panel.edges` = { l, w } — liczba oklejonych krawędzi długich i krótkich (patrz model/edges.js).
// Płyta docięta skośnie (panel.solid): wymiary formatki to prostokąt, z którego się ją wycina
// (mierzony w układzie płyty — np. skośny wieniec ma długość wzdłuż skosu), plus `cuts` — ścięte rogi.
export function panelCutSize(panel) {
  // Zapas na docięcie wydłuża formatkę w osi X.
  const extra = (panel.allowanceMin ?? 0) + (panel.allowanceMax ?? 0);
  const sizes = panel.solid
    ? ['u', 'v', 'w'].map((k) => extentAlong(panel.solid, panel.frame[k]) + (panel.frame[k][0] === 1 ? extra : 0))
    : [panel.width + extra, panel.height, panel.depth];
  const [thickness, width, length] = sizes.sort((a, b) => a - b);
  const band = panel.material?.edgeBanding ?? 0;
  const edges = band ? (panel.edges ?? { l: 0, w: 0 }) : { l: 0, w: 0 };
  return {
    length,
    width,
    thickness,
    band,
    edges,
    allowance: extra,
    cutLength: length - edges.w * band,
    cutWidth: width - edges.l * band,
    cuts: panelShapeCuts(panel),
    bevels: panelBevels(panel),
  };
}

// Opis skośnych cięć formatki, np. „ścięty róg 470 × 560 mm (dł. × szer.), kąt 40°; krawędź cięta pod kątem 41°”.
export function describeCuts({ cuts = [], bevels = [] }) {
  const r = (v) => Math.round(v * 10) / 10;
  return [
    ...cuts.map((c) => t('ścięty róg {a} × {b} mm (dł. × szer.), kąt {angle}°', { a: r(c.alongLength), b: r(c.alongWidth), angle: r(c.angle) })),
    ...bevels.map((a) => t('krawędź cięta pod kątem {a}°', { a })),
  ].join('; ');
}

// Prostopadłościan obejmujący wszystkie płyty i nóżki mebla.
export function cabinetBounds(cabinet, project) {
  const boxes = [
    ...cabinetPanels(cabinet, project).filter((p) => p.valid),
    ...cabinetLegs(cabinet, project).map((l) => ({
      x: l.x - l.diameter / 2,
      y: l.y,
      z: l.z - l.diameter / 2,
      width: l.diameter,
      height: l.height,
      depth: l.diameter,
    })),
  ];
  if (!boxes.length) return cabinet;
  const min = (f) => Math.min(...boxes.map(f));
  const max = (f) => Math.max(...boxes.map(f));
  const x = min((p) => p.x);
  const y = min((p) => p.y);
  const z = min((p) => p.z);
  return {
    x,
    y,
    z,
    width: max((p) => p.x + p.width) - x,
    height: max((p) => p.y + p.height) - y,
    depth: max((p) => p.z + p.depth) - z,
  };
}

// Na jaki kąt otworzą się drzwi (panel frontu z opening.hinge) przy ścianach przestrzeni i przeszkodach.
// Skrzydło obraca się wokół krawędzi z zawiasami — przy licu drzwi (wirtualna oś zawiasu puszkowego: krawędź drzwi
// od strony zawiasów nie wchodzi w ścianę / sąsiedni front; jak w widoku 3D) do kąta zawiasu
// (hingeType: 110° / 155°); kolizja — gdy któryś punkt skrzydła (narożniki i punkty na krawędziach) wejdzie w ścianę
// boczną (x < 0 albo x > szerokość, do głębokości przestrzeni — dalej przód jest otwarty) albo w przeszkodę
// (występ ściany, kominek) na wysokości drzwi.
// → { angle (kąt zawiasu), max (osiągalny kąt, ° — co 1°), blocked (co blokuje: 'ściana lewa' | 'ściana prawa' | nazwa) }
export function doorOpenLimit(panel, project) {
  const angle = hingeType(panel.hingeType).angle;
  const side = panel.opening?.hinge;
  const res = { angle, max: angle, blocked: null };
  if (!side) return res;
  const { space } = project;
  const W = panel.width;
  const t = panel.depth;
  const xp = side === 'left' ? panel.x : panel.x + panel.width;
  const zp = panel.z;
  const sgn = side === 'left' ? 1 : -1; // kierunek od zawiasów do wolnej krawędzi (zamknięte drzwi)
  const y0 = panel.y;
  const y1 = panel.y + panel.height;
  const obstacles = (space.obstacles ?? []).filter((o) => o.y < y1 && o.y + o.height > y0);
  // przeszkoda w zasięgu skrzydła? (szybkie odrzucenie)
  const reach = Math.hypot(W, t) + 1;
  const wallL = xp - reach < 0;
  const wallR = xp + reach > space.width;
  const near = obstacles.filter((o) => o.x < xp + reach && o.x + o.width > xp - reach && o.z < zp + reach && o.z + o.depth > zp - reach);
  if (!wallL && !wallR && !near.length) return res;
  // punkty skrzydła w układzie drzwi: u — od zawiasów w stronę wolnej krawędzi, v — od tyłu drzwi do lica
  const pts = [];
  const N = 12;
  for (let i = 0; i <= N; i++) pts.push([(W * i) / N, 0], [(W * i) / N, t]);
  pts.push([0, t / 2], [W, t / 2]);
  const hit = (a) => {
    const c = Math.cos(a);
    const sn = Math.sin(a);
    for (const [u, v] of pts) {
      const x = xp + sgn * (u * c - (v - t) * sn);
      const z = zp + t + u * sn + (v - t) * c;
      const eps = 0.5;
      if (z < space.depth - eps && z > eps) {
        if (x < -eps) return wallName('left');
        if (x > space.width + eps) return wallName('right');
      }
      for (const o of near) if (x > o.x + eps && x < o.x + o.width - eps && z > o.z + eps && z < o.z + o.depth - eps) return o.name || obstacleName();
    }
    return null;
  };
  for (let deg = 1; deg <= angle; deg++) {
    const b = hit((deg * Math.PI) / 180);
    if (b) return { angle, max: deg - 1, blocked: b };
  }
  return res;
}

// Problemy z korpusem: błędy (korpus czerwony w 3D i na mapce) i ostrzeżenia (tylko na liście — np. zalecenia).
// → { errors: [tekst], warnings: [tekst], warningItems: [{ key, text }] } — key: rodzaj ostrzeżenia (WARNING_KINDS),
//   który można ukryć („Rozumiem, nie pokazuj więcej” — ustawienie osoby, patrz state/settings.js).
export const WARNING_KINDS = {
  wideDoor: t('Drzwi szersze niż zalecane'),
  doorAngle: t('Drzwi nie otworzą się na pełny kąt zawiasu'),
};
export function cabinetProblems(cabinet, project) {
  const { space, furniture } = project;
  const issues = [];
  const warningItems = [];
  const warn = (key, text) => warningItems.push({ key, text });
  const panels = cabinetPanels(cabinet, project);

  // Blenda boczna automatyczna bez miejsca (korpus stoi przy ścianie / sąsiedzie) — osobny komunikat.
  const noRoom = ['left', 'right'].filter(
    (side) => cabinet.sideBlends?.[side]?.type === 'filler' && sideBlendWidth(cabinet, side, project) <= 0,
  );
  for (const side of noRoom) {
    issues.push(side === 'left' ? t('Brak miejsca na blendę boczną lewą — korpus stoi przy ścianie lub sąsiednim elemencie.') : t('Brak miejsca na blendę boczną prawą — korpus stoi przy ścianie lub sąsiednim elemencie.'));
  }
  const noRoomKeys = noRoom.map((s) => (s === 'left' ? 'blendLeft' : 'blendRight'));
  const invalid = panels.filter((p) => !p.valid && !noRoomKeys.includes(p.key)).map((p) => p.name);
  if (invalid.length) issues.push(t('Za mały korpus albo za grube płyty: {names}.', { names: invalid.join(', ') }));

  const valid = panels.filter((p) => p.valid);
  const overlapping = [];
  for (let i = 0; i < valid.length; i++)
    for (let j = i + 1; j < valid.length; j++)
      if (panelsOverlap(valid[i], valid[j])) overlapping.push(t('{a} i {b}', { a: valid[i].name, b: valid[j].name }));
  if (overlapping.length) issues.push(t('Elementy nachodzą na siebie: {list}.', { list: overlapping.join('; ') }));
  const tooSmallDrawers = panels.filter((p) => p.opening?.drawer && p.height < 40).map((p) => p.name);
  if (tooSmallDrawers.length) issues.push(t('Szuflady nie mieszczą się w strefie szuflad ({names}) — zmniejsz wpisane wysokości innych części wnętrza.', { names: tooSmallDrawers.join(', ') }));
  const hingeClash = valid.filter((p) => p.hingeClash?.length);
  if (hingeClash.length) {
    issues.push(
      t('Zawiasy wypadają na szufladach wewnętrznych ({list}) — włącz „Dystanse pod prowadnice szuflad wewnętrznych” (sekcja Fronty) albo zmień wysokości szuflad.', { list: hingeClash.map((p) => t('{name}: {ys} mm od dołu', { name: p.name, ys: p.hingeClash.join(', ') })).join('; ') }),
    );
  }
  // drzwi szersze niż ok. 600 mm — za ciężkie na zawiasy, mogą opadać
  const st = frontParts(cabinet.fronts);
  const wide = valid.filter((p) => p.opening?.hinge && p.width > DOOR_MAX_WIDTH);
  if (wide.length) {
    const single = wide.some((p) => st.doors[p.door]?.type === 'door');
    warn(
      'wideDoor',
      (single ? t('Drzwi szersze niż zalecane ok. {max} mm ({list}) — użyj drzwi podwójnych.', { max: DOOR_MAX_WIDTH, list: wide.map((p) => `${p.name}: ${Math.round(p.width)} mm`).join('; ') }) : t('Drzwi szersze niż zalecane ok. {max} mm ({list}) — rozważ podział na dwa korpusy.', { max: DOOR_MAX_WIDTH, list: wide.map((p) => `${p.name}: ${Math.round(p.width)} mm`).join('; ') })),
    );
  }
  // drzwi, które nie otworzą się na pełny kąt zawiasu (ściana, przeszkoda)
  for (const p of valid.filter((x) => x.opening?.hinge)) {
    const lim = doorOpenLimit(p, project);
    if (lim.max >= lim.angle) continue;
    const ht = hingeType(p.hingeType);
    const hint =
      lim.angle > 110 && lim.max >= 110
        ? t('wybierz zawias 110° (okienko „Zawias”), dodaj blendę boczną albo odsuń korpus od ściany')
        : t('dodaj blendę boczną (odsunie drzwi od ściany), odsuń korpus albo zmień stronę zawiasów');
    warn(
      'doorAngle',
      (lim.max < 90
        ? t('{name}: drzwi otworzą się tylko na ok. {max}° zamiast {angle}° ({type}) — przeszkadza {blocked}, nie otworzą się nawet do 90°. Rozwiązanie: {hint}.', { name: p.name, max: lim.max, angle: lim.angle, type: ht.label.toLowerCase(), blocked: lim.blocked, hint })
        : t('{name}: drzwi otworzą się tylko na ok. {max}° zamiast {angle}° ({type}) — przeszkadza {blocked}. Rozwiązanie: {hint}.', { name: p.name, max: lim.max, angle: lim.angle, type: ht.label.toLowerCase(), blocked: lim.blocked, hint })),
    );
  }
  if (panels.frontOverflow > 0.5) {
    issues.push(t('Szuflady i części wnętrza nie mieszczą się w korpusie (o {mm} mm za dużo) — zmniejsz wysokości albo liczbę szuflad (na rysunku są zmniejszone).', { mm: Math.round(panels.frontOverflow) }));
  }
  const shortDoors = valid.filter((p) => p.opening?.hinge && p.height < 150 && frontParts(cabinet.fronts).parts.length > 1).map((p) => p.name);
  if (shortDoors.length) issues.push(t('Za mało miejsca na drzwi ({names}) — zmniejsz wysokość innych sekcji frontu albo liczbę szuflad.', { names: shortDoors.join(', ') }));
  const noRoomHandles = valid.filter((p) => p.handle && !p.handle.fits).map((p) => p.name);
  if (noRoomHandles.length) {
    issues.push(t('Uchwyt nie mieści się na froncie (za duży rozstaw albo odległość od krawędzi): {names}.', { names: noRoomHandles.join(', ') }));
  }

  const bounds = cabinetBounds(cabinet, project);
  // Sprawdzamy narożniki płyt (płyty docięte pod skos mają skośne krawędzie) i nóżek.
  const legBoxes = cabinetLegs(cabinet, project).map((l) => ({
    x: l.x - l.diameter / 2, y: l.y, z: l.z - l.diameter / 2, width: l.diameter, height: l.height, depth: l.diameter,
  }));
  const corners = [...valid.flatMap(panelVertices), ...legBoxes.flatMap(boxCorners)];
  const outside = describeOutside(corners, space);
  if (outside) issues.push(outside);
  const hitObstacles = space.obstacles.filter((o) => boxesOverlap(bounds, o)).map((o) => o.name || t('przeszkoda'));
  if (hitObstacles.length) issues.push(t('Koliduje z: {names}.', { names: hitObstacles.join(', ') }));

  const hitCabinets = furniture
    .filter((c) => c.id !== cabinet.id && boxesOverlap(bounds, cabinetBounds(c, project)))
    .map((c) => c.name || t('mebel'));
  if (hitCabinets.length) issues.push(t('Nachodzi na: {names}.', { names: hitCabinets.join(', ') }));

  return { errors: issues, warnings: warningItems.map((w) => w.text), warningItems };
}
// Błędy korpusu (pusta lista = wszystko w porządku) i same ostrzeżenia.
export const cabinetIssues = (cabinet, project) => cabinetProblems(cabinet, project).errors;
export const cabinetWarnings = (cabinet, project) => cabinetProblems(cabinet, project).warnings;

export function boxCorners(b) {
  const pts = [];
  for (const x of [b.x, b.x + b.width])
    for (const y of [b.y, b.y + b.height]) for (const z of [b.z, b.z + b.depth]) pts.push([x, y, z]);
  return pts;
}

// Prawdziwe nachodzenie (samo stykanie się ścianami nie jest kolizją).
export function boxesOverlap(a, b, eps = 0.01) {
  return (
    a.x < b.x + b.width - eps &&
    b.x < a.x + a.width - eps &&
    a.y < b.y + b.height - eps &&
    b.y < a.y + a.height - eps &&
    a.z < b.z + b.depth - eps &&
    b.z < a.z + a.depth - eps
  );
}

export function normalizeCabinet(raw = {}) {
  const num = (v, def, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const { sizeMin, sizeMax } = CABINET_LIMITS;
  const def = defaultAccessories();

  const stiffeners = (Array.isArray(raw.stiffeners) ? raw.stiffeners : []).map((st) => ({
    id: typeof st?.id === 'string' && st.id ? st.id : newId(),
    position: STIFFENER_POSITIONS.some((p) => p.key === st?.position) ? st.position : 'backTop',
    height: num(st?.height, DEFAULT_STIFFENER_HEIGHT, 1, sizeMax),
    y: num(st?.y, 0, -sizeMax, sizeMax),
  }));

  const shelves = (Array.isArray(raw.shelves) ? raw.shelves : []).map((s) => ({
    id: typeof s?.id === 'string' && s.id ? s.id : newId(),
    position: s?.position === 'at' ? 'at' : 'even',
    y: num(s?.y, 0, -sizeMax, sizeMax),
    depth: s?.depth == null ? null : num(s.depth, null, 1, sizeMax),
  }));

  const panelOverrides = {};
  const frontKeys = Array.from({ length: FRONT_LIMITS.drawersMax }, (_, i) => frontKey(i));
  for (const key of [...PANEL_DEFS.map((d) => d.key), ...stiffeners.map(stiffenerKey), ...shelves.map(shelfKey), DRAWER_SHELF_KEY, ...frontKeys]) {
    const src = raw.panelOverrides?.[key];
    if (!src || typeof src !== 'object') continue;
    const o = {};
    for (const k of OVERRIDE_KEYS) {
      if (src[k] !== null && Number.isFinite(Number(src[k]))) o[k] = num(src[k], 0, -sizeMax, sizeMax);
    }
    if (src.free === true) o.free = true;
    if (src.hidden === true) o.hidden = true;
    // kolor pojedynczego frontu albo blendy bocznej (wybrany z menu prawego przycisku) — ważniejszy
    // niż kolor frontów / blend korpusu
    if (key.startsWith('front-') || BLEND_KEYS.includes(key)) {
      const color = normalizeColor(src.color);
      if (color) o.color = color;
    }
    // frez dekoracyjny pojedynczego frontu (z menu prawego przycisku) — ważniejszy niż frez frontów korpusu
    if (key.startsWith('front-') && FRONT_DECORS.some((d) => d.key === src.decor)) o.decor = src.decor;
    // Ręcznie wybrane oklejone krawędzie (np. ['zMax', 'yMax']); dawny zapis liczbowy pomijamy —
    // takie płyty wracają do obrzeża automatycznego (na krawędziach widocznych).
    if (Array.isArray(src.edgeSet)) {
      o.edgeSet = src.edgeSet.filter((k) => ['xMin', 'xMax', 'yMin', 'yMax', 'zMin', 'zMax'].includes(k));
    }
    if (Object.keys(o).length) panelOverrides[key] = o;
  }

  const sideBlend = (src = {}, d) => ({
    type: SIDE_BLEND_TYPES.some((t) => t.key === src.type) ? src.type : d.type,
    width: src.width == null ? null : num(src.width, DEFAULT_FILLER_WIDTH, 1, sizeMax),
    wallPanel: src.wallPanel === true,
    // starsze projekty nie miały tego pola — ich panele zostają pełnej głębokości
    wallPanelDepth: src.wallPanelDepth == null ? null : num(src.wallPanelDepth, DEFAULT_WALL_PANEL_DEPTH, 1, sizeMax),
    fullPanelDepth: src.fullPanelDepth == null ? null : num(src.fullPanelDepth, 1, 1, sizeMax),
    flushFront: src.flushFront === true,
    extend: num(src.extend, 0, 0, 500),
    allowance: num(src.allowance, 0, 0, 500),
    hidden: src.hidden === true,
    toCeiling: src.toCeiling !== false,
  });

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    name: typeof raw.name === 'string' ? raw.name : t('Korpus'),
    hidden: raw.hidden === true,
    x: num(raw.x, 0, -sizeMax, sizeMax),
    y: num(raw.y, 0, -sizeMax, sizeMax),
    z: num(raw.z, 0, -sizeMax, sizeMax),
    width: num(raw.width, 800, sizeMin, sizeMax),
    height: num(raw.height, 2000, sizeMin, sizeMax),
    depth: num(raw.depth, 560, sizeMin, sizeMax),
    backType: BACK_TYPES.some((b) => b.key === raw.backType) ? raw.backType : 'hdf',
    mount: raw.mount === 'wall' ? 'wall' : 'floor', // patrz MOUNT_TYPES
    backSetback: num(raw.backSetback, DEFAULT_BACK_SETBACK, 0, 100),
    bottomJoint: raw.bottomJoint === 'overlay' ? 'overlay' : 'inset',
    topJoint: raw.topJoint === 'overlay' ? 'overlay' : 'inset',
    topType: raw.topType === 'rails' ? 'rails' : 'full',
    railWidth: num(raw.railWidth, DEFAULT_RAIL_WIDTH, 10, sizeMax),
    stiffeners,
    shelves,
    backGap: num(raw.backGap, 0, 0, sizeMax),
    // luz do sufitu: null — z przestrzeni, liczba — wyjątek dla tego korpusu
    ceilingGap: raw.ceilingGap == null ? null : num(raw.ceilingGap, null, 0, 500),
    slopeTop: {
      enabled: raw.slopeTop?.enabled !== false,
      gap: raw.slopeTop?.gap == null ? null : num(raw.slopeTop.gap, null, 0, 500),
    },
    wallFit: {
      enabled: raw.wallFit?.enabled !== false,
      gap: raw.wallFit?.gap == null ? null : num(raw.wallFit.gap, null, 0, 500),
    },
    materialId: typeof raw.materialId === 'string' ? raw.materialId : null,
    // materiał półek (null — jak korpus); starsze projekty go nie miały
    shelfMaterialId: typeof raw.shelfMaterialId === 'string' && raw.shelfMaterialId ? raw.shelfMaterialId : null,
    colors: { body: normalizeColor(raw.colors?.body), blend: normalizeColor(raw.colors?.blend), front: normalizeColor(raw.colors?.front) },
    blendMaterialId: typeof raw.blendMaterialId === 'string' ? raw.blendMaterialId : null,
    // starsze projekty nie miały frontów — materiał frontów jak blendy
    frontMaterialId:
      typeof raw.frontMaterialId === 'string'
        ? raw.frontMaterialId
        : typeof raw.blendMaterialId === 'string'
          ? raw.blendMaterialId
          : null,
    fronts: {
      type: raw.fronts?.type === 'door' || raw.fronts?.type === 'doubleDoor' ? raw.fronts.type : 'none', // („drawers” → szuflady, patrz bottomDrawers)
      drawers: Math.round(num(raw.fronts?.drawers, 3, 1, FRONT_LIMITS.drawersMax)),
      hingeSide: raw.fronts?.hingeSide === 'right' ? 'right' : 'left',
      gap: num(raw.fronts?.gap, DEFAULT_FRONT_GAP, 0, FRONT_LIMITS.gapMax),
      // starsze projekty miały jedną szczelinę — pionowa domyślna
      gapV: num(raw.fronts?.gapV, DEFAULT_FRONT_GAP_V, 0, FRONT_LIMITS.gapMax),
      groove: HANDLE_GROOVES.some((g) => g.key === raw.fronts?.groove) ? raw.fronts.groove : 'none',
      decor: FRONT_DECORS.some((d) => d.key === raw.fronts?.decor) ? raw.fronts.decor : 'none',
      decorMargin: num(raw.fronts?.decorMargin, 60, DECOR_LIMITS.min, DECOR_LIMITS.max),
      decorSpacing: num(raw.fronts?.decorSpacing, 100, DECOR_LIMITS.min, DECOR_LIMITS.max),
      decorGap: num(raw.fronts?.decorGap, 20, DECOR_GAP_LIMITS.min, DECOR_GAP_LIMITS.max),
      hidden: raw.fronts?.hidden === true, // fronty tego korpusu ukryte w widoku 3D
      innerSpacers: raw.fronts?.innerSpacers === true, // dystanse pod prowadnice szuflad wewnętrznych
      drawerShelf: raw.fronts?.drawerShelf === true, // półka nad najwyższą szufladą (płyta DRAWER_SHELF_KEY)
      // uchwyt szuflady wewnętrznej (czoło bez uchwytu): 'gap' — odstęp na palce nad czołem, gdy nad nią jest inna
      // szuflada (innerGripGap mm); 'groove' — frez uchwytowy w górnej krawędzi czoła (bez odstępu)
      innerGrip: raw.fronts?.innerGrip === 'groove' ? 'groove' : 'gap',
      innerGripGap: Number.isFinite(Number(raw.fronts?.innerGripGap)) ? Math.min(100, Math.max(0, Math.round(Number(raw.fronts.innerGripGap)))) : 30,
      ...frontParts({ ...raw.fronts, gapV: num(raw.fronts?.gapV, DEFAULT_FRONT_GAP_V, 0, FRONT_LIMITS.gapMax) }), // parts, doors
      bottomDrawers: (() => {
        const rb = raw.fronts?.bottomDrawers ?? {};
        if (raw.fronts?.type === 'drawers') {
          const count = Math.round(num(raw.fronts?.drawers, 3, 1, BOTTOM_DRAWER_LIMITS.countMax));
          return { count, zone: null, kind: 'external', heights: Array(count).fill(null) };
        }
        const count = Math.round(num(rb.count, 0, 0, BOTTOM_DRAWER_LIMITS.countMax));
        const gv = num(raw.fronts?.gapV, DEFAULT_FRONT_GAP_V, 0, FRONT_LIMITS.gapMax);
        // (krótko zapisywano wysokość jednego frontu zamiast strefy)
        const zone = rb.zone != null ? num(rb.zone, null, BOTTOM_DRAWER_LIMITS.zoneMin, LIMITS.spaceMax) : rb.height != null && count ? count * num(rb.height, 180, 1, LIMITS.spaceMax) + (count - 1) * gv : null;
        const heights = Array.from({ length: count }, (_, i) => (rb.heights?.[i] == null ? null : num(rb.heights[i], null, 20, LIMITS.spaceMax)));
        return { count, zone, kind: rb.kind === 'internal' ? 'internal' : 'external', heights };
      })(),
      handle: (() => {
        const h = raw.fronts?.handle ?? {};
        const d = defaultHandle();
        return {
          type: HANDLE_TYPES.some((t) => t.key === h.type) ? h.type : d.type,
          spacing: num(h.spacing, d.spacing, HANDLE_LIMITS.spacingMin, HANDLE_LIMITS.spacingMax),
          hole: num(h.hole, d.hole, HANDLE_LIMITS.holeMin, HANDLE_LIMITS.holeMax),
          position: HANDLE_POSITIONS.some((p) => p.key === h.position) ? h.position : d.position,
          edgeOffset: num(h.edgeOffset, d.edgeOffset, HANDLE_LIMITS.offsetMin, HANDLE_LIMITS.offsetMax),
          offsetX: h.offsetX == null ? null : num(h.offsetX, null, -HANDLE_LIMITS.shiftMax, HANDLE_LIMITS.shiftMax),
          offsetY: h.offsetY == null ? null : num(h.offsetY, null, -HANDLE_LIMITS.shiftMax, HANDLE_LIMITS.shiftMax),
        };
      })(),
    },
    legs: {
      enabled: raw.legs?.enabled === true,
      height: num(raw.legs?.height, def.legs.height, LEG_LIMITS.min, LEG_LIMITS.max),
      // jak dodano nóżki: 'keep' — zabudowa zachowała wysokość, 'shift' — podniosła się (patrz setLegs);
      // brak — nie wiadomo (np. starszy projekt), przy usuwaniu pytamy
      ...(raw.legs?.enabled === true && ['keep', 'shift'].includes(raw.legs?.mode) ? { mode: raw.legs.mode } : {}),
    },
    sideBlends: {
      left: sideBlend(raw.sideBlends?.left, def.sideBlends.left),
      right: sideBlend(raw.sideBlends?.right, def.sideBlends.right),
    },
    panelOverrides,
  };
}

export function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Przełączenie montażu: wiszący — bez nóżek, zawieszony na wysokości DEFAULT_HANG_HEIGHT (gdy stał na podłodze),
// stojący — z powrotem na podłodze.
export function setCabinetMount(cabinet, mount) {
  if (mount === 'wall') {
    return { ...cabinet, mount: 'wall', legs: { ...cabinet.legs, enabled: false }, y: cabinet.y > 0 ? cabinet.y : DEFAULT_HANG_HEIGHT };
  }
  return { ...cabinet, mount: 'floor', y: 0 };
}
