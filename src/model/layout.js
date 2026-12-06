import { CABINET_LIMITS, cabinetBounds, createCabinet, maxCabinetHeight, newId, DEFAULT_BACK_SETBACK } from './furniture.js';
import { rowOf, TRIM_TYPES } from './trims.js';
import { wallSegments, segmentAt, anchorHoods } from './space.js';
import { freeWidth, straightenSlantedSides, backLimit, frontLimit } from './outline.js';

// Automatyczny układ korpusów w rzędzie — żeby projektowanie było jak najprostsze:
//  - pierwszy korpus zajmuje całą szerokość wnęki,
//  - kolejny korpus: jeśli z prawej jest wolne miejsce — wypełnia je; jeśli nie —
//    rząd dzieli się na nowo (nowy korpus dostaje średnią szerokość, reszta zmniejsza się
//    proporcjonalnie; przy równych korpusach to po prostu podział po równo),
//  - blenda / panel boczny dodane do korpusu w pełnym rzędzie — korpusy zwężają się
//    proporcjonalnie, żeby zrobić im miejsce (rząd dalej zajmuje to samo miejsce).

// Najmniejsza wolna przestrzeń, którą nowy korpus wypełnia zamiast dzielić rząd.
export const MIN_FREE_FOR_NEW = 200;
const EPS = 0.5;

const byId = (project, id) => project.furniture.find((c) => c.id === id);

// Domyślna (największa) wysokość nowego korpusu — jak w createCabinet.
export const DEFAULT_MAX_HEIGHT = 2000;

// Najwyższy korpus, jaki mieści się w danym miejscu pod sufitem i skosami (z blendami po bokach),
// ale nie wyższy niż DEFAULT_MAX_HEIGHT. Pod skosem z tyłu — wysokość z przodu (górę docina skośna góra).
function fittedHeight(cabinet, project) {
  return Math.max(CABINET_LIMITS.sizeMin, Math.min(DEFAULT_MAX_HEIGHT, availableHeight(cabinet, project)));
}

// Największa wysokość, jaka mieści się w danym miejscu (do sufitu / skosu), bez domyślnego maksimum.
function availableHeight(cabinet, project) {
  const b = cabinetBounds(cabinet, project);
  return Math.max(CABINET_LIMITS.sizeMin, Math.floor(maxCabinetHeight(cabinet, project, b.x, b.width)));
}

// Czy korpus ma wysokość „automatyczną”: 'max' — sięga sufitu / skosu (np. po „Dopasuj do wnęki”),
// 'cap' — ma domyślną wysokość (2000 mm albo mniej, gdy tyle nie ma miejsca), false — wysokość wpisana
// ręcznie (np. szafka dolna 720 mm albo szafa 2440 mm). Korpusy automatyczne po zmianie układu znów
// dopasowują się do miejsca; pozostałe zachowują swoją wysokość — chyba że przestałyby się mieścić.
function isFittedHeight(cabinet, project) {
  // najpierw domyślna wysokość: korpus pod skosem ma ją równą pełnej (np. 1000 mm przy ściance kolankowej)
  // i po zmianie układu ma dalej dostawać domyślną (do 2000 mm), a nie od razu do sufitu
  if (Math.abs(cabinet.height - fittedHeight(cabinet, project)) <= 1) return 'cap';
  if (Math.abs(cabinet.height - availableHeight(cabinet, project)) <= 1) return 'max';
  return false;
}

function adjustHeight(cabinet, project, fitted) {
  const available = availableHeight(cabinet, project);
  const height = fitted === 'max' ? available : fitted ? fittedHeight(cabinet, project) : Math.min(cabinet.height, available);
  return { ...cabinet, height };
}

// Lewa i prawa krawędź rzędu (z blendami i panelami bocznymi; przy skośnym boku — sam korpus, patrz rowReach).
const rowExtent = (project, ids) => rowReach(project, ids);

// Inne meble i przeszkody na wysokości i w głębokości rzędu.
function blockersAround(project, ids) {
  const bounds = ids.map((id) => cabinetBounds(byId(project, id), project));
  const y0 = Math.min(...bounds.map((b) => b.y));
  const y1 = Math.max(...bounds.map((b) => b.y + b.height));
  const z0 = Math.min(...bounds.map((b) => b.z));
  const z1 = Math.max(...bounds.map((b) => b.z + b.depth));
  return [
    ...project.furniture.filter((c) => !ids.includes(c.id)).map((c) => cabinetBounds(c, project)),
    ...project.space.obstacles,
  ].filter((o) => o.y < y1 - EPS && o.y + o.height > y0 + EPS && o.z < z1 - EPS && o.z + o.depth > z0 + EPS);
}

