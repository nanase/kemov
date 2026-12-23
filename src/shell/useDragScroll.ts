import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue';
import { zoomOf } from './textSize';

/**
 * Horizontal scrolling for a row that does not fit: SiteNav's band of links,
 * the announcements and the members to choose from.
 *
 * Touch and pen are left to the browser's own scrolling. A mouse has no such
 * gesture, so a press followed by a horizontal move drags the band. A press
 * released without moving past the threshold stays an ordinary click.
 */

/** How far a mouse must move, in px, before a press becomes a drag. */
export const DRAG_THRESHOLD = 5;

/** The width, in px, of the fade over an edge the band continues past. */
export const EDGE_FADE = 28;

/**
 * Extra room, in px, the first render leaves past the fade when it scrolls
 * the current page into view, so the item does not sit flush against it.
 */
const INITIAL_REVEAL_MARGIN = 8;

/** What marks the item a row is on: the page being read, or the one chosen from it. */
const CURRENT = '[aria-current="page"], [aria-pressed="true"]';

export function passesDragThreshold(dx: number): boolean {
  return Math.abs(dx) > DRAG_THRESHOLD;
}

/** The scroll position a drag that started at `startLeft` has reached after moving `dx`. */
export function draggedScrollLeft(startLeft: number, dx: number): number {
  return startLeft - dx;
}

