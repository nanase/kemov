<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { formatCount } from '@/lib/numberFormat';
import type { Subject } from '../model';

/**
 * What a subscriber count on this page actually is.
 *
 * YouTube rounds every count it shows to three significant figures, so the
 * number on the page is the bottom of a range rather than a reading. The
 * three figures say how wide that range is once eleven of them are added up,
 * which is the part a reader cannot work out for themselves.
 *
 * Behind a button rather than on the page: it is true of every number here
 * and changes none of them.
 */
const { subjects } = defineProps<{ subjects: readonly Subject[] }>();

const open = ref(false);
const dialog = ref<HTMLElement | null>(null);
const info = ref<HTMLButtonElement | null>(null);

const range = computed(() => {
  const keys = ['最小値', '平均値', '最大値'];
  let low = 0;
  let high = 0;

  for (const subject of subjects) {
    const count = subject.counts.subscriberCount;

    // A member whose count was not read cannot be left out of the sum: what
    // came back would then be the range of the others, under a heading that
    // says it covers everyone. The three figures are unknown together.
    if (count === null) return keys.map((key) => ({ key, value: '不明' }));

    // The reading is rounded down to three figures, so the true count is
    // somewhere in the step it was rounded by.
    const step = Math.max(1, Math.pow(10, String(count).length - 3));

    low += count;
    high += count + step - 1;
  }

  return [formatCount(low), formatCount((low + high) / 2), formatCount(high)].map((value, index) => ({
    key: keys[index]!,
    value,
  }));
});

/**
 * Keyboard focus stays inside while this is open, and comes back out to the
 * button that opened it.
 *
 * Without that, Tab walks straight out into the page behind, where the Escape
 * handler below is out of reach and the note can no longer be closed from the
 * keyboard. There is exactly one thing to focus in here - the close button -
 * so holding focus is a matter of swallowing Tab rather than cycling through
 * anything.
 *
 * Not a native `<dialog>` with `showModal()`, which would do both for free:
 * the shade behind it would become `::backdrop` and stop being the one the
 * page draws, and the screen the user approved would no longer be the screen
 * they get.
 */
function focusClose() {
  dialog.value?.querySelector('button')?.focus();
}

watch(open, async (on) => {
  await Promise.resolve();

  if (on) focusClose();
  else info.value?.focus();
});
</script>

<template>
  <button
    ref="info"
    type="button"
    class="nav-button"
    aria-haspopup="dialog"
    aria-label="チャンネル登録者数について"
    @click="open = true"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.4" />
      <circle cx="8" cy="4.4" r=".95" fill="currentColor" />
      <path d="M8 6.9v5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
  </button>

  <!-- Out of the navigation band, which is only as tall as its buttons: the
       shade and the dialog are laid out against the whole page. -->
  <Teleport defer to=".site-shell">
    <div v-if="open" class="layer">
      <div class="scrim" @click="open = false"></div>
      <div
        ref="dialog"
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="subscriber-note-title"
        @keydown.esc="open = false"
        @keydown.tab.prevent="focusClose"
      >
        <button type="button" class="close" aria-label="閉じる" @click="open = false">×</button>
        <h2 id="subscriber-note-title">チャンネル登録者数について</h2>
        <div class="three">
          <div v-for="item in range" :key="item.key">
            <span class="key">{{ item.key }}</span>
            <span class="value n">{{ item.value }}</span>
          </div>
        </div>
        <p>
          YouTube の制約により、チャンネル登録者数の正確な数値はチャンネルの所有者のみに開示されます。
          それ以外の利用者には数値の上位 3 桁のみが開示されます。<br />
          したがって、このサイトで表示している数値は上位 3 桁のみの最小値であり、正確な数値はこれ以上となります。
          数値は参考としてお考えください。
        </p>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* The whole page, with the dialog sticking inside it: the button is in the
   navigation band, so it can be pressed from anywhere down the page. */
.layer {
  position: absolute;
  inset: 0;
  z-index: 40;
}

.scrim {
  position: absolute;
  inset: 0;
  background: var(--k-scrim);
}

.dialog {
  display: grid;
  position: sticky;
  top: 58px;
  gap: 9px;
  width: min(440px, 100% - 32px);
  max-height: calc(100vh / var(--k-zoom, 1) - 74px);
  overflow: auto;
  margin: 58px auto 0;
  padding: 14px 16px 16px;
  border: 1px solid var(--k-line-2);
  border-radius: var(--k-radius);
  background: var(--k-surface);
  box-shadow: var(--k-shadow);
}

.dialog h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
}

.dialog p {
  margin: 0;
  color: var(--k-text-2);
  font-size: 12px;
  line-height: 1.7;
}

.close {
  position: absolute;
  top: 8px;
  right: 10px;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--k-text-3);
  font: inherit;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.close:hover {
  background: var(--k-surface-2);
  color: var(--k-text);
}

.three {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1px;
  overflow: hidden;
  border: 1px solid var(--k-line);
  border-radius: 6px;
  background: var(--k-line);
}

.three > div {
  display: grid;
  gap: 1px;
  padding: 6px 8px;
  background: var(--k-surface-2);
}

.three .key {
  color: var(--k-text-3);
  font-size: 10px;
  letter-spacing: 0.06em;
}

.three .value {
  font-size: 13px;
  font-weight: 500;
}

@container (max-width: 430px) {
  .dialog {
    width: calc(100% - 20px);
    padding: 12px;
  }
}
</style>