// Czy rząd jest „pełny”: z obu stron dochodzi do ściany (krawędzi przestrzeni) albo innego elementu.
function rowIsFull(project, ids) {
  const [left, right] = rowExtent(project, ids);
  const others = blockersAround(project, ids);
  const leftShut = left <= EPS || others.some((o) => Math.abs(o.x + o.width - left) <= EPS);
  const rightShut = right >= project.space.width - EPS || others.some((o) => Math.abs(o.x - right) <= EPS);
  return leftShut && rightShut;
}

// Czy któryś korpus rzędu wychodzi w bok poza przestrzeń albo nachodzi na inny mebel / przeszkodę.
function rowCollides(project, ids) {
  const overlapX = (a, b) => a.x < b.x + b.width - EPS && b.x < a.x + a.width - EPS;
  const [left, right] = rowExtent(project, ids);
  if (left < -EPS || right > project.space.width + EPS) return true;
  const boxes = ids.map((id) => cabinetBounds(byId(project, id), project));
  // między sobą
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (overlapX(boxes[i], boxes[j])) return true;
  const others = blockersAround(project, ids);
  return boxes.some((b) => others.some((o) => overlapX(b, o)));
}

// Rozkłada korpusy rzędu (od lewej) w przedziale [left, right]: szerokości proporcjonalne do `shares`,
// blendy i panele boczne zachowują swoje wymiary. Zwraca nowy projekt albo null, gdy korpusy
// byłyby za wąskie. Korpusy z wysokością automatyczną dopasowują się do skosu w nowym miejscu
// (`fitted` — opcjonalnie: id → czy wysokość automatyczna; domyślnie sprawdzane przed zmianą).
export function distributeRow(project, ids, [left, right], shares, fitted = {}) {
  const cabs = ids.map((id) => byId(project, id)).sort((a, b) => a.x - b.x);
  const isFitted = Object.fromEntries(cabs.map((c) => [c.id, fitted[c.id] ?? isFittedHeight(c, project)]));
  const extras = cabs.map((c) => {
    const b = cabinetBounds(c, project);
    // (nie mniej niż 0 — skośny bok przy skośnej ścianie bywa węższy niż sam korpus)
    return [Math.max(0, c.x - b.x), Math.max(0, b.x + b.width - (c.x + c.width))];
  });
  const available = right - left - extras.reduce((s, [l, r]) => s + l + r, 0);
  const weights = cabs.map((c) => shares[c.id] ?? c.width);
  const total = weights.reduce((s, w) => s + w, 0);
  // Pełne milimetry; resztę z zaokrągleń dostaje ostatni korpus.
  const widths = weights.map((w) => Math.floor((available * w) / total));
  widths[widths.length - 1] += Math.round(available - widths.reduce((s, w) => s + w, 0));
  if (widths.some((w) => w < CABINET_LIMITS.sizeMin)) return null;

  const placed = new Map();
  let cursor = left;
  cabs.forEach((c, i) => {
    const x = cursor + extras[i][0];
    placed.set(c.id, { ...c, x, width: widths[i] });
    cursor = x + widths[i] + extras[i][1];
  });
  const moved = { ...project, furniture: project.furniture.map((c) => placed.get(c.id) ?? c) };
  // Wysokości liczymy dopiero po rozstawieniu (blendy automatyczne zależą od sąsiadów).
  return {
    ...moved,
    furniture: moved.furniture.map((c) => (placed.has(c.id) ? adjustHeight(c, moved, isFitted[c.id]) : c)),
  };
}

// Najbardziej wysunięty w prawo korpus (po krawędzi z blendami).
function rightmostCabinet(project, list = project.furniture) {
  const right = (c) => {
    const b = cabinetBounds(c, project);
    return b.x + b.width;
  };
  return list.reduce((a, c) => (right(c) > right(a) ? c : a));
}

// Korpusy stojące we wnęce [a, b] (środkiem).
function cabinetsIn(project, [a, b]) {
  return project.furniture.filter((c) => {
    const bx = cabinetBounds(c, project);
    const mid = bx.x + bx.width / 2;
    return mid >= a - EPS && mid <= b + EPS;
  });
}

// Wnęki, do których można dodać korpus (przy występach ścian, np. kominku — kilka), z opisem zajętości:
// [{ segment: [od, do], count — ile korpusów stoi we wnęce, free — wolne miejsce z prawej strony korpusów (mm) }].
export function cabinetAlcoves(project) {
  return wallSegments(project.space)
    .filter(([a, b]) => b - a >= MIN_FREE_FOR_NEW)
    .map((segment) => {
      const cabs = cabinetsIn(project, segment);
      const right = cabs.length ? Math.max(...cabs.map((c) => { const b = cabinetBounds(c, project); return b.x + b.width; })) : segment[0];
      return { segment, count: cabs.length, free: Math.max(0, Math.round(segment[1] - right)) };
    });
}

