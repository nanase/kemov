<script setup lang="ts">
import { computed } from 'vue';

import MemberAvatar from '@/parts/MemberAvatar.vue';
import { latestLabel, MILESTONE_EMPTY, MILESTONE_FAILED, type MilestoneStatus } from '@/lib/milestones';
import { formatCount } from '@/lib/numberFormat';

import type { Cumulative } from '../model';
import type { Channel, SubscriberMilestone } from '@/type/api';

/**
 * Who this is, and the six figures that only ever grow.
 *
 * A member who has finished is told apart by the dotted border round their
 * activity span and by nothing else (#136): not greyed out, not faded, not
 * moved. Their picture keeps the same ring in their own colour as everybody
 * else's.
 */
const { channel, totals, dark, milestones, milestoneStatus } = defineProps<{
  channel: Channel;
  totals: Cumulative;
  dark: boolean;
  /** This member's published milestones, oldest first. */
  milestones: readonly SubscriberMilestone[];
  milestoneStatus: MilestoneStatus;
}>();

const span = computed(() =>
  channel.activityEndDate === null
    ? `${channel.activityStartDate} から`
    : `${channel.activityStartDate} → ${channel.activityEndDate}`,
);

/**
 * What stands under the subscriber count: the newest milestone, which is the
 * last time somebody put a date to the count (#225).
 *
 * Nothing recorded and nothing read are said in different words, and the
 * second is left empty while it is still being read. A count that is not
 * known is never written as a flat line or as zero.
 */
const subscriberNote = computed(() => {
  if (milestoneStatus === 'loading') return { text: '', pending: false, whole: '' };
  if (milestoneStatus === 'failed') return { text: MILESTONE_FAILED, pending: true, whole: '' };

  const last = milestones.at(-1);

  return last === undefined
    ? { text: MILESTONE_EMPTY, pending: true, whole: '' }
    : { text: latestLabel(last), pending: false, whole: last.reachedDate };
});

const figures = computed(() => [
  {
    key: '登録者数',
    value: formatCount(totals.subscriberCount),
    unit: '',
    note: subscriberNote.value.text,
    pending: subscriberNote.value.pending,
    whole: subscriberNote.value.whole,
  },
  { key: '総再生数', value: formatCount(totals.viewCount), unit: '', note: 'チャンネル全体', pending: false },
  {
    key: '活動日数',
    value: formatCount(totals.activityDays),
    unit: '日',
    note: span.value,
    pending: false,
  },
  {
    key: '総高評価数',
    value: formatCount(totals.likeCount),
    unit: '',
    note: `${formatCount(totals.likeRated)} / ${formatCount(totals.videoCount)} 本`,
    pending: false,
  },
  {
    key: '総コメント数',
    value: formatCount(totals.commentCount),
    unit: '',
    note: `${formatCount(totals.commentRated)} / ${formatCount(totals.videoCount)} 本`,
    pending: false,
  },
  {
    key: '公開中の本数',
    value: formatCount(totals.videoCount),
    unit: '本',
    note: `配信 ${totals.byKind.streaming} ・ 動画 ${totals.byKind.video} ・ ショート ${totals.byKind.shorts}`,
    pending: false,
  },
]);
</script>

<template>
  <div class="mv-panel identity">
    <div class="who">
      <div class="id">
        <MemberAvatar :src="channel.thumbnailUrl" :name="channel.name" :color="channel.color.key" :size="92" :dark />
        <div class="names">
          <div class="name">{{ channel.name }}</div>
          <div v-if="channel.globalname" class="global">{{ channel.globalname }}</div>
          <div>
            <span class="span mv-n" :class="{ ended: channel.activityEndDate !== null }">{{ span }}</span>
          </div>
          <div class="links">
            <a
              v-if="channel.customUrl"
              class="link"
              :href="`https://www.youtube.com/${channel.customUrl}`"
              target="_blank"
              rel="noopener"
              aria-label="YouTube"
              title="YouTube"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <rect
                  x="0.9"
                  y="2.6"
                  width="14.2"
                  height="10.8"
                  rx="3.2"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                />
                <path d="M6.6 5.6 L11.1 8 L6.6 10.4 Z" fill="currentColor" />
              </svg>
            </a>
            <a
              v-if="channel.twitter"
              class="link"
              :href="`https://x.com/${channel.twitter}`"
              target="_blank"
              rel="noopener"
              aria-label="X"
              title="X"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
                />
              </svg>
            </a>
          </div>
        </div>
      </div>
      <dl class="totals">
        <div v-for="figure in figures" :key="figure.key" class="total">
          <dt>{{ figure.key }}</dt>
          <dd class="value mv-n">
            {{ figure.value }}<small v-if="figure.unit"> {{ figure.unit }}</small>
          </dd>
          <dd class="note mv-n" :class="{ pending: figure.pending }">
            <template v-if="figure.whole"
              >{{ figure.note.slice(0, -figure.whole.length) }}<span class="whole">{{ figure.whole }}</span></template
            >
            <template v-else>{{ figure.note }}</template>
          </dd>
        </div>
      </dl>
    </div>
  </div>