export interface ScrollMetrics {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

export function overflows({ scrollWidth, clientWidth }: ScrollMetrics): boolean {
  return scrollWidth > clientWidth;
}

/**
 * Which edges the band continues past. The 1px tolerance absorbs the
 * fractional scroll positions browsers report at either end.
 */
export function edgeFades({ scrollLeft, scrollWidth, clientWidth }: ScrollMetrics): { left: boolean; right: boolean } {
  return {
    left: scrollLeft > 1,
    right: scrollWidth - clientWidth - scrollLeft > 1,
  };
}

export interface Span {
  left: number;
  right: number;
}

/**
 * The scroll position that brings `item` clear of the band's edges by
 * `inset`, or `scrollLeft` unchanged if it already is. Both spans are in the
 * same coordinates, such as those of getBoundingClientRect.
 */
export function revealScrollLeft(item: Span, view: Span, scrollLeft: number, inset: number): number {
  if (item.left < view.left + inset) return scrollLeft - (view.left + inset - item.left);
  if (item.right > view.right - inset) return scrollLeft + (item.right - (view.right - inset));
  return scrollLeft;
}

function spanOf(element: Element): Span {
  const { left, right } = element.getBoundingClientRect();
  return { left, right };
}

export function useDragScroll(scroller: Ref<HTMLElement | null>) {
  const fadeLeft = ref(false);
  const fadeRight = ref(false);
  const dragging = ref(false);

  let drag: { pointerId: number; x: number; startLeft: number; moving: boolean } | null = null;
  let swallowClick = false;
  let resizeObserver: ResizeObserver | undefined;
  let contentObserver: MutationObserver | undefined;

  function updateFades() {
    const el = scroller.value;
    if (!el) return;
    const fades = edgeFades(el);
    fadeLeft.value = fades.left;
    fadeRight.value = fades.right;
  }

  function reveal(item: Element, inset: number) {
    const el = scroller.value;
    if (!el) return;
    // The spans are in the viewport's pixels and scrollLeft is in the band's
    // own, which differ by the reader's text size (./textSize.ts).
    const zoom = zoomOf(el);
    el.scrollLeft = revealScrollLeft(spanOf(item), spanOf(el), el.scrollLeft * zoom, inset * zoom) / zoom;
  }

  /** Scrolls the item marked as the current one into view from the start of the band. */
  function revealCurrent() {
    const el = scroller.value;
    if (!el) return;
    el.scrollLeft = 0;
    const current = el.querySelector(CURRENT);
    if (current && overflows(el)) reveal(current, EDGE_FADE + INITIAL_REVEAL_MARGIN);
    updateFades();
  }

  /** Scrolls `item` clear of the faded edges, if the row is long enough to have them. */
  function revealItem(item: Element) {
    const el = scroller.value;
    if (el && overflows(el)) reveal(item, EDGE_FADE);
  }

  function onPointerDown(event: PointerEvent) {
    swallowClick = false;
    const el = scroller.value;
    if (!el || event.pointerType !== 'mouse' || event.button !== 0 || !overflows(el)) return;
    drag = { pointerId: event.pointerId, x: event.clientX, startLeft: el.scrollLeft, moving: false };
  }

  function onPointerMove(event: PointerEvent) {
    const el = scroller.value;
    if (!el || !drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.x;
    if (!drag.moving) {
      if (!passesDragThreshold(dx)) return;
      drag.moving = true;
      dragging.value = true;
      el.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    el.scrollLeft = draggedScrollLeft(drag.startLeft, dx / zoomOf(el));
  }

  function onPointerEnd(event: PointerEvent) {
    const el = scroller.value;
    if (!el || !drag || event.pointerId !== drag.pointerId) return;
    if (drag.moving) {
      swallowClick = true;
      dragging.value = false;
      if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    }
    drag = null;
  }

  // Registered for the capture phase so the click a drag ends with is dropped
  // before it reaches a link. A click from the keyboard (detail 0) did not
  // come from that drag and goes through.
  function onClick(event: MouseEvent) {
    if (!swallowClick) return;
    swallowClick = false;
    if (event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
  }

  function onDragStart(event: DragEvent) {
    event.preventDefault();
  }

  function onFocusIn(event: FocusEvent) {
    const item = (event.target as Element | null)?.closest('a, button');
    // Not on a press: the item would move from under the pointer before the click.
    if (item?.matches(':focus-visible')) reveal(item, EDGE_FADE);
  }

  onMounted(() => {
    const el = scroller.value;
    if (!el) return;
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerEnd);
    el.addEventListener('pointercancel', onPointerEnd);
    el.addEventListener('click', onClick, true);
    el.addEventListener('dragstart', onDragStart);
    el.addEventListener('focusin', onFocusIn);
    el.addEventListener('scroll', updateFades, { passive: true });

    revealCurrent();
    let revealedLeft = el.scrollLeft;
    let shown = el.clientWidth > 0;

    // A row the page leaves out at this width has nowhere to scroll to until it
    // comes back, as SiteNav's links do when a phone is turned on its side.
    resizeObserver = new ResizeObserver(() => {
      const before = shown;

      shown = el.clientWidth > 0;
      if (!shown || before) return updateFades();
      revealCurrent();
      revealedLeft = el.scrollLeft;
    });
    resizeObserver.observe(el);

    // Reveals again after what is in the row changed its width, unless the
    // reader has already moved the row.
    const revealAgain = () => {
      if (scroller.value !== el) return;
      if (el.scrollLeft !== revealedLeft) return updateFades();
      revealCurrent();
      revealedLeft = el.scrollLeft;
    };

    // Murecho arrives after the first render and widens the links. What a
    // page fetches arrives later still, and does not resize the row itself.
    document.fonts?.ready.then(revealAgain);
    contentObserver = new MutationObserver(revealAgain);
    contentObserver.observe(el, { childList: true, characterData: true, subtree: true });
  });

  onBeforeUnmount(() => {
    const el = scroller.value;
    resizeObserver?.disconnect();
    contentObserver?.disconnect();
    if (!el) return;
    el.removeEventListener('pointerdown', onPointerDown);
    el.removeEventListener('pointermove', onPointerMove);
    el.removeEventListener('pointerup', onPointerEnd);
    el.removeEventListener('pointercancel', onPointerEnd);
    el.removeEventListener('click', onClick, true);
    el.removeEventListener('dragstart', onDragStart);
    el.removeEventListener('focusin', onFocusIn);
    el.removeEventListener('scroll', updateFades);
  });

  return { fadeLeft, fadeRight, dragging, revealItem };
}