// Dodaje nowy korpus według zasad z nagłówka. Zwraca { project, cabinet }.
// segment — wybrana wnęka [od, do] (przy występach ścian; bez niej — jak dotąd: obok ostatniego korpusu
// albo w pierwszej pustej wnęce).
export function addCabinetToLayout(project, { segment = null } = {}) {
  const { space } = project;

  // Pierwszy korpus — na całą szerokość wnęki (przy występie ściany, np. kominku — wybranej albo pierwszej od lewej).
  if (!project.furniture.length) {
    const [left, right] = segment ?? wallSegments(space).find(([a, b]) => b - a >= MIN_FREE_FOR_NEW) ?? [0, space.width];
    const c = { ...createCabinet(project), x: left, width: right - left };
    const cabinet = { ...c, height: fittedHeight(c, project) };
    return { project: { ...project, furniture: [cabinet] }, cabinet };
  }

  // Kolejny — wygląda jak sąsiad z lewej (wysokość, głębokość, nóżki, materiały, konstrukcja);
  // w wybranej wnęce — jak jej ostatni korpus, a w pustej — jak ostatni korpus całej zabudowy.
  const inSegment = segment ? cabinetsIn(project, segment) : [];
  const last = rightmostCabinet(project, inSegment.length ? inSegment : project.furniture);
  const base = createCabinet(project);
  const template = {
    ...base,
    y: last.y,
    z: last.z,
    height: last.height,
    depth: last.depth,
    backGap: last.backGap,
    legs: { ...last.legs },
    materialId: last.materialId,
    blendMaterialId: last.blendMaterialId,
    backType: last.backType,
    bottomJoint: last.bottomJoint,
    topJoint: last.topJoint,
    topType: last.topType,
    railWidth: last.railWidth,
  };
  // Nowy korpus obejmują te same blendy wspólne (blenda dolna, górna, blat) co sąsiad.
  const withTrims = (p, cabinet) => ({
    ...p,
    trims: p.trims.map((t) => (t.cabinetIds.includes(last.id) ? { ...t, cabinetIds: [...t.cabinetIds, cabinet.id] } : t)),
  });

  // Jest wolne miejsce z prawej (w tej samej wnęce) — nowy korpus je wypełnia.
  // (krawędź z korpusem — skośny bok bywa węższy niż sam korpus)
  const [lastLeft, lastRight] = rowReach(project, [last.id]);
  const free = segmentAt(space, (lastLeft + lastRight) / 2)[1] - lastRight;
  const lastFitted = isFittedHeight(last, project);
  const sameAlcove = !segment || inSegment.length > 0; // nowy korpus stanie przy `last`
  if (sameAlcove && free >= MIN_FREE_FOR_NEW) {
    const placedCab = { ...template, x: lastRight, width: free };
    const next = { ...project, furniture: [...project.furniture, placedCab] };
    const cabinet = adjustHeight(placedCab, next, lastFitted); // dopasowanie do skosu w nowym miejscu
    return {
      project: withTrims({ ...project, furniture: [...project.furniture, cabinet] }, cabinet),
      cabinet,
    };
  }

  // Wnęka pełna, ale za występem ściany (np. po drugiej stronie kominka) jest pusta wnęka — nowy korpus
  // ją wypełnia. Blendy wspólne i blat nie przechodzą przez kominek: korpus dostaje własne (kopie sąsiada).
  const occupied = project.furniture.map((c) => cabinetBounds(c, project));
  const emptySegment = segment
    ? sameAlcove
      ? null // wybrana wnęka ma już korpusy i jest pełna — dzielimy jej rząd
      : segment
    : wallSegments(space).find(([a, b]) => b - a >= MIN_FREE_FOR_NEW && !occupied.some((o) => o.x < b - EPS && o.x + o.width > a + EPS));
  if (emptySegment) {
    const [a, b] = emptySegment;
    const placedCab = { ...template, x: a, width: b - a };
    const next = { ...project, furniture: [...project.furniture, placedCab] };
    const cabinet = adjustHeight(placedCab, next, lastFitted);
    const copies = project.trims
      .filter((t) => t.cabinetIds.includes(last.id))
      .map((t) => {
        const count = project.trims.filter((x) => x.type === t.type).length;
        return {
          ...structuredClone(t),
          id: newId(),
          name: `${TRIM_TYPES[t.type].label} ${count + 1}`,
          cabinetIds: [cabinet.id],
          // blat: bez otworów (zlew, płyta grzewcza są w blacie sąsiada) i bez ręcznego położenia / długości
          ...(t.type === 'countertop' ? { holes: [], x: null, length: null } : {}),
        };
      });
    return { project: { ...project, furniture: [...project.furniture, cabinet], trims: [...project.trims, ...copies] }, cabinet };
  }

  // Brak miejsca — dzielimy rząd na nowo. Nowy korpus staje na prawym końcu i przejmuje
  // prawą blendę / panel sąsiada (ta zostaje przy ścianie).
  const row = rowOf(last.id, project);
  const extent = rowExtent(project, row);
  const shares = Object.fromEntries(row.map((id) => [id, byId(project, id).width]));
  const cabinet = {
    ...template,
    x: lastRight,
    width: last.width,
    sideBlends: { left: { ...base.sideBlends.left }, right: { ...last.sideBlends.right } },
  };
  shares[cabinet.id] = row.reduce((s, id) => s + shares[id], 0) / row.length;
  const lastWithout = { ...last, sideBlends: { ...last.sideBlends, right: { ...base.sideBlends.right } } };
  let next = {
    ...project,
    furniture: [...project.furniture.map((c) => (c.id === last.id ? lastWithout : c)), cabinet],
  };
  // Które korpusy mają wysokość automatyczną — sprawdzamy przed zmianą; nowy jak sąsiad.
  const fitted = Object.fromEntries(row.map((id) => [id, isFittedHeight(byId(project, id), project)]));
  fitted[cabinet.id] = lastFitted;
  next = distributeRow(withTrims(next, cabinet), [...row, cabinet.id], extent, shares, fitted);
  if (next) return { project: next, cabinet: byId(next, cabinet.id) };

  // Korpusy byłyby za wąskie — zwykły korpus w lewym narożniku (użytkownik ustawi go sam).
  return { project: { ...project, furniture: [...project.furniture, base] }, cabinet: base };
}

