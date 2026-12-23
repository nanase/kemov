<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue';
import { formatCalendarAge, formatDate, formatDateTime, formatRecentAge } from '@/lib/timeFormat';

export type UpdatedAtState = 'ok' | 'loading' | 'error';

const {
  at,
  state = 'ok',
  pulse = true,
  dateOnly = false,
  age = 'recent',
  freshness = 'ok',
} = defineProps<{
  /** The instant the data is from, in epoch milliseconds. */
  at?: number | null;
  state?: UpdatedAtState;
  /**
   * Whether the dot pulses. The pulse says the data is still being fetched,
   * so data edited by hand leaves it off.
   */
  pulse?: boolean;
  /** Writes the date alone, without the time. */
  dateOnly?: boolean;
  /** `recent` for minutes, hours and days; `calendar` for days, months and years. */
  age?: 'recent' | 'calendar';
  /**
   * How late the data is, for a page that says when it is late. The colour is
   * never the only sign: the age is there to read.
   */
  freshness?: 'ok' | 'warn' | 'bad';
}>();

const PLACEHOLDER = '—';
/** How often the age is written again. The shortest unit it shows is a minute. */
const TICK_MS = 30_000;

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  timer = setInterval(() => {
    now.value = Date.now();
  }, TICK_MS);
});

/**
 * The date and time, which stay behind the age until they are asked for: by
 * pointing or focusing where there is a pointer, and by pressing anywhere.
 */
const root = useTemplateRef<HTMLElement>('root');
const stampId = useId();
const pinned = ref(false);

/** Put away with Escape, until the badge is pointed at, focused or pressed again. */
const dismissed = ref(false);

function pin(on: boolean) {
  pinned.value = on;
  document.removeEventListener('pointerdown', onOutside, true);
  if (on) document.addEventListener('pointerdown', onOutside, true);
}

function onOutside(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) pin(false);
}

function press() {
  dismissed.value = false;
  pin(!pinned.value);
}

// On the document, because one shown by pointing at it has no focus to send
// the key to.
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;

  pin(false);
  dismissed.value = true;
}

onMounted(() => document.addEventListener('keydown', onKeydown));

onBeforeUnmount(() => {
  clearInterval(timer);
  document.removeEventListener('keydown', onKeydown);
  document.removeEventListener('pointerdown', onOutside, true);
});

const hasInstant = computed(() => state !== 'loading' && at != null);

const ageText = computed(() => {
  if (state === 'error') return '取得できません';
  if (!hasInstant.value) return PLACEHOLDER;
  return age === 'calendar' ? formatCalendarAge(at!, now.value) : formatRecentAge(at!, now.value);
});

const stampText = computed(() => {
  if (!hasInstant.value) return PLACEHOLDER;
  return dateOnly ? formatDate(at!) : formatDateTime(at!);
});

const datetime = computed(() => (hasInstant.value ? new Date(at!).toISOString() : undefined));
</script>

<template>
  <span
    ref="root"
    class="updated-at"
    :class="[`state-${state}`, { pulse, pinned, dismissed }]"
    :data-freshness="freshness"
  >
    <button
      type="button"
      class="badge"
      :aria-describedby="hasInstant ? stampId : undefined"
      @click="press"
      @focus="dismissed = false"
      @pointerenter="dismissed = false"
    >
      <span class="dot" aria-hidden="true"></span>
      <b class="age">{{ ageText }}</b>
    </button>
    <time v-if="hasInstant" :id="stampId" class="stamp" role="tooltip" :datetime>{{ stampText }}</time>
  </span>
</template>

<style scoped>
.updated-at {
  /* The marks on the band's deep ground, which is dark in both themes. */
  --badge-mark: #b9d6cf;
  --badge-text: #fff;

  display: inline-flex;
  position: relative;
  flex: none;
}

.badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 13px;
  border: 0;
  border-radius: 999px;
  background: rgb(255 255 255 / 14%);
  color: var(--badge-text);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

.badge:hover,
.pinned .badge {
  background: rgb(255 255 255 / 30%);
}

.dot {
  position: relative;
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--badge-mark);
  color: var(--badge-mark);
}

.age {
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.stamp {
  position: absolute;

  /* Over the statistics page's own notice, which hangs from the same place. */
  z-index: 31;
  top: calc(100% + 8px);
  right: 0;
  padding: 5px 11px;
  border-radius: 8px;
  box-shadow: var(--k-lift);
  background: var(--k-surface);
  color: var(--k-text-2);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  visibility: hidden;
}

.badge:focus-visible {
  outline-color: #fff;
}

.pinned .stamp,
.updated-at:not(.dismissed) .badge:focus-visible + .stamp {
  visibility: visible;
}

@media (hover: hover) {
  .updated-at:not(.dismissed) .badge:hover + .stamp {
    visibility: visible;
  }
}

.pulse.state-ok {
  --badge-mark: #6fe0a5;
}

.state-ok[data-freshness='warn'] {
  --badge-mark: #f0c667;
  --badge-text: #f7dc9c;
}

.state-ok[data-freshness='bad'],
.state-error {
  --badge-mark: #ff9c8b;
  --badge-text: #ffc4b8;
}

/* A ring that widens and fades around the dot while the data is live. */
.pulse.state-ok .dot::after {
  content: '';
  position: absolute;
  inset: -4px;
  border: 1px solid currentcolor;
  border-radius: 50%;
  opacity: 0.35;
  animation: updated-at-breath 3.6s ease-in-out infinite;
}

/* A failed fetch stops the ring and leaves it faintly in the warning colour. */
.pulse.state-error .dot::after {
  content: '';
  position: absolute;
  inset: -4px;
  border: 1px solid currentcolor;
  border-radius: 50%;
  opacity: 0.5;
}

@keyframes updated-at-breath {
  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.8);
  }

  55% {
    opacity: 0;
    transform: scale(1.6);
  }
}

/* Hung from the band, where the badge is too far left to hang it from. */
@container (max-width: 340px) {
  .updated-at {
    position: static;
  }

  .stamp {
    top: calc(100% + 2px);
    right: var(--shell-pad-x);
  }
}

/* A phone with the text enlarged. The dot goes first: the age says the same. */
@container (max-width: 280px) {
  .updated-at {
    flex: 0 1 auto;
    min-width: 0;
  }

  .badge {
    min-width: 0;
    height: 28px;
    padding: 0 6px;
  }

  .dot {
    display: none;
  }

  .age {
    overflow: hidden;
    font-size: 11px;
    text-overflow: ellipsis;
  }
}

@container (max-width: 180px) {
  .badge {
    padding: 0 3px;
  }

  .age {
    font-size: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pulse.state-ok .dot::after {
    animation: none;
  }
}
</style>
