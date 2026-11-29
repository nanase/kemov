import { reactive, shallowRef } from 'vue';

import type { Member, NewMemberFields } from './members';

/**
 * The メンバー list's unsaved changes (#211): the members added and the order
 * the list was moved to. Nothing here is written until the screen's own 保存,
 * which sends both in one request, so what the public site reads is never a
 * half-moved list.
 *
 * Module scope rather than the page's own state, so that going to another
 * screen and back does not silently throw the changes away. Closing the tab
 * or loading the page again still does, so the browser is asked to confirm
 * that while there is a draft, from any screen (`warnWhileDraft`).
 */
export const draft = reactive<{
  /** In the order they were added. */
  added: NewMemberFields[];
  /** Every member's id in the order to show them, or null while the order has not been touched. */
  order: string[] | null;
}>({ added: [], order: null });

export function clearDraft(): void {
  draft.added = [];
  draft.order = null;
}

/** Whether the draft holds anything, as far as can be told without the saved order: an order moved back to it still counts. */
function hasDraft(): boolean {
  return draft.added.length > 0 || draft.order !== null;
}

/**
 * The list's 保存 while it is under way (#323), kept here rather than on the
 * screen for the same reason as `draft`: the screen can be left and opened
 * again before it is answered, and the screen opened again must neither send
 * the same members a second time nor go on showing them as unsaved. It
 * resolves once the save is answered, with the saved list as it was sent, or
 * null when the save was refused.
 */
export const listSave = shallowRef<Promise<Member[] | null> | null>(null);

/**
 * Marks the list's 保存 as under way, until the returned function is called
 * with how it ended: what `savedAfterListSave` made of the sent list, or null.
 */
export function startListSave(): (sent: Member[] | null) => void {
  let finish!: (sent: Member[] | null) => void;
  const answered = new Promise<Member[] | null>((resolve) => (finish = resolve));

  listSave.value = answered;

  return (sent) => {
    if (listSave.value === answered) listSave.value = null;
    finish(sent);
  };
}

let unsaved: () => boolean = hasDraft;
let listening = false;

/**
 * Has the browser confirm closing the tab or loading the page again while
 * the draft is unsaved - from any screen, not only the メンバー one: the page
 * is loaded again from another screen too (#320). `openCheck` is the open
 * screen's own test, which knows the saved order; the returned function hands
 * the test back to `hasDraft` when the screen closes. Only the browser's own
 * sentence is shown.
 */
export function warnWhileDraft(openCheck: () => boolean): () => void {
  unsaved = openCheck;

  if (!listening) {
    window.addEventListener('beforeunload', (event) => {
      if (unsaved()) event.preventDefault();
    });
    listening = true;
  }

  return () => {
    if (unsaved === openCheck) unsaved = hasDraft;
  };
}