// --- nowy korpus przeciągnięty do widoku 3D („+ Korpus” → upuszczenie na podłodze) ---
// Korpus staje w wolnym miejscu pod kursorem (at.x — środek, mm od lewej ściany) i NIE zmienia innych korpusów:
// szerokość domyślna (albo cała luka, gdy jest węższa), dosunięty do ściany / sąsiada, gdy jest blisko.
// Wygląda jak najbliższy korpus (wysokość, głębokość, nóżki, materiały); stojąc tuż przy sąsiedzie — wchodzi
// w jego blendy wspólne (blat, blenda dolna / górna). → { cabinet, gap: [od, do], touching } albo null (brak miejsca).
const DROP_MIN = 150; // najwęższa luka, w której staje nowy korpus
const DROP_SNAP = 200; // dosunięcie do ściany / sąsiada, gdy bliżej niż tyle (lub dokładnie tyle)
// at.wall — kursor na ścianie: korpus WISZĄCY (at.y — wysokość kursora = środek szafki; wyrównanie do innych
// szafek wiszących w pobliżu), wygląda jak najbliższa szafka wisząca (albo domyślna: 720 × 320 mm).
const WALL_CAB = { height: 720, depth: 320 };
const WALL_Y_SNAP = 120;
export function cabinetDropSpot(project, at) {
  const { space } = project;
  const base = createCabinet(project);
  const dist = (c) => {
    const b = cabinetBounds(c, project);
    return at.x < b.x ? b.x - at.x : at.x > b.x + b.width ? at.x - b.x - b.width : 0;
  };
  const wall = !!at.wall;
  // wzór: najbliższy korpus tego samego rodzaju (wiszący / stojący)
  const sameKind = project.furniture.filter((c) => (c.mount === 'wall') === wall);
  const near = sameKind.length ? sameKind.reduce((a, c) => (dist(c) < dist(a) ? c : a)) : null;
  if (wall && !near) {
    // pierwsza szafka wisząca: domyślne wymiary, bez nóżek, plecy cofnięte; środek na wysokości kursora
    const h = Math.min(WALL_CAB.height, space.height);
    const y = Math.round(Math.max(0, Math.min(space.height - h, (at.y ?? 1760) - h / 2)));
    return placeIn(project, at, { ...base, mount: 'wall', backSetback: DEFAULT_BACK_SETBACK, legs: { ...base.legs, enabled: false }, height: h, depth: Math.min(WALL_CAB.depth, base.depth), y }, null);
  }
  const template = near
    ? {
        ...base,
        y: near.y,
        z: near.z,
        height: near.height,
        depth: near.depth,
        backGap: near.backGap,
        legs: { ...near.legs },
        materialId: near.materialId,
        blendMaterialId: near.blendMaterialId,
        backType: near.backType,
        bottomJoint: near.bottomJoint,
        topJoint: near.topJoint,
        topType: near.topType,
        railWidth: near.railWidth,
      }
    : base;
  if (wall) {
    // wiszący: wysokość z kursora (środek szafki), wyrównanie do szafek wiszących w pobliżu
    template.mount = 'wall';
    template.backSetback = near.backSetback ?? DEFAULT_BACK_SETBACK;
    template.legs = { ...template.legs, enabled: false };
    let y = (at.y ?? near.y + near.height / 2) - template.height / 2;
    const ys = sameKind.map((c) => c.y);
    const snap = ys.reduce((b, v) => (Math.abs(v - y) < Math.abs(b - y) ? v : b), Infinity);
    if (Math.abs(snap - y) <= WALL_Y_SNAP) y = snap;
    template.y = Math.round(Math.max(0, Math.min(space.height - template.height, y)));
  }
  return placeIn(project, at, template, near);
}

