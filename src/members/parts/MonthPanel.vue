<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import MilestoneTrail from '@/parts/MilestoneTrail.vue';
import MonthBars from '@/parts/MonthBars.vue';
import SegmentGroup from '@/parts/SegmentGroup.vue';
import { memberAccent, memberColor } from '@/lib/memberColor';
import { drawStatus, MILESTONE_HEADING, type MilestoneStatus } from '@/lib/milestones';
import { DASH, formatCount, unreadLabel } from '@/lib/numberFormat';
import type { MonthRange } from '@/lib/plot';

import { formatLength } from '../draw';
import { isMilestoneTab, MONTHLY_TABS, monthlySeries, type MonthlyTabId } from '../model';
import type { ChannelMonths, SubscriberMilestone } from '@/type/api';

/**
 * Month by month, one measure at a time.
 *
 * The bars are scaled against this member's own largest month and nothing
 * else (#136), and over the months they were active in and no others: the rest
 * of the site's months would be an empty stretch that says nothing of them.
 *
 * The last tab is the member's subscriber milestones (#225), which are not a
 * month series: it draws the same points and card as the statistics page, over
 * every month the site knows, and says so in its heading.
 */
const { months, active, row, series, missing, milestones, milestoneStatus, now, today, name, start, color, dark } =
  defineProps<{
    /** Every month the site knows, as `YYYY-MM`, oldest first. */
    months: readonly string[];
    /** The ones this member was active in. */
    active: MonthRange;
    /** This member's series, or null while they are on their way. */
    row: ChannelMonths | null;
    series: MonthlyTabId;
    /** True when the monthly record was asked for and never arrived. */
    missing: boolean;
    /** This member's published milestones, oldest first. */
    milestones: readonly SubscriberMilestone[];
    milestoneStatus: MilestoneStatus;
    /** Today's count from the API, or null when it was not read. */
    now: number | null;
    /** Today in JST, `YYYY-MM-DD`. */
    today: string;
    name: string;
    /** The start of the member's activity, `YYYY-MM-DD`. */
    start: string;
    /** The member's colour, as the API sends it. */
    color: string | null;
    dark: boolean;
  }>();

const emit = defineEmits<{ series: [id: MonthlyTabId] }>();

const onMilestones = computed(() => isMilestoneTab(series));
const monthSeries = computed(() => (isMilestoneTab(series) ? null : series));

const trailColors = computed(() =>
  color === null
    ? undefined
    : { '--member-color': memberColor(color, dark), '--member-accent': memberAccent(color, dark) },
);

const trailStatus = computed<MilestoneStatus>(() => drawStatus(milestoneStatus, months.length, milestones.length));

const pointed = ref<number | null>(null);
const chosen = ref<number | null>(null);

const drawn = computed(() => months.slice(active.from, active.to));
const values = computed(() =>
  row === null || monthSeries.value === null ? [] : monthlySeries(row, monthSeries.value).slice(active.from, active.to),
);

/**
 * The month the readout opens on: the newest one with something in it.
 *
 * Not simply the newest month the site knows about. For a member who has
 * finished, that is a month of zeros years after their last stream, and the
 * panel would open by saying they did nothing.
 */
const newest = computed(() => {
  for (let index = values.value.length - 1; index >= 0; index -= 1) {
    if ((values.value[index] ?? 0) > 0) return index;
  }

  for (let index = values.value.length - 1; index >= 0; index -= 1) {
    if (values.value[index] !== null) return index;
  }

  return null;
});

const at = computed(() => pointed.value ?? chosen.value ?? newest.value);

const readout = computed(() => {
  if (at.value === null || row === null) return null;

  const index = active.from + at.value;

  const streams = row.streams[index] ?? null;
  const videos = row.videos[index] ?? null;
  const shorts = row.shorts[index] ?? null;

  // A total only where all three are known. One of them missing makes the sum
  // a lower bound, and a lower bound written as a total reads as a quiet
  // month rather than as a gap in the record.
  const total = streams === null || videos === null || shorts === null ? null : streams + videos + shorts;
  const part = (value: number | null) => (value === null ? DASH : formatCount(value));
  const unread = unreadLabel(row.chatMissing[index]);

  return {
    month: months[index] ?? '',
    total: `${total === null ? DASH : formatCount(total)} 本（配信 ${part(streams)} ・ 動画 ${part(videos)} ・ ショート ${part(shorts)}）`,
    duration: formatLength(row.streamSeconds[index] ?? null),
    chat: `${formatCount(row.chatMessages[index] ?? null)}${unread === null ? '' : `（${unread}）`}`,
    chatUsers: formatCount(row.chatUniqueUsers[index] ?? null),
    views: formatCount(row.views[index] ?? null),
  };
});

