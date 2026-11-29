import { mount } from '@vue/test-utils';

import type { SubscriberMilestone } from '@/type/api';
import MilestoneCard from '@/parts/MilestoneCard.vue';
import MilestonePoint from '@/parts/MilestonePoint.vue';

/**
 * A count a listener read off the channel page (#318) is shown on the public
 * site just as a listener's post is - the same label, the same mark and no
 * link (the owner's call). The page with it looks as it did before.
 */

const milestone = (announcedBy: SubscriberMilestone['announcedBy']): SubscriberMilestone => ({
  milestoneId: 1,
  channelId: 'UCaaa',
  datePrecision: 'day',
  reachedDate: '2026-11-28',
  subscriberCount: 150000,
  announcedBy,
  event: null,
  // The public JSON has none for either; a card must not link one even so.
  sources: [{ url: 'https://x.com/listener/status/1', title: null }],
});

describe('a count read off the channel page', () => {
  test('has the card of a listener post', () => {
    const card = (by: SubscriberMilestone['announcedBy']) =>
      mount(MilestoneCard, { props: { milestone: milestone(by) } });

    expect(card('channel_page').html()).toEqual(card('listener').html());
    expect(card('channel_page').get('.by').text()).toBe('リスナーの投稿');
    expect(card('channel_page').find('.sources').exists()).toBe(false);
  });

  test('has the point of a listener post', () => {
    const point = (by: SubscriberMilestone['announcedBy']) =>
      mount(MilestonePoint, { props: { milestone: milestone(by), major: true, expanded: false, controls: 'card' } });

    expect(point('channel_page').html()).toEqual(point('listener').html());
    expect(point('channel_page').attributes('data-by')).toBe('listener');
  });
});