// Ustawia wzór korpusu w wolnej luce pod kursorem (at.x) — wspólne dla stojących i wiszących.
function placeIn(project, at, template, near) {
  const { space } = project;
  const base = template;
  // zajęte odcinki na wysokości nowego korpusu (inne meble z blendami, przeszkody we wnęce wyznacza segmentAt)
  const y0 = template.y;
  const y1 = template.y + (template.legs?.enabled ? template.legs.height : 0) + template.height;
  const [segA, segB] = segmentAt(space, at.x, [y0, y1]);
  const busy = project.furniture
    .map((c) => cabinetBounds(c, project))
    .filter((b) => b.y < y1 - EPS && b.y + b.height > y0 + EPS && b.x < segB - EPS && b.x + b.width > segA + EPS)
    .map((b) => [Math.max(segA, b.x), Math.min(segB, b.x + b.width)])
    .sort((p, q) => p[0] - q[0]);
  // wolne luki we wnęce
  const gaps = [];
  let cur = segA;
  for (const [a, b] of busy) {
    if (a - cur > EPS) gaps.push([cur, a]);
    cur = Math.max(cur, b);
  }
  if (segB - cur > EPS) gaps.push([cur, segB]);
  const usable = gaps.filter(([a, b]) => b - a >= DROP_MIN);
  if (!usable.length) return null;
  // luka pod kursorem albo najbliższa
  const gd = ([a, b]) => (at.x < a ? a - at.x : at.x > b ? at.x - b : 0);
  const gap = usable.reduce((best, g) => (gd(g) < gd(best) ? g : best));
  const [gl, gr] = gap;
  let w = Math.min(base.width, gr - gl);
  if (gr - gl - w < DROP_MIN) w = gr - gl; // zostałaby za wąska szczelina — korpus wypełnia lukę
  let x = Math.min(gr - w, Math.max(gl, at.x - w / 2));
  if (x - gl <= DROP_SNAP) x = gl;
  else if (gr - (x + w) <= DROP_SNAP) x = gr - w;
  x = Math.round(x);
  w = Math.round(Math.min(w, gr - x));
  const placed = { ...template, x, width: w };
  const next = { ...project, furniture: [...project.furniture, placed] };
  // wiszący — wysokość ze wzoru (tylko zmniejszona, gdy się nie mieści); stojący — jak najbliższy albo domyślna
  const cabinet =
    template.mount === 'wall'
      ? adjustHeight(placed, next, false)
      : near
        ? adjustHeight(placed, next, isFittedHeight(near, project))
        : { ...placed, height: fittedHeight(placed, next) };
  // sąsiad, przy którym korpus stoi (do blend wspólnych)
  const touching =
    project.furniture.find((c) => {
      const b = cabinetBounds(c, project);
      return b.y < y1 - EPS && b.y + b.height > y0 + EPS && (Math.abs(b.x + b.width - x) < 1 || Math.abs(b.x - (x + w)) < 1);
    }) ?? null;
  return { cabinet, gap, touching };
}

// Dodaje korpus w miejscu z cabinetDropSpot. → { project, cabinet } albo null.
export function addCabinetAt(project, at) {
  const spot = cabinetDropSpot(project, at);
  if (!spot) return null;
  const { cabinet, touching } = spot;
  const trims = touching ? project.trims.map((t) => (t.cabinetIds.includes(touching.id) ? { ...t, cabinetIds: [...t.cabinetIds, cabinet.id] } : t)) : project.trims;
  return { project: { ...project, furniture: [...project.furniture, cabinet], trims }, cabinet };
}

// Dodanie kliknięciem „+ Korpus” bez wskazania miejsca: tak jak addCabinetToLayout, ale BEZ dzielenia rzędu
// (gotowe korpusy nie zmieniają wymiarów). → { project, cabinet } albo null, gdy nie ma wolnego miejsca.
export function addCabinetNoResize(project, opts = {}) {
  if (!project.furniture.length) return addCabinetToLayout(project, opts);
  const res = addCabinetToLayout(project, opts);
  // addCabinetToLayout podzielił rząd (zmienił inne korpusy) albo postawił korpus w narożniku — nie bierzemy tego
  const changed = project.furniture.some((c) => {
    const n = res.project.furniture.find((x) => x.id === c.id);
    return !n || n.width !== c.width || n.x !== c.x || n.height !== c.height;
  });
  if (changed) return null;
  const b = cabinetBounds(res.cabinet, res.project);
  const overlaps = project.furniture.some((c) => {
    const o = cabinetBounds(c, project);
    return o.x < b.x + b.width - EPS && b.x < o.x + o.width - EPS && o.y < b.y + b.height - EPS && b.y < o.y + o.height - EPS && o.z < b.z + b.depth - EPS && b.z < o.z + o.depth - EPS;
  });
  return overlaps ? null : res;
}

