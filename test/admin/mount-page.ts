import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, type Component } from 'vue';
import { createMemoryHistory, createRouter, RouterView, type Router, type RouteRecordRaw } from 'vue-router';

/**
 * Mounts one admin screen as the router shows it, for the `dom` project's
 * tests: under a `RouterView` of a memory router, so that a screen which
 * reads its route or guards leaving it works as it does in the shell. The
 * rest of the shell - the sidebar, the topbar - is left out.
 *
 * Settled once the router has: the screen's own requests on mount are still
 * the test's to answer.
 *
 * `options.routes` are other screens to leave for, and `options.setUp` is
 * handed the router before the screen is shown, for a test of what leaving
 * the screen does.
 */
export async function mountPage(
  page: Component,
  options: { routes?: RouteRecordRaw[]; setUp?: (router: Router) => void } = {},
): Promise<VueWrapper> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: page }, ...(options.routes ?? [])],
  });

  options.setUp?.(router);

  await router.push('/');
  await router.isReady();

  return mount(defineComponent({ render: () => h(RouterView) }), {
    global: { plugins: [router] },
    attachTo: document.body,
  });
}
