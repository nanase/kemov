import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue';

/** Whether the page is drawn in the dark theme now, followed as the reader or the OS changes it. */
export function useDarkTheme(): Ref<boolean> {
  const dark = ref(false);
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let observer: MutationObserver | undefined;

  function read() {
    dark.value = getComputedStyle(document.documentElement).colorScheme.includes('dark');
  }

  onMounted(() => {
    read();
    system.addEventListener('change', read);
    observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  });

  onBeforeUnmount(() => {
    system.removeEventListener('change', read);
    observer?.disconnect();
  });

  return dark;
}