const seriesItems = MONTHLY_TABS.map((entry) => ({ id: entry.id, label: entry.label }));

const tick = (value: number) =>
  `${formatCount(value, Number.isInteger(value) ? 0 : 1)}${series === 'hours' ? '時間' : ''}`;

function write(value: number | null): string {
  if (value === null) return '記録なし';
  if (series === 'hours') return formatLength(value * 3600);

  return series === 'streams' ? `${formatCount(value)} 本` : formatCount(value);
}

/** What the chat of a month drawn leaves out, on the tabs that draw it (#342). */
function remark(index: number): string | null {
  return series === 'chat' || series === 'chatUsers' ? unreadLabel(row?.chatMissing[active.from + index]) : null;
}

function describe(index: number): string {
  const value = values.value[index] ?? null;
  const written =
    value === null ? '記録がありません' : series === 'hours' ? formatLength(value * 3600) : formatCount(value);

  const unread = remark(index);

  return `${drawn.value[index]} ${written}${unread === null ? '' : `、${unread}`}`;
}

// The chart is not on the page to say so itself while the milestones are.
watch(
  () => series,
  () => {
    pointed.value = null;
  },
);

// The months are told by their place among the ones drawn, which is another
// month once those are others.
watch([() => row, () => active.from, () => active.to], () => {
  chosen.value = null;
  pointed.value = null;
});
</script>

<template>
  <div class="mv-panel">
    <div class="mv-head">
      <b>{{ onMilestones ? MILESTONE_HEADING : '月ごと' }}</b>
      <!-- Views are collected by the month a video went up, not by the month
           they were watched in, and the two are easy to confuse (#136). -->
      <span v-if="series === 'views'">その月に公開した動画・配信の累計</span>
      <span class="mv-grow"></span>
      <SegmentGroup
        :items="seriesItems"
        :value="series"
        label="月ごとの指標"
        @pick="emit('series', $event as MonthlyTabId)"
      />
    </div>
    <p v-if="missing" class="mv-empty">月ごとの記録を取得できませんでした</p>

    <div v-else-if="onMilestones" class="trail" :style="trailColors">
      <MilestoneTrail
        :key="name"
        :milestones="milestones"
        :months="months"
        :start="start"
        :now="now"
        :today="today"
        :status="trailStatus"
        :name="name"
      />
    </div>

    <template v-else>
      <div class="mv-read mv-n">
        <template v-if="readout">
          <b>{{ readout.month }}</b>
          <span>{{ readout.total }}</span>
          <span>配信時間 {{ readout.duration }}</span>
          <span>チャット {{ readout.chat }}</span>
          <span>チャットユーザ {{ readout.chatUsers }}</span>
          <span>再生 {{ readout.views }}</span>
        </template>
      </div>
      <div class="chart">
        <MonthBars
          v-model:pointed="pointed"
          :months="drawn"
          :values
          label="月ごとの推移"
          :write
          :remark
          :tick
          :dark
          pickable
          :at
          :describe
          :run="`${name}/${series}`"
          @pick="chosen = $event"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.trail {
  padding: 10px 12px 12px;
}

.chart {
  flex: 1 1 auto;
  min-height: 0;
  padding: 8px 8px 4px;
}

/* In the two-column board the panel is what is left of the column, which is
   less where the panels over it have a line more. The trail's chart takes what
   its axis and legend leave, so that neither is pushed out of the panel. */
@container (min-width: 1121px) {
  .trail {
    flex: 1 1 auto;
    min-height: 0;
  }

  .trail :deep(.milestone-trail) {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .trail :deep(.plot) {
    flex: 1 1 auto;
    min-height: 0;
  }

  .trail :deep(.area) {
    height: auto;
  }
}

@container (max-width: 1120px) {
  .chart {
    height: 232px;
  }
}

@container (max-width: 720px) {
  .chart {
    height: 196px;
  }
}
</style>