// Zmiana korpusu, po której korpus z wysokością automatyczną dopasowuje się na nowo do miejsca
// (np. włączenie / wyłączenie skośnej góry albo zmiana luzu do skosu).
export function updateCabinetRefit(project, cabinetId, fn) {
  const before = byId(project, cabinetId);
  const fitted = isFittedHeight(before, project);
  const changed = fn(before);
  const next = { ...project, furniture: project.furniture.map((c) => (c.id === cabinetId ? changed : c)) };
  const refit = adjustHeight(changed, next, fitted);
  return { ...next, furniture: next.furniture.map((c) => (c.id === cabinetId ? refit : c)) };
}

// Dodanie albo usunięcie nóżek (enabled; przy dodaniu — o wysokości legHeight) w korpusach `cabinetIds`.
// mode: 'shift' — korpus zostaje, cała zabudowa jest wyższa / niższa o nóżki (o ile mieści się pod
//                 sufitem — inaczej korpus zniża się tyle, ile trzeba),
//       'keep'  — zabudowa zachowuje wysokość: korpus jest niższy / wyższy o wysokość nóżek.
// Przy dodaniu wybór zapamiętujemy (legs.mode). Przy usuwaniu korpus z zapamiętanym wyborem
// używa go (wraca do stanu sprzed dodania nóżek); `mode` dotyczy tylko korpusów bez zapamiętanego wyboru.
export function setLegs(project, cabinetIds, enabled, legHeight, mode) {
  const ids = new Set(cabinetIds);
  let next = project;
  for (const c of project.furniture) {
    if (!ids.has(c.id)) continue;
    const oldLegs = c.legs?.enabled ? c.legs.height : 0;
    const { mode: remembered, ...rest } = c.legs ?? {};
    const cabMode = !enabled && c.legs?.enabled && remembered ? remembered : (mode ?? 'keep');
    const legs = enabled ? { ...rest, enabled: true, height: legHeight, mode: cabMode } : { ...rest, enabled: false };
    const changed = { ...c, legs };
    const delta = (enabled ? legHeight : 0) - oldLegs;
    const wanted = cabMode === 'keep' ? c.height - delta : c.height;
    const height = Math.max(CABINET_LIMITS.sizeMin, Math.min(wanted, availableHeight(changed, next)));
    next = { ...next, furniture: next.furniture.map((x) => (x.id === c.id ? { ...changed, height } : x)) };
  }
  return next;
}

// Zmiana luzu do sufitu korpusu: luz uwzględniamy tylko wtedy, gdy jest taka potrzeba.
// Korpus, który sięga sufitu / skosu, dalej do niego dochodzi (z nowym luzem). Niższy korpus
// zostaje, jaki jest — zmniejsza się tylko wtedy, gdy z nowym luzem przestałby się mieścić
// (np. korpus 2400 mm w pokoju 2500 mm ma już 100 mm luzu — wpisanie 10 mm go nie zmienia).
export function updateCabinetCeilingGap(project, cabinetId, fn) {
  const before = byId(project, cabinetId);
  const atTop = before.height >= availableHeight(before, project) - 1;
  const changed = fn(before);
  const next = { ...project, furniture: project.furniture.map((c) => (c.id === cabinetId ? changed : c)) };
  const available = availableHeight(changed, next);
  const height = atTop ? available : Math.min(changed.height, available);
  return { ...next, furniture: next.furniture.map((c) => (c.id === cabinetId ? { ...changed, height } : c)) };
}

// Zmiana przestrzeni (np. skosu: luz, ścianka kolankowa, długość, strona; dodanie / usunięcie skosu):
// korpusy z wysokością automatyczną dopasowują się do nowego kształtu. Pozostałych nie zmieniamy
// (żeby chwilowe wartości podczas wpisywania nie zmniejszały ich na stałe).
export function updateSpaceRefit(project, fn) {
  // id → rodzaj wysokości automatycznej ('max' — do sufitu / skosu, 'cap' — domyślna)
  const fitted = new Map(project.furniture.map((c) => [c.id, isFittedHeight(c, project)]).filter(([, f]) => f));
  const next = { ...project, space: anchorHoods(fn(project.space)) }; // (wypusty od sufitu zostają przy suficie)
  return {
    ...next,
    furniture: next.furniture.map((c) => (fitted.has(c.id) ? adjustHeight(c, next, fitted.get(c.id)) : c)),
  };
}

