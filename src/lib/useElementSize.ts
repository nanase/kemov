import { onScopeDispose, ref, watch, type Ref } from 'vue';

/**
 * How large an element is drawn, in its own CSS pixels.
 *
 * A chart that is drawn at the size it is shown at keeps its text and its
 * round corners as they are, where one stretched to fit would squash both.
 * Zero while the element is not on the page, and read again when another
 * takes its place, as one behind a `v-if` does. The element must not take its size
 * from what is drawn with this, or the two would chase each other.
 */
export function useElementSize(element: Ref<HTMLElement | null>): { width: Ref<number>; height: Ref<number> } {
  const width = ref(0);
  const height = ref(0);
  let observer: ResizeObserver | undefined;

  function read() {
    const box = element.value;

    // Hidden, not gone: what was drawn stays as it was, and does not start over
    // when it is shown again.
    if (box !== null && box.clientWidth === 0) return;

    width.value = box?.clientWidth ?? 0;
    height.value = box?.clientHeight ?? 0;
  }

  watch(
    element,
    (now) => {
      observer?.disconnect();
      read();

      if (now === null) return;

      observer = new ResizeObserver(read);
      observer.observe(now);
    },
    { immediate: true, flush: 'post' },
  );

  onScopeDispose(() => observer?.disconnect());

  return { width, height };
}
