<script setup lang="ts">
import { computed } from 'vue';

import { chartColors } from '@/lib/chartColor';
import { memberColor } from '@/lib/memberColor';
import { formatCount } from '@/lib/numberFormat';
import { changeSign, formatChange } from '../draw';
import {
  deltaOf,
  metricDef,
  periodLabel,
  tableSeries,
  valueOf,
  type MetricId,
  type PeriodId,
  type Subject,
} from '../model';
import type { AnnouncementKind } from '@/lib/announcements';
import MemberAvatar from '@/parts/MemberAvatar.vue';
import SparkBars from '@/parts/SparkBars.vue';
import { monthlyEstimates } from '@/lib/milestones';
import CountCurve from './CountCurve.vue';

/**
 * The eleven members and their sum, in the order the API sends them.
 *
 * That order is `display_order` and nothing on this page may change it: a
 * table that can be sorted is a table that ranks people (#134). For the same
 * reason every row's chart is scaled inside itself, and a member who has
 * finished is marked by a dotted rail rather than by being greyed out or
 * moved to the end.
 *
 * A row opens that member's record. It stays a row rather than becoming a
 * button, so `aria-selected` is the state its role actually has, and what
 * makes it pressable is the tab stop and the Enter and Space handlers. The
 * look hangs on `data-` attributes instead, so the CSS does not decide which
 * ARIA attribute is the right one.
 */
const { subjects, total, metric, period, selected, dark, states, minimal, months, today } = defineProps<{
  subjects: readonly Subject[];
  total: Subject;
  metric: MetricId;
  period: PeriodId;
  selected: string;
  dark: boolean;
  /** Which members are on air, starting soon, or starting later today. */
  states: ReadonlyMap<string, AnnouncementKind>;
  /** In minimal display the rows are numbers to read, not rows to press. */
  minimal: boolean;
  /** The month axis the small charts share. */
  months: readonly string[];
  /** Today in JST, `YYYY-MM-DD`, where the subscriber bars end. */
  today: string;
}>();

const emit = defineEmits<{ select: [id: string] }>();

/** The list's pictures shrink with the row at the narrowest width. */
const avatarSize = 32;

const series = computed(() => tableSeries(metric));
const headings = computed(() => ({
  value: metricDef(metric).head,
  change: metric === 'chatCount' ? '' : periodLabel(period),
}));

function rowStyle(subject: Subject) {
  if (subject.color === null) return chartColors(null, dark);

  return {
    ...chartColors(subject.color, dark),
    '--member-color': memberColor(subject.color, dark),
    '--member-pick': memberColor(subject.color, dark, dark ? 0.22 : 0.16),
  };
}

function press(id: string) {
  if (!minimal) emit('select', id);
}
</script>