// Zmiana szerokości przestrzeni (pole „Szerokość”, przesunięcie ściany w 3D): rząd korpusów, który przed zmianą
// dochodził do przesuwanej ściany i był „pełny” (z drugiej strony też do ściany albo do innego elementu),
// po zmianie znów ją wypełnia — korpusy poszerzają się / zwężają proporcjonalnie (blendy i panele boczne
// zachowują wymiary), a wysokości automatyczne dopasowują się na nowo. Rzędy stojące swobodnie zostają, jakie są.
// before — projekt przed zmianą, after — po zmianie; dx — o ile przesunęły się w modelu współrzędne X
// (lewa ściana jest początkiem układu: jej przesunięcie przesuwa wszystko inne o dx).
export function refillRows(before, after, dx = 0) {
  if (Math.abs(before.space.width - after.space.width) < EPS) return after;
  const done = new Set();
  let next = after;
  for (const c of before.furniture) {
    if (done.has(c.id)) continue;
    const row = rowOf(c.id, before);
    row.forEach((id) => done.add(id));
    if (!row.every((id) => byId(after, id))) continue;
    // zasięg rzędu: korpusy z wystającymi elementami (skośny bok bywa węższy niż korpus — wtedy sam korpus)
    const [L, R] = rowReach(before, row);
    const [wallL, wallR] = rowWalls(before, row);
    const others = blockersAround(before, row);
    const leftWall = L <= wallL + EPS;
    const rightWall = R >= wallR - EPS;
    const leftShut = leftWall || others.some((o) => Math.abs(o.x + o.width - L) <= EPS);
    const rightShut = rightWall || others.some((o) => Math.abs(o.x - R) <= EPS);
    const [newWallL, newWallR] = rowWalls(after, row);
    let target;
    if (leftShut && rightShut && (leftWall || rightWall)) {
      // pełny rząd przy ścianie — wypełnia nową szerokość
      target = [leftWall ? newWallL : L + dx, rightWall ? newWallR : R + dx];
    } else {
      // rząd stojący swobodnie albo między elementami: zmienia się tylko, gdy mieścił się między ścianami,
      // a po zmianie wystawałby za ścianę — wtedy zwęża się do ściany (proporcjonalnie)
      const inside = L >= wallL - EPS && R <= wallR + EPS;
      const [l1, r1] = [L + dx, R + dx];
      if (!inside || (l1 >= newWallL - EPS && r1 <= newWallR + EPS)) continue;
      target = [Math.max(l1, newWallL), Math.min(r1, newWallR)];
    }
    if (target[1] - target[0] < CABINET_LIMITS.sizeMin) continue;
    const shares = Object.fromEntries(row.map((id) => [id, byId(before, id).width]));
    const fitted = Object.fromEntries(row.map((id) => [id, isFittedHeight(byId(before, id), before)]));
    next = distributeRow(next, row, target, shares, fitted) ?? next;
  }
  return next;
}

// Zmiana głębokości przestrzeni (pole „Głębokość”, przesunięcie tylnej ściany w 3D):
//  - korpus dopasowany na całą głębokość (tył przy tylnej ścianie, front przy przodzie przestrzeni) znów ją wypełnia,
//  - korpus dosunięty tylko do tylnej ściany jedzie razem z nią (zachowuje głębokość),
//  - pozostałe zostają, jakie są.
// Tylna ściana i przód — z kształtu podłogi na szerokości korpusu (skośne ściany boczne jak proste).
// before / after — projekt przed i po zmianie; dz — o ile przesunęły się w modelu współrzędne Z (tylna ściana
// jest początkiem układu: jej przesunięcie przesuwa wszystko inne o dz).
export function refillDepth(before, after, dz = 0) {
  if (Math.abs(before.space.depth - after.space.depth) < EPS) return after;
  const limits = (project, c) => {
    const { space } = project;
    if (!space.outline) return [0, space.depth];
    const shape = c.wallFit?.enabled === false ? space : { ...space, outline: straightenSlantedSides(space) };
    const back = backLimit(shape, c.x, c.x + c.width);
    return [back, frontLimit(shape, c.x, c.x + c.width, back)];
  };
  let next = after;
  for (const c of before.furniture) {
    const now = byId(next, c.id);
    if (!now) continue;
    const b = cabinetBounds(c, before);
    const gap = c.backGap ?? 0;
    const extraFront = Math.max(0, b.z + b.depth - (c.z + c.depth));
    const [back0, front0] = limits(before, c);
    const [back1, front1] = limits(next, now);
    const TOUCH = 2; // (mm — korpus „przy ścianie” mimo drobnej różnicy, np. po przyciągnięciu)
    const atBack = Math.abs(c.z - gap - back0) <= TOUCH;
    const atFront = Math.abs(c.z + c.depth + extraFront - front0) <= TOUCH;
    const inside = c.z + c.depth + extraFront <= front0 + TOUCH; // przed zmianą mieścił się do przodu
    const behind = now.z < back1 + gap - EPS; // po zmianie wystawałby za tylną ścianę
    if (!atBack && !behind) continue;
    const z = back1 + gap;
    // na całą głębokość — wypełnia nową; mieścił się, a teraz wystawałby z przodu — skraca się do przodu
    const fill = atFront || (inside && z + c.depth + extraFront > front1 + EPS);
    const depth = fill ? Math.max(CABINET_LIMITS.sizeMin, Math.floor(front1 - z - extraFront)) : c.depth;
    if (Math.abs(now.z - z) < 0.01 && now.depth === depth) continue;
    const fitted = isFittedHeight(c, before);
    const moved = { ...next, furniture: next.furniture.map((x) => (x.id === c.id ? { ...x, z, depth } : x)) };
    next = { ...moved, furniture: moved.furniture.map((x) => (x.id === c.id ? adjustHeight(x, moved, fitted) : x)) };
  }
  return next;
}

