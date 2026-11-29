import { createRouter, createWebHistory } from 'vue-router';

import { lazyPage, reloadWhenPageFails } from './lib/page-load';

/**
 * The sidebar's destinations are paths (`/admin/footprints`), not `#`
 * fragments (#144's handoff) - the worker answers the same HTML for every
 * `/admin/*` path (see `worker/src/admin/index.ts`), so a reload or a shared
 * link lands back on the same screen instead of the shell's default.
 *
 * Every sidebar destination has a screen of its own. `PlaceholderPage.vue`
 * answers a path no sidebar item names. Each screen is read when it is first
 * opened, through `lazyPage`, so a tab older than the last deploy loads the
 * page again rather than stay where it is (#320).
 */
const router = createRouter({
  history: createWebHistory('/admin/'),
  routes: [
    { path: '/', redirect: '/footprints' },
    { path: '/footprints', component: lazyPage(() => import('./pages/FootprintsPage.vue')) },
    { path: '/channels', component: lazyPage(() => import('./pages/MembersPage.vue')) },
    { path: '/videos', component: lazyPage(() => import('./pages/VideosPage.vue')) },
    { path: '/snaps', component: lazyPage(() => import('./pages/SnapsPage.vue')) },
    { path: '/subscribers', component: lazyPage(() => import('./pages/SubscribersPage.vue')) },
    { path: '/inbox-collect', component: lazyPage(() => import('./pages/CollectPage.vue')) },
    { path: '/history', component: lazyPage(() => import('./pages/HistoryPage.vue')) },
    { path: '/sets', component: lazyPage(() => import('./pages/SetsPage.vue')) },
    { path: '/source-whitelist', component: lazyPage(() => import('./pages/SourceWhitelistPage.vue')) },
    {
      path: '/:page',
      component: lazyPage(() => import('./pages/PlaceholderPage.vue')),
      props: (route) => ({ page: String(route.params.page) }),
    },
  ],
});

// A screen's file a deploy has replaced (lib/page-load.ts).
reloadWhenPageFails(router);

export default router;