<template>
  <div class="ledger">
    <table>
      <colgroup>
        <col />
        <col class="c-value" />
        <col class="c-change" />
        <col class="c-spark" />
      </colgroup>
      <thead>
        <tr>
          <th class="h-name" scope="col">メンバー</th>
          <th scope="col">{{ headings.value }}</th>
          <th scope="col">{{ headings.change }}</th>
          <th class="h-spark" scope="col"></th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="subject in subjects"
          :key="subject.id"
          :style="rowStyle(subject)"
          :aria-selected="selected === subject.id"
          :data-selected="selected === subject.id ? '' : undefined"
          :data-pressable="minimal ? undefined : ''"
          :tabindex="minimal ? undefined : 0"
          @click="press(subject.id)"
          @keydown.enter.prevent="press(subject.id)"
          @keydown.space.prevent="press(subject.id)"
        >
          <td class="c-name">
            <span class="who" :class="{ ended: subject.ended }">
              <span class="rail" aria-hidden="true"></span>
              <MemberAvatar
                :src="subject.avatar"
                :name="subject.name"
                :color="subject.color"
                :size="avatarSize"
                :dark="dark"
              />
              <span class="name-wrap">
                <span class="name">{{ subject.name }}</span>
                <span
                  v-if="states.get(subject.id)"
                  class="state-dot"
                  :data-state="states.get(subject.id)"
                  :title="states.get(subject.id) === 'live' ? '配信中' : '本日開始予定'"
                ></span>
              </span>
            </span>
          </td>
          <td class="c-value n">{{ formatCount(valueOf(subject, metric)) }}</td>
          <td class="c-change n">
            <span class="change" :data-sign="changeSign(deltaOf(subject, metric, period)?.value)">
              {{ metric === 'chatCount' ? '' : formatChange(deltaOf(subject, metric, period)?.value) }}
            </span>
          </td>
          <td class="c-spark">
            <template v-if="series === 'milestones'">
              <CountCurve
                v-if="subject.milestones.length > 0"
                :estimates="
                  monthlyEstimates(
                    subject.milestones,
                    months,
                    subject.counts.subscriberCount,
                    today,
                    subject.activityEndDate,
                    subject.activityStartDate,
                  )
                "
              />
            </template>
            <SparkBars v-else :values="subject.months[series]" />
            <span class="pick" aria-hidden="true"></span>
          </td>
        </tr>
      </tbody>
      <tfoot>
        <tr
          :style="rowStyle(total)"
          :aria-selected="selected === total.id"
          :data-selected="selected === total.id ? '' : undefined"
          :data-pressable="minimal ? undefined : ''"
          :tabindex="minimal ? undefined : 0"
          @click="press(total.id)"
          @keydown.enter.prevent="press(total.id)"
          @keydown.space.prevent="press(total.id)"
        >
          <td class="c-name">
            <span class="who">
              <span class="rail" aria-hidden="true"></span>
              <span class="no-avatar" aria-hidden="true"></span>
              <span class="name total-name">{{ total.name }}</span>
            </span>
          </td>
          <td class="c-value n">{{ formatCount(valueOf(total, metric)) }}</td>
          <td class="c-change n">
            <span class="change" :data-sign="changeSign(deltaOf(total, metric, period)?.value)">
              {{ metric === 'chatCount' ? '' : formatChange(deltaOf(total, metric, period)?.value) }}
            </span>
          </td>
          <td class="c-spark">
            <!-- Announced counts are never added up, so the sum has no milestones to draw. -->
            <SparkBars v-if="series !== 'milestones'" :values="total.months[series]" />
            <span class="pick" aria-hidden="true"></span>
          </td>
        </tr>
      </tfoot>
    </table>
  </div>
</template>

<style scoped>
.ledger {
  min-height: 0;
  overflow: auto;
  border-radius: var(--k-radius);
  background: var(--k-surface);
  box-shadow: var(--k-lift);
}

table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

col.c-value {
  width: 84px;
}

col.c-change {
  width: 70px;
}

col.c-spark {
  width: 36%;
}

thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 9px 6px;
  border-bottom: 1px solid var(--k-line-2);
  background: var(--k-surface-2);
  color: var(--k-text-3);
  font-size: 11.5px;
  font-weight: 600;
  text-align: right;
  white-space: nowrap;
}

thead th.h-name {
  padding-left: 10px;
  text-align: left;
}

thead th.h-spark {
  text-align: left;
}

tbody td,
tfoot td {
  padding: 5px 6px;
  border-bottom: 1px solid var(--k-line);
  font-size: 12.5px;
  vertical-align: middle;
}

tbody tr:last-child td {
  border-bottom: 0;
}

tbody tr[data-pressable],
tfoot tr[data-pressable] {
  cursor: pointer;
}

/* The member's own colour runs in from the rail and is gone before the
   numbers, on every row alike: it tells people apart and nothing else. */
tbody td.c-name {
  background: linear-gradient(to right, color-mix(in srgb, var(--member-color) 16%, transparent), transparent);
}

tbody tr[data-pressable]:hover td {
  background: var(--k-surface-2);
}

tbody tr[data-selected] td {
  background: var(--member-pick, var(--k-surface-2));
}

tbody tr[data-selected] .name {
  color: var(--member-color);
  font-weight: 700;
}

td.c-name {
  padding-left: 0;
}

.who {
  display: grid;
  grid-template-columns: 4px 32px minmax(0, 1fr);
  align-items: center;
  gap: 9px;
  min-height: 32px;
}

.rail {
  width: 4px;
  height: 30px;
  border-radius: 0 2px 2px 0;
  background: var(--member-color, var(--k-accent));
}

/* A member who has finished is told apart by the dotted rail alone: not by
   colour, not by weight, and not by where they sit in the list (#134). */
.who.ended .rail {
  border-right: 4px dotted var(--member-color, var(--k-accent));
  background: none;
}

