export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function numberField(label, key, value, { min, max, step = 1, unit, small } = {}) {
  return `
    <label class="field${small ? ' small' : ''}">
      <span>${label}${unit ? ` <small>${unit}</small>` : ''}</span>
      <input type="number" step="${step}" ${min != null ? `min="${min}"` : ''} ${max != null ? `max="${max}"` : ''}
        data-f="${key}" value="${value}" />
    </label>`;
}

// Odczyt pola liczbowego z walidacją min/max. Zwraca undefined, gdy wartości nie należy zapisywać
// (puste pole w trakcie pisania albo wartość poza zakresem — wtedy pole dostaje klasę .invalid).
export function readNumberInput(input) {
  if (input.value.trim() === '') return undefined;
  const value = Number(input.value);
  const tooLow = input.min !== '' && value < Number(input.min);
  const tooHigh = input.max !== '' && value > Number(input.max);
  if (!Number.isFinite(value) || tooLow || tooHigh) {
    input.classList.add('invalid');
    return undefined;
  }
  input.classList.remove('invalid');
  return value;
}

// Puste pole, które dopuszcza 0 (zapas, odstęp, przesunięcie…), po opuszczeniu oznacza 0 —
// zapisujemy je tak, jakby użytkownik wpisał 0. Zwraca true, jeśli tak się stało.
// (Pola, które muszą być większe od zera, wracają do ostatniej poprawnej wartości.)
export function commitEmptyAsZero(input) {
  if (input.value.trim() !== '' || input.min === '' || Number(input.min) > 0) return false;
  input.value = '0';
  input.classList.remove('invalid');
  input.dispatchEvent(new input.ownerDocument.defaultView.Event('input', { bubbles: true }));
  return true;
}

export function setIfNotFocused(input, value) {
  if (input && document.activeElement !== input) input.value = value;
}

export function round1(v) {
  return Math.round(v * 10) / 10;
}

// Przewija element do widoku tylko w jego najbliższym przewijanym kontenerze (okienko, sekcja) — nigdy całej strony
// (pod edytorem jest opis programu, a przewinięcie strony chowało górny pasek). Element w ukrytym panelu — nic.
export function scrollIntoPanel(el, { block = 'nearest', behavior = 'smooth' } = {}) {
  if (!el) return;
  let box = el.parentElement;
  while (box && box !== document.body && box !== document.documentElement) {
    const oy = getComputedStyle(box).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && box.scrollHeight > box.clientHeight + 1 && box.clientHeight > 0) break;
    box = box.parentElement;
  }
  if (!box || box === document.body || box === document.documentElement) return;
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  if (!r.height && !r.width) return; // niewidoczny
  let delta = 0;
  if (block === 'start') delta = r.top - b.top;
  else if (r.top < b.top) delta = r.top - b.top;
  else if (r.bottom > b.bottom) delta = Math.min(r.bottom - b.bottom, r.top - b.top);
  if (Math.abs(delta) > 0.5) box.scrollBy({ top: delta, behavior });
}

// Ikona kosza (przycisk usuwania w nagłówku karty) — SVG w kolorze tekstu przycisku (emoji 🗑 Windows rysuje zawsze
// na szaro, nie da się go pokolorować).
export const ICON_TRASH = '<svg class="ico-trash" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
