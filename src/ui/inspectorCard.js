import { t } from '../i18n.js';
// Karta zaznaczonego obiektu (korpus, blat, blenda wspólna, występ ściany / okap) pokazywana jako okienko po prawej
// stronie widoku 3D (jak inspektor półki): ta sama karta z panelu po lewej dostaje klasę .in-inspector i jest
// „przypięta” (position: fixed) nad widokiem — wszystkie pola i przyciski działają jak w panelu. W panelu po lewej
// zostają krótkie karty (nazwa, przyciski, podsumowanie).
// Położenie okienka — zmienne CSS ustawiane z prostokąta widoku 3D (initInspectorBox).

export function markInspectorCard(root, selector, id) {
  // ⠿ w nagłówku: w okienku przesuwa okienko, na liście — zmienia kolejność (podpowiedź odpowiednio)
  const gripTitle = (el, inInspector) => {
    const g = el.querySelector(':scope > .item-head [data-drag-card]');
    if (!g) return;
    if (inInspector) {
      g.dataset.listTitle ??= g.title;
      g.title = t('Przeciągnij — przesuń okienko (dwuklik — domyślne miejsce)');
    } else if (g.dataset.listTitle != null) g.title = g.dataset.listTitle;
  };
  root.querySelectorAll('.in-inspector').forEach((el) => {
    if (!id || !el.matches(selector) || el.dataset.id !== id) {
      el.classList.remove('in-inspector');
      gripTitle(el, false);
    }
  });
  if (!id) return null;
  const card = root.querySelector(`${selector}[data-id="${id}"]`);
  if (card) {
    card.classList.add('in-inspector');
    gripTitle(card, true);
    const head = card.querySelector('.item-head');
    if (head && !head.querySelector('[data-insp-close]')) {
      head.insertAdjacentHTML('beforeend', `<button type="button" class="insp-close" data-insp-close title="${t('Zamknij okienko (obiekt zostaje)')}" aria-label="${t('Zamknij okienko')}">✕</button>`);
    }
  }
  return card;
}

// onClose — po kliknięciu ✕ w okienku (main.js: odznaczenie obiektu)
export function initInspectorBox(viewport, onClose) {
  document.addEventListener(
    'click',
    (e) => {
      if (!e.target.closest?.('[data-insp-close]')) return;
      e.stopPropagation();
      onClose?.();
    },
    true,
  );
  // Przesunięcie okienek przez użytkownika (przeciąganie za pasek tytułu) — względem domyślnego miejsca w prawym
  // górnym rogu widoku 3D; zapamiętane w przeglądarce. Okienko korpusu i okienko sekcji / szuflady obok przesuwają
  // się razem (są ustawione względem tych samych zmiennych).
  const OFFSET_KEY = 'inspectorOffset';
  let off = { x: 0, y: 0 };
  try {
    const o = JSON.parse(localStorage.getItem(OFFSET_KEY) ?? 'null');
    if (o && Number.isFinite(o.x) && Number.isFinite(o.y)) off = { x: o.x, y: o.y };
  } catch {}
  const clamp = (v, a, b) => Math.min(Math.max(v, a), Math.max(a, b));
  const set = () => {
    const r = viewport.getBoundingClientRect();
    const s = document.documentElement.style;
    const top = clamp(Math.round(r.top + 52 + off.y), 4, window.innerHeight - 120);
    const right = clamp(Math.round(window.innerWidth - r.right + 12 - off.x), 4, window.innerWidth - 300);
    s.setProperty('--insp-top', `${top}px`);
    s.setProperty('--insp-right', `${right}px`);
    s.setProperty('--insp-h', `${Math.max(200, Math.round(Math.min(window.innerHeight, r.bottom) - top - 14))}px`);
  };
  set();
  window.addEventListener('resize', set);
  window.addEventListener('scroll', set, { passive: true });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(set).observe(viewport);

  // Uchwyty do przeciągania: pasek nazwy okienka korpusu (poza polami i przyciskami), pasek tytułu okienka sekcji
  // (górne 32 px) i nagłówek okienka szuflady. Dwuklik na uchwycie — z powrotem na domyślne miejsce.
  const FIELDS = 'input, select, textarea, button, label, a, [draggable="true"]';
  const handleAt = (e) => {
    const tg = e.target;
    if (!tg?.closest) return null;
    // ⠿ w pasku okienka — przesuwa okienko (na liście w panelu ten sam uchwyt zmienia kolejność kart)
    const grip = tg.closest('.in-inspector > .item-head [data-drag-card]');
    if (grip) return grip;
    if (tg.closest(FIELDS)) return null;
    const head = tg.closest('.in-inspector > .item-head, .drawer-window .dw-head');
    if (head) return head;
    const body = tg.closest('.in-inspector > details.section[open] > .section-body');
    if (body && tg === body && e.clientY - body.getBoundingClientRect().top < 32) return body;
    return null;
  };
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !handleAt(e)) return;
    e.preventDefault();
    const from = { x: e.clientX, y: e.clientY, ox: off.x, oy: off.y };
    document.documentElement.classList.add('insp-moving');
    const move = (ev) => {
      off = { x: from.ox + ev.clientX - from.x, y: from.oy + ev.clientY - from.y };
      set();
    };
    const up = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.documentElement.classList.remove('insp-moving');
      // po przeciągnięciu — bez zwykłego kliknięcia w pasek (np. zwinięcia karty)
      if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) > 3) {
        const stop = (ce) => {
          ce.stopPropagation();
          ce.preventDefault();
        };
        document.addEventListener('click', stop, { capture: true, once: true });
        setTimeout(() => document.removeEventListener('click', stop, true), 0);
      }
      try {
        localStorage.setItem(OFFSET_KEY, JSON.stringify(off));
      } catch {}
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
  // w okienku ⠿ nie zaczyna przeciągania karty na liście (zmiany kolejności) — tylko przesuwa okienko
  document.addEventListener(
    'dragstart',
    (e) => {
      if (e.target?.closest?.('.in-inspector > .item-head [data-drag-card]')) e.preventDefault();
    },
    true,
  );
  document.addEventListener('dblclick', (e) => {
    if (!handleAt(e)) return;
    off = { x: 0, y: 0 };
    set();
    try {
      localStorage.removeItem(OFFSET_KEY);
    } catch {}
  });
}