.who :deep(.avatar) {
  width: 32px;
  height: 32px;
  box-shadow: 0 0 0 2px var(--k-surface);
  transition: transform 0.22s ease;
}

.no-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
}

.name-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  transition: transform 0.22s ease;
}

tbody tr[data-pressable]:hover .who :deep(.avatar) {
  transform: scale(1.15);
}

tbody tr[data-pressable]:hover .name-wrap {
  transform: translateX(3px);
}

.name {
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.25;
  text-overflow: ellipsis;
  overflow-wrap: anywhere;
}

.state-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentcolor;
}

.state-dot[data-state='live'] {
  position: relative;
  color: var(--k-live);
}

.state-dot[data-state='live']::after {
  content: '';
  position: absolute;
  inset: -4px;
  border: 1px solid currentcolor;
  border-radius: 50%;
  opacity: 0.35;
  animation: ledger-breath 3.6s ease-in-out infinite;
}

.state-dot[data-state='soon'] {
  color: var(--k-accent);
}

.state-dot[data-state='today'] {
  color: var(--k-line-2);
}

@keyframes ledger-breath {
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

td.c-value,
td.c-change {
  text-align: right;
  white-space: nowrap;
}

td.c-value {
  font-size: 14.5px;
  font-weight: 700;
}

.change[data-sign='pos'] {
  color: var(--k-ok);
}

.change[data-sign='neg'] {
  color: var(--k-warn);
}

.change[data-sign='zero'] {
  color: var(--k-line-2);
}

td.c-spark {
  position: relative;
  padding-right: 20px;
}

.pick {
  display: none;
}

tr[data-selected] .pick {
  display: block;
  position: absolute;
  top: 2px;
  right: 0;
  bottom: 2px;
  width: 3px;
  border-radius: 2px 0 0 2px;
  background: var(--member-color, var(--k-accent));
}

tfoot td {
  position: sticky;
  bottom: 0;
  z-index: 2;
  border-top: 2px solid var(--k-line-2);
  border-bottom: 0;
  background: color-mix(in srgb, var(--k-accent) 9%, var(--k-surface));
  font-weight: 600;
}

/* Over the relative position the cells above it take for their mark. */
tfoot td.c-spark {
  position: sticky;
}

tfoot tr[data-selected] td {
  background: var(--k-accent-soft);
}

.total-name {
  font-weight: 700;
}

@container (max-width: 1120px) {
  col.c-value {
    width: 76px;
  }

  col.c-change {
    width: 62px;
  }

  col.c-spark {
    width: 30%;
  }
}

@container (max-width: 560px) {
  col.c-value {
    width: 66px;
  }

  col.c-change {
    width: 58px;
  }

  col.c-spark {
    width: 26%;
  }
}

@container (max-width: 430px) {
  thead th,
  tbody td,
  tfoot td {
    padding: 4px;
  }

  col.c-value {
    width: 62px;
  }

  col.c-change {
    width: 52px;
  }

  .who {
    grid-template-columns: 4px 28px minmax(0, 1fr);
    gap: 6px;
  }

  .who :deep(.avatar),
  .no-avatar {
    width: 28px;
    height: 28px;
  }

  .name {
    font-size: 12.5px;
  }

  td.c-value {
    font-size: 13.5px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .who :deep(.avatar),
  .name-wrap {
    transition: none;
  }

  tbody tr[data-pressable]:hover .who :deep(.avatar),
  tbody tr[data-pressable]:hover .name-wrap {
    transform: none;
  }

  .state-dot[data-state='live']::after {
    animation: none;
  }
}

/* A phone, where the names take the room of the chart to stay on two lines. */
@container (max-width: 350px) {
  col.c-change {
    width: 46px;
  }

  col.c-spark {
    width: 19%;
  }

  td.c-spark {
    padding-right: 10px;
  }
}

/* Narrower still, the names take all of it, and then the faces' place too. */
@container (max-width: 270px) {
  col.c-spark {
    width: 6px;
  }

  td.c-spark {
    padding: 0;
  }

  td.c-spark > :not(.pick),
  thead th.h-spark > * {
    display: none;
  }
}

@container (max-width: 220px) {
  .who {
    grid-template-columns: 4px minmax(0, 1fr);
  }

  .who :deep(.avatar),
  .no-avatar {
    display: none;
  }
}
</style>
