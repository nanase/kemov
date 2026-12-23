import { mount, type VueWrapper } from '@vue/test-utils';

import UpdatedAt from '@/shell/UpdatedAt.vue';

/**
 * The date and time behind the age. What is shown by pointing at the badge is
 * left to the stylesheet, so what is tested is the class it goes by.
 */

let wrapper: VueWrapper;

beforeEach(() => {
  wrapper = mount(UpdatedAt, { props: { at: Date.now() - 480_000 }, attachTo: document.body });
});

afterEach(() => wrapper.unmount());

function escape() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  return wrapper.vm.$nextTick();
}

describe('UpdatedAt', () => {
  it('keeps the date open once pressed, and closes it when pressed again', async () => {
    await wrapper.get('button').trigger('click');
    expect(wrapper.classes()).toContain('pinned');

    await wrapper.get('button').trigger('click');
    expect(wrapper.classes()).not.toContain('pinned');
  });

  it('puts the date away with Escape, pressed or only pointed at', async () => {
    await wrapper.get('button').trigger('click');
    await escape();
    expect(wrapper.classes()).not.toContain('pinned');
    expect(wrapper.classes()).toContain('dismissed');
  });

  it.each(['pointerenter', 'focus', 'click'])('shows it again on %s', async (event) => {
    await escape();
    await wrapper.get('button').trigger(event);
    expect(wrapper.classes()).not.toContain('dismissed');
  });

  it('leaves no listener on the document behind', async () => {
    const remove = vi.spyOn(document, 'removeEventListener');

    wrapper.unmount();
    expect(remove.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(['keydown', 'pointerdown']));
    remove.mockRestore();
  });
});
