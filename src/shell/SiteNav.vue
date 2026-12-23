<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';
import TextSizeMenu from './TextSizeMenu.vue';
import ThemeToggle from './ThemeToggle.vue';
import { SITE_PAGES, type NavItem } from './pages';
import { useDragScroll } from './useDragScroll';

const {
  current,
  items = SITE_PAGES,
  bare = false,
} = defineProps<{
  /** The id of the page being read. */
  current: string;
  items?: readonly NavItem[];
  /** Leaves out the links and keeps what is beside them. */
  bare?: boolean;
}>();

/** One arm of the mark's V. The other is the same turned over. */
const BRAND_ARM =
  'M9.23 16.39h17.46c3.47 0 7.91 2.57 9.64 5.57l25.4 43.99c1.73 3 1.73 8.14 0 11.14L53 92.21c-1.18 2.04-2.23 2.04-3.41 0L7.52 19.35c-1.18-2.04-.65-2.96 1.71-2.96z';

const links = useTemplateRef<HTMLElement>('links');
const { fadeLeft, fadeRight, dragging } = useDragScroll(links);

/**
 * Whether the page has been scrolled, so that the band is no longer over the
 * pictures at the top and needs a ground of its own.
 */
const top = useTemplateRef<HTMLElement>('top');
const stuck = ref(false);
let observer: IntersectionObserver | undefined;

onMounted(() => {
  if (top.value === null) return;

  observer = new IntersectionObserver((entries) => {
    stuck.value = entries.at(-1)?.isIntersecting === false;
  });
  observer.observe(top.value);
});

onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <span ref="top" class="nav-top" aria-hidden="true"></span>
  <nav class="site-nav" :class="{ stuck }" aria-label="サイト">
    <!-- The mark of public/favicon.svg in one colour. -->
    <svg class="brand" viewBox="6.8 16.4 89 77.6" role="img" aria-label="けもV">
      <mask id="brand-gap" maskUnits="userSpaceOnUse" x="0" y="8" width="104" height="96">
        <path d="M0 8h104v96H0z" fill="#fff" />
        <path d="M51.46 58h36.08L69.5 89.24z" stroke="#000" stroke-width="14.4" stroke-linejoin="round" />
      </mask>
      <g fill="currentColor">
        <g mask="url(#brand-gap)">
          <path :d="BRAND_ARM" />
          <path :d="BRAND_ARM" transform="matrix(-1 0 0 1 102.58 0)" />
        </g>
        <path d="M51.46 58h36.08L69.5 89.24z" stroke="currentColor" stroke-width="4" stroke-linejoin="round" />
      </g>
    </svg>
    <div class="links-frame" :class="{ 'fade-left': fadeLeft, 'fade-right': fadeRight }">
      <div v-show="!bare" ref="links" class="links" :class="{ dragging }">
        <a
          v-for="item in items"
          :key="item.id"
          :href="item.href"
          :aria-current="item.id === current ? 'page' : undefined"
          >{{ item.label }}</a
        >
      </div>
    </div>
    <slot></slot>
    <TextSizeMenu />
    <ThemeToggle />
  </nav>
</template>

<style scoped>
.nav-top {
  position: absolute;
  top: 0;
  width: 1px;
  height: 8px;
}

.site-nav {
  position: sticky;
  top: 0;
  z-index: 33;
  display: flex;
  align-items: center;
  gap: 8px;
  height: var(--shell-nav-height);
  margin: 0 calc(var(--shell-pad-x) * -1);
  padding: 0 var(--shell-pad-x);
  color: #fff;
}

/* The ground the band takes once the page has moved under it. It is a layer of
   its own, so that it can fade in with its blur. What passes beneath is dimmed
   as well as blurred: the white text is read against a white panel there too. */
.site-nav::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  opacity: 0;
  background: color-mix(in srgb, var(--k-deep) 55%, transparent);
  backdrop-filter: blur(14px) saturate(1.8) brightness(0.5);
  transition: opacity 0.2s ease;
}

.site-nav.stuck::after {
  opacity: 1;
}

@supports not (backdrop-filter: blur(1px)) {
  .site-nav::after {
    background: var(--k-deep);
  }
}

@media (prefers-reduced-transparency: reduce) {
  .site-nav::after {
    background: var(--k-deep);
    backdrop-filter: none;
  }
}

.links a:focus-visible {
  outline-color: #fff;
}

.brand {
  flex: none;
  width: 34px;
  margin-right: 6px;
}

.links-frame {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
}

.links {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 100%;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  user-select: none;

  /* Only the edges the band continues past fade into the background. */
  --fade-left: 0px;
  --fade-right: 0px;

  mask-image: linear-gradient(
    to right,
    transparent 0,
    #000 var(--fade-left),
    #000 calc(100% - var(--fade-right)),
    transparent 100%
  );
}

.links::-webkit-scrollbar {
  display: none;
}

.fade-left .links {
  --fade-left: 28px;

  cursor: grab;
}

.fade-right .links {
  --fade-right: 28px;

  cursor: grab;
}

.links.dragging,
.links.dragging a {
  cursor: grabbing;
}

.links a {
  padding: 6px 13px;
  border-radius: 999px;
  color: #fff;
  font-size: 13.5px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  -webkit-user-drag: none;
}

.links a:hover {
  background: rgb(255 255 255 / 16%);
}

.links a[aria-current='page'] {
  background: #fff;
  color: var(--k-deep);
  font-weight: 700;
}

/* The pages move to the tab bar at the foot of the screen (SiteTabs.vue). */
@container (max-width: 720px) {
  .links {
    display: none;
  }
}

/* A phone with the text enlarged: the gaps close first, and then the buttons
   take the room of the mark. */
@container (max-width: 340px) {
  .site-nav {
    gap: 4px;
  }
}

@container (max-width: 280px) {
  .brand,
  .links-frame {
    display: none;
  }

  .site-nav::before {
    content: '';
    flex: 1 1 0;
  }
}

@container (max-width: 180px) {
  .site-nav {
    gap: 2px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .site-nav::after {
    transition: none;
  }
}
</style>

<!-- Not scoped: a page puts buttons of its own in the band through the slot. -->
<style>
.site-nav .nav-button {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgb(255 255 255 / 14%);
  color: #fff;
  cursor: pointer;
}

.site-nav .nav-button:hover,
.site-nav .nav-button[aria-expanded='true'],
.site-nav .nav-button[aria-pressed='true'] {
  background: rgb(255 255 255 / 30%);
}

.site-nav .nav-button:focus-visible {
  outline-color: #fff;
}

.site-nav .nav-button svg {
  display: block;
  width: 16px;
  height: 16px;
}

@container (max-width: 280px) {
  .site-nav .nav-button {
    width: 28px;
    height: 28px;
  }
}

@container (max-width: 220px) {
  .site-nav .nav-button {
    width: 25px;
    height: 25px;
  }
}

/* Two pages put buttons of their own beside the age, which is left too little
   room to be read otherwise. At this width the text is drawn at twice its size,
   and so is the button. */
@container (max-width: 180px) {
  .site-nav .nav-button {
    width: 22px;
    height: 22px;
  }
}
</style>
