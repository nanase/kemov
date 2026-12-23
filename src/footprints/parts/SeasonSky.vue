<script lang="ts">
/** What one thing in the sky is drawn with, so that no two move alike. */
interface Mote {
  /** Which of the season's drawings it is. */
  shape: number;
  style: Record<string, string>;
}

/**
 * Numbers that look scattered and come out the same every time.
 *
 * Seeded rather than random, so that the sky does not change on a reload and a
 * screenshot of it can be compared with another.
 */
function scatter(seed: number) {
  let state = seed;

  return (low: number, high: number) => {
    state = (state * 16807) % 2147483647;

    return low + (high - low) * (state / 2147483647);
  };
}

interface Falling {
  count: number;
  shapes: number;
  size: readonly [number, number];
  /** How long one fall takes, in seconds. */
  fall: readonly [number, number];
  /** How far it is carried across, in percent of the width. */
  across: readonly [number, number];
  strength: readonly [number, number];
}

function falling(seed: number, { count, shapes, size, fall, across, strength }: Falling): Mote[] {
  const between = scatter(seed);

  return Array.from({ length: count }, (_, index) => {
    const seconds = between(...fall);

    return {
      shape: index % shapes,
      style: {
        left: `${between(-6, 100).toFixed(1)}%`,
        width: `${between(...size).toFixed(1)}px`,
        '--seconds': `${seconds.toFixed(1)}s`,
        // Started part way, so the sky is full from the first frame.
        '--started': `-${between(0, seconds).toFixed(1)}s`,
        '--across': `${between(...across).toFixed(1)}cqw`,
        '--sway': `${between(3, 6).toFixed(1)}s`,
        '--turn': `${Math.round(between(0, 360))}deg`,
        '--strength': between(...strength).toFixed(2),
      },
    };
  });
}

function drifting(seed: number, count: number): Mote[] {
  const between = scatter(seed);

  return Array.from({ length: count }, (_, index) => {
    const seconds = between(60, 110);

    return {
      shape: 0,
      style: {
        top: `${(index * (96 / count) + between(-3, 3)).toFixed(1)}%`,
        width: `${between(120, 290).toFixed(0)}px`,
        '--seconds': `${seconds.toFixed(1)}s`,
        '--started': `-${(seconds * ((index * 0.37 + 0.1) % 1)).toFixed(1)}s`,
        '--strength': between(0.75, 0.95).toFixed(2),
      },
    };
  });
}

const MOTES = {
  spring: falling(7, { count: 34, shapes: 3, size: [10, 17], fall: [13, 22], across: [6, 22], strength: [0.75, 1] }),
  summer: drifting(11, 8),
  autumn: falling(13, {
    count: 17,
    shapes: 3,
    size: [17, 28],
    fall: [14, 24],
    across: [-14, 14],
    strength: [0.75, 0.95],
  }),
  winter: falling(17, { count: 96, shapes: 1, size: [4, 11], fall: [11, 24], across: [-5, 7], strength: [0.75, 1] }),
} as const;
</script>

<script setup lang="ts">
import type { Season } from '../season';

/**
 * The season behind the road: its colour, and something of it in the air.
 *
 * It stands still while the page scrolls over it, and changes with the month
 * being read. Nothing is said here that is not written on the page as well, so
 * none of it is read out, and it stays where it is for a reader who has asked
 * for less motion.
 */
defineProps<{
  /** Null until there is a road to be on a month of. */
  season: Season | null;
  dark: boolean;
}>();
</script>

