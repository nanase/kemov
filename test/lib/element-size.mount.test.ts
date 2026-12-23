import { mount } from '@vue/test-utils';
import { defineComponent, h, ref } from 'vue';

import { useElementSize } from '@/lib/useElementSize';

const observed = new Set<Element>();
let resize = () => {};
let clientWidth = 320;

beforeEach(() => {
  observed.clear();
  clientWidth = 320;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private own: Element[] = [];
      constructor(read: () => void) {
        resize = read;
      }
      observe(element: Element) {
        this.own.push(element);
        observed.add(element);
      }
      disconnect() {
        this.own.forEach((element) => observed.delete(element));
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => clientWidth);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// The distribution panel's chart is only there while there is something to draw,
// so the element is another one each time it comes back.
test('follows an element that comes after the mount, goes, and comes back', async () => {
  const shown = ref(false);
  let size: ReturnType<typeof useElementSize> | undefined;
  const wrapper = mount(
    defineComponent(() => {
      const element = ref<HTMLElement | null>(null);

      size = useElementSize(element);

      return () => (shown.value ? h('div', { ref: element }) : h('p'));
    }),
  );

  expect(size?.width.value).toBe(0);

  for (let round = 0; round < 2; round += 1) {
    shown.value = true;
    await wrapper.vm.$nextTick();
    expect(size?.width.value).toBe(320);
    expect([...observed]).toEqual([wrapper.element]);

    shown.value = false;
    await wrapper.vm.$nextTick();
    expect(size?.width.value).toBe(0);
    expect(observed.size).toBe(0);
  }

  shown.value = true;
  await wrapper.vm.$nextTick();
  wrapper.unmount();
  expect(observed.size).toBe(0);
});

test('keeps the size of an element that is hidden for a while', async () => {
  let size: ReturnType<typeof useElementSize> | undefined;
  const wrapper = mount(
    defineComponent(() => {
      const element = ref<HTMLElement | null>(null);

      size = useElementSize(element);

      return () => h('div', { ref: element });
    }),
  );

  await wrapper.vm.$nextTick();
  clientWidth = 0;
  resize();
  expect(size?.width.value).toBe(320);

  clientWidth = 500;
  resize();
  expect(size?.width.value).toBe(500);
  wrapper.unmount();
});