// Lewa i prawa krawędź rzędu: korpusy razem z wystającymi elementami (blendy, panele).
function rowReach(project, ids) {
  const parts = ids.map((id) => {
    const c = byId(project, id);
    const b = cabinetBounds(c, project);
    return [Math.min(c.x, b.x), Math.max(c.x + c.width, b.x + b.width)];
  });
  return [Math.min(...parts.map((p) => p[0])), Math.max(...parts.map((p) => p[1]))];
}

// Ściany po lewej i prawej stronie rzędu na jego głębokości — prostokąt albo kształt podłogi (skośne ściany boczne
// liczone jak proste: korpus dostaje przy nich skośny bok).
function rowWalls(project, ids) {
  const { space } = project;
  if (!space.outline) return [0, space.width];
  const cabs = ids.map((id) => byId(project, id));
  const z0 = Math.max(0, Math.min(...cabs.map((c) => c.z)));
  const z1 = Math.min(space.depth, Math.max(...cabs.map((c) => c.z + c.depth)));
  const shape = cabs.some((c) => c.wallFit?.enabled === false) ? space : { ...space, outline: straightenSlantedSides(space) };
  const [l, r] = freeWidth(shape, z0, z1, 0, space.width);
  return r > l ? [l, r] : [0, space.width];
}

// Przesunięcie rzędu w bok tak, żeby po zmianie mieścił się między ścianami i sąsiednimi elementami
// (granice — sprzed zmiany). Zwraca projekt z przesuniętym rzędem albo null, gdy się nie da.
function shiftRowIntoSpace(before, next, row) {
  const [oldLeft, oldRight] = rowExtent(before, row);
  const others = blockersAround(before, row);
  const leftLimit = Math.max(0, ...others.filter((o) => o.x + o.width <= oldLeft + EPS).map((o) => o.x + o.width));
  const rightLimit = Math.min(before.space.width, ...others.filter((o) => o.x >= oldRight - EPS).map((o) => o.x));
  const [left, right] = rowExtent(next, row);
  if (right - left > rightLimit - leftLimit + EPS) return null; // nie mieści się nawet po przesunięciu
  const shift = left < leftLimit ? leftLimit - left : right > rightLimit ? rightLimit - right : 0;
  if (!shift) return null;
  const ids = new Set(row);
  const shifted = { ...next, furniture: next.furniture.map((c) => (ids.has(c.id) ? { ...c, x: c.x + shift } : c)) };
  return rowCollides(shifted, row) ? null : shifted;
}

// Zmiana korpusu, która może zmienić jego szerokość z blendami (blenda / panel boczny).
// Jeśli po zmianie korpusy nachodzą na siebie / wychodzą poza wnękę (albo — przy fill — rząd był pełny) —
// korpusy rzędu zwężają się (lub poszerzają) proporcjonalnie, a rząd zajmuje to samo miejsce co przed zmianą.
// fill: false — korpusy nie poszerzają się same, gdy zwolni się miejsce (np. po usunięciu blendy bocznej);
// zmieniają się tylko wtedy, gdy inaczej by się nie zmieściły.
export function updateCabinetKeepingRow(project, cabinetId, fn, { fill = true } = {}) {
  const row = rowOf(cabinetId, project);
  const extent = rowExtent(project, row);
  const wasFull = fill && rowIsFull(project, row);
  const next = { ...project, furniture: project.furniture.map((c) => (c.id === cabinetId ? fn(c) : c)) };
  if (!wasFull && !rowCollides(next, row)) return next;
  // Najpierw próbujemy przesunąć cały rząd w wolne miejsce (korpusy zachowują szerokość), np. panel
  // dodany przy ścianie — rząd odsuwa się od niej, jeśli z drugiej strony jest miejsce.
  if (!wasFull) {
    const shifted = shiftRowIntoSpace(project, next, row);
    if (shifted) return shifted;
  }
  const shares = Object.fromEntries(row.map((id) => [id, byId(project, id).width]));
  const fitted = Object.fromEntries(row.map((id) => [id, isFittedHeight(byId(project, id), project)]));
  return distributeRow(next, row, extent, shares, fitted) ?? next;
}
