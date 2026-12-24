-- Streams settled as having no chat replay because they were asked too soon
-- (#343).
--
-- From 2026-09-10 the chat-replay job had no backlog, so it read each stream
-- 11 to 21 minutes after the end, before YouTube had made the replay, and
-- took the answer for good. Asked again on 2026-12-24, 260 of the 263 settled
-- that way had one. These go back to the queue; the three that have none are
-- settled again when their turn comes.
--
-- Nothing before that day is touched: the 25 streams it left as having no
-- replay were asked again too, and still have none. Nor is a video that can
-- no longer be watched, which the job would only settle again.
--
-- Due in an hour rather than now, because the deploy applies this before it
-- replaces the worker, and the worker still running would settle a stream that
-- ended a moment ago the same way. The rest are safe with either worker, since
-- their replay is there to be read.
--
-- The authors go first. The admin site can settle a video part-way through
-- its count and leave them behind, and a count starting over would add to
-- them.
DELETE FROM chat_author
 WHERE video_id IN (SELECT t.target_id
                      FROM collect_task t
                      JOIN video v ON v.video_id = t.target_id
                     WHERE t.kind = 'chat_replay'
                       AND t.state = 'unavailable'
                       AND v.actual_end_time >= '2026-09-10T00:00:00Z'
                       AND v.chat_message_count IS NULL
                       AND v.availability NOT IN ('private', 'unavailable'));

UPDATE collect_task
   SET state = 'pending',
       attempts = 0,
       cursor = NULL,
       next_attempt_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+1 hour'),
       updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
 WHERE kind = 'chat_replay'
   AND state = 'unavailable'
   AND EXISTS (SELECT 1
                 FROM video v
                WHERE v.video_id = collect_task.target_id
                  AND v.actual_end_time >= '2026-09-10T00:00:00Z'
                  AND v.chat_message_count IS NULL
                  AND v.availability NOT IN ('private', 'unavailable'));
