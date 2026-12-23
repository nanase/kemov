<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { announcementsOf } from '@/lib/announcements';
import { getChannels, getLive } from '@/lib/api';
import { useIntervalAction } from '@/lib/useIntervalAction';
import type { Channel, LiveStream } from '@/type/api';

import AnnouncementCards from './AnnouncementCards.vue';
import { useDarkTheme } from './useDarkTheme';

/**
 * The announcements of a page that does not read them for itself.
 *
 * Nothing is drawn while there is nothing to announce, nor when it could not
 * be read: this is beside the page's own subject, and the page's badge is
 * where a failure is said.
 */

/** How often what is on air is asked for again, the same as the statistics page. */
const REFRESH_MS = 300_000;

/** How long to wait after a failure before asking again. */
const RETRY_MS = 600_000;

/**
 * How old an answer may be and still say what is on air. While its database
 * cannot be read, the API goes on giving the last answer it had for hours, by
 * when a stream it calls live may be long over. An answer goes on ageing once
 * it is shown, so this is asked at every tick and not only when it arrives.
 */
const TRUSTED_MS = 600_000;

/** How often "within the hour" and "today" are worked out again. */
const TICK_MS = 30_000;

const dark = useDarkTheme();
const now = ref(Date.now());
const streams = ref<LiveStream[]>([]);
/** When the API put the answer together, which may be well before it was read. */
const builtAt = ref(0);
const channels = ref<Channel[]>([]);
let clock: ReturnType<typeof setInterval> | undefined;

const { start, stop } = useIntervalAction(
  REFRESH_MS,
  async () => {
    const { data, freshness } = await getLive();

    const live = data.streams;
    const named = new Set(channels.value.map((channel) => channel.channelId));

    // The names are asked for once there is somebody to name, and not again.
    if (live.some((stream) => !named.has(stream.channelId))) channels.value = (await getChannels()).data.channels;

    streams.value = live;
    builtAt.value = Date.now() - freshness.staleSeconds * 1000;

    return REFRESH_MS;
  },
  async () => {
    // What was on air when it could last be read may have ended since.
    streams.value = [];

    return RETRY_MS;
  },
);

const cards = computed(() => {
  if (now.value - builtAt.value > TRUSTED_MS) return [];

  const byId = new Map(channels.value.map((channel) => [channel.channelId, channel]));

  return announcementsOf(streams.value, now.value).flatMap((announcement) => {
    const channel = byId.get(announcement.channelId);

    return channel === undefined
      ? []
      : [{ announcement, name: channel.name, avatar: channel.thumbnailUrl, color: channel.color.key }];
  });
});

onMounted(() => {
  clock = setInterval(() => {
    now.value = Date.now();
  }, TICK_MS);
  void start();
});

onBeforeUnmount(() => {
  clearInterval(clock);
  stop();
});
</script>

<template>
  <AnnouncementCards v-if="cards.length > 0" :cards :dark />
</template>