</template>

<style scoped>
/* The member's own colour, thinning out before it reaches the figures. */
.identity {
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--mv-key) 20%, transparent), transparent 62%), var(--k-surface);
}

.who {
  display: flex;
  gap: 16px;
  align-items: center;
  padding: 16px;
}

.id {
  display: flex;
  flex: none;
  gap: 14px;
  align-items: center;
  width: 286px;
  min-width: 0;
}

.id :deep(.avatar) {
  width: 92px;
  height: 92px;
  margin: 6px;
  box-shadow:
    0 0 0 3px var(--k-surface),
    0 0 0 6px var(--mv-key);
}

.names {
  min-width: 0;
}

/* Read whole, on a second line where it has to be: before the brackets of a
   name that has them rather than inside a word. */
.name {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
  word-break: keep-all;
  overflow-wrap: anywhere;
}

.global {
  overflow: hidden;
  color: var(--k-text-3);
  font-size: 10.5px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.span {
  display: inline-block;
  color: var(--k-text-2);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
}

/* The one mark that says a member has finished. Nothing else changes (#136). */
.span.ended {
  margin-left: -5px;
  padding: 0 5px;
  border: 1px dotted var(--k-line-2);
  border-radius: 3px;
}

.links {
  display: flex;
  gap: 6px;
  align-items: center;
  margin-top: 5px;
}

/* A link out. The member's colour is on the picture, not here. */
.link {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 1px solid var(--k-line);
  border-radius: 50%;
  background: var(--k-surface);
  color: var(--k-text-2);
}

.link:hover {
  border-color: var(--mv-key);
  color: var(--k-text);
}

.link svg {
  display: block;
  width: 12px;
  height: 12px;
}

.totals {
  display: grid;
  flex: 1 1 0;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 16px;
  min-width: 0;
  margin: 0;
}

.total {
  min-width: 0;
}

.total dt {
  overflow: hidden;
  color: var(--k-text-2);
  font-size: 11px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.total dd {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.value {
  color: var(--k-figure);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.4;
}

.value small {
  color: var(--k-text-3);
  font-size: 11px;
  font-weight: 400;
}

/* Read whole: a date or a count cut short says something else. */
.total .note {
  color: var(--k-text-2);
  font-size: 10.5px;
  line-height: 1.3;
  white-space: normal;
  overflow-wrap: anywhere;
}

/* The hyphens of a date are places a line could break; it stays in one piece. */
.note .whole {
  white-space: nowrap;
}

/* Not recorded, rather than recorded as nothing. */
.note.pending {
  display: inline-block;
  max-width: 100%;
  border-bottom: 1px dotted var(--k-line-2);
}

@container (max-width: 720px) {
  .who {
    flex-wrap: wrap;
    align-items: flex-start;
  }

  .id {
    flex: 1 1 100%;
    width: auto;
  }

  .totals {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* A phone, where the portrait gives the name the room for one line. */
@container (max-width: 350px) {
  .id {
    gap: 10px;
  }

  .id :deep(.avatar) {
    width: 72px;
    height: 72px;
  }

  .span {
    white-space: normal;
  }

  .name {
    font-size: 17px;
  }
}

/* A phone with the text enlarged. */
@container (max-width: 240px) {
  .totals {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