<template>
  <div class="season-sky" :class="{ dark }" aria-hidden="true">
    <div class="view">
      <Transition name="season">
        <div v-if="season !== null" :key="season" class="season" :data-season="season">
          <i
            v-for="(mote, index) in MOTES[season]"
            :key="index"
            :class="season === 'summer' ? 'drift' : 'fall'"
            :data-shape="mote.shape"
            :style="mote.style"
          ></i>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.season-sky {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

/* One screen of it, held in place. Sticky for the same reason the shell never
   uses `fixed`: some browsers place that against the container. */
.view {
  position: sticky;
  top: 0;
  height: calc(100vh / var(--k-zoom, 1));
  overflow: hidden;
  contain: strict;
}

.season {
  position: absolute;
  inset: 0;
}

.season-enter-active,
.season-leave-active {
  transition: opacity 0.9s ease;
}

.season-enter-from,
.season-leave-to {
  opacity: 0;
}

.season[data-season='spring'] {
  background: linear-gradient(#fbe9ef, #f8dfe8);
}

.season[data-season='summer'] {
  background: linear-gradient(#bfe3f4, #e2f4f8);
}

.season[data-season='autumn'] {
  background: linear-gradient(#fbeddb, #f6dfc6);
}

.season[data-season='winter'] {
  background: linear-gradient(#c3d2e8, #dbe4f2);
}

.dark .season[data-season='spring'] {
  background: linear-gradient(#38202e, #2b1823);
}

.dark .season[data-season='summer'] {
  background: linear-gradient(#102c44, #17384c);
}

.dark .season[data-season='autumn'] {
  background: linear-gradient(#38220f, #2c190c);
}

.dark .season[data-season='winter'] {
  background: linear-gradient(#18233b, #212e48);
}

i {
  display: block;
  position: absolute;
  background: center / contain no-repeat;
  opacity: var(--strength);
}

/* The fall is a `translate` and the sway a `transform`, so that one element
   carries both and each keeps its own pace. */
.fall {
  top: -40px;
  aspect-ratio: 1;
  animation:
    season-fall var(--seconds) linear var(--started) infinite,
    season-sway var(--sway) ease-in-out var(--started) infinite alternate;
}

.drift {
  left: -300px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 90'%3E%3Cpath d='M30 84a24 24 0 0 1 2-48 38 38 0 0 1 70-14 32 32 0 0 1 50 18 23 23 0 0 1 18 44Z' fill='%23fff'/%3E%3C/svg%3E");
  aspect-ratio: 200 / 90;
  animation: season-drift var(--seconds) linear var(--started) infinite;
}

.dark .fall {
  opacity: calc(var(--strength) * 0.7);
}

.dark .drift {
  opacity: calc(var(--strength) * 0.18);
}

@keyframes season-fall {
  to {
    translate: var(--across) calc(100vh / var(--k-zoom, 1) + 80px);
  }
}

@keyframes season-sway {
  from {
    transform: translateX(-14px) rotate(var(--turn));
  }

  to {
    transform: translateX(14px) rotate(calc(var(--turn) + 130deg));
  }
}

@keyframes season-drift {
  to {
    translate: calc(100cqw + 600px) 0;
  }
}

[data-season='spring'] .fall {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 24'%3E%3Cpath d='M10 23C3 18 0 11 3 5 4.5 2 7 1 8.5 1L10 4 11.5 1C13 1 15.5 2 17 5 20 11 17 18 10 23Z' fill='%23f3a9c0'/%3E%3C/svg%3E");
}

[data-season='spring'] .fall[data-shape='1'] {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 24'%3E%3Cpath d='M10 23C3 18 0 11 3 5 4.5 2 7 1 8.5 1L10 4 11.5 1C13 1 15.5 2 17 5 20 11 17 18 10 23Z' fill='%23f7bfd0'/%3E%3C/svg%3E");
}

[data-season='spring'] .fall[data-shape='2'] {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 24'%3E%3Cpath d='M10 23C3 18 0 11 3 5 4.5 2 7 1 8.5 1L10 4 11.5 1C13 1 15.5 2 17 5 20 11 17 18 10 23Z' fill='%23ee97b2'/%3E%3C/svg%3E");
}

[data-season='autumn'] .fall {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 50'%3E%3Cpath d='M24 1l4.5 10 6-3.5-1.5 11 8-5.5 0 6 6 1-6 6 2.5 3.5-11 3 2 5-9-1.5-.6 0 .6 13h-3l.6-13-.6 0-9 1.5 2-5-11-3L7 26l-6-6 6-1 0-6 8 5.5L13.5 7.5l6 3.5Z' fill='%23d9572b'/%3E%3C/svg%3E");
}

[data-season='autumn'] .fall[data-shape='1'] {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 50'%3E%3Cpath d='M24 1l4.5 10 6-3.5-1.5 11 8-5.5 0 6 6 1-6 6 2.5 3.5-11 3 2 5-9-1.5-.6 0 .6 13h-3l.6-13-.6 0-9 1.5 2-5-11-3L7 26l-6-6 6-1 0-6 8 5.5L13.5 7.5l6 3.5Z' fill='%23e8912f'/%3E%3C/svg%3E");
}

[data-season='autumn'] .fall[data-shape='2'] {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 50'%3E%3Cpath d='M24 1l4.5 10 6-3.5-1.5 11 8-5.5 0 6 6 1-6 6 2.5 3.5-11 3 2 5-9-1.5-.6 0 .6 13h-3l.6-13-.6 0-9 1.5 2-5-11-3L7 26l-6-6 6-1 0-6 8 5.5L13.5 7.5l6 3.5Z' fill='%23c23b2a'/%3E%3C/svg%3E");
}

[data-season='winter'] .fall {
  border-radius: 50%;
  background: #fff;
}

/* A phone has a third of the sky, and less to draw it with. */
@container (max-width: 720px) {
  [data-season='spring'] .fall:nth-child(n + 15),
  [data-season='summer'] .drift:nth-child(2n),
  [data-season='autumn'] .fall:nth-child(n + 9),
  [data-season='winter'] .fall:nth-child(n + 35) {
    display: none;
  }

  .drift {
    scale: 0.7;
  }
}

@media (prefers-reduced-motion: reduce) {
  .season-enter-active,
  .season-leave-active {
    transition: none;
  }

  i {
    animation-play-state: paused;
  }
}
</style>
