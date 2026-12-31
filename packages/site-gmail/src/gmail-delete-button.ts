import type { SameSubject } from "./subject-delete.js";
import type { TrashedMessages } from "./trash.js";
import type { InspectSubjectReply, RestoreReply, TrashReply } from "./subject-delete-service.js";
import { errorText, GMAIL_DELETE, installToolbarButton, plural, pressGmailButton, recovery, send, showToast, visible } from "./gmail-page.js";

// The "Delete same subject" button above an open conversation from the calendar notification sender,
// with what the click did shown in a toast that offers Undo. The work happens in the service worker
// (subject-delete-service.ts).

/** A message's sender on an open conversation. The address is a copy of SENDER in subject-delete.ts, which runs in the service worker: importing it would make a chunk both bundles share, which a classic script can't load. */
const SENDER_SELECTOR = '.gD[email="calendar-notification@google.com"]';
const RESTORED_TOAST_MS = 10000;

async function restore(trashed: TrashedMessages, subject: string): Promise<void> {
  showToast(`Restoring "${subject}"…`);
  let reply: RestoreReply;
  try {
    reply = await send<RestoreReply>({ type: "restoreSameSubject", trashed });
  } catch (err) {
    reply = { ok: false, error: errorText(err) };
  }
  if (reply.ok) showToast(`Restored ${plural(trashed.ids.length, "message")} of "${subject}".`, { hideAfterMs: RESTORED_TOAST_MS });
  else showToast(`Couldn't restore "${subject}": ${reply.error}.`, { error: true, action: recovery(reply.error, { label: "Try again", run: () => void restore(trashed, subject) }) });
}

async function deleteSameSubject(threadId: string, { subject }: SameSubject, retry: () => void): Promise<void> {
  showToast(`Deleting "${subject}"…`);
  let reply: TrashReply;
  try {
    reply = await send<TrashReply>({ type: "trashSameSubject", threadId });
  } catch (err) {
    reply = { ok: false, error: errorText(err) };
  }
  if (!reply.ok) {
    showToast(`Couldn't delete "${subject}": ${reply.error}.`, { error: true, action: recovery(reply.error, { label: "Try again", run: retry }) });
    return;
  }
  const { trashed } = reply;
  pressGmailButton(threadId, GMAIL_DELETE);
  // No timeout: it holds the only one-click way back. The next toast from either button still replaces it, Undo included.
  showToast(`Moved ${plural(trashed.ids.length, "message")} of "${subject}" to Trash.`, { action: { label: "Undo", run: () => void restore(trashed, subject) } });
}

installToolbarButton<SameSubject>({
  attribute: "data-assistant-delete-same-subject",
  label: "Delete same subject",
  hint: ({ subject }) => `Move this conversation and every calendar notification titled "${subject}" to Trash`,
  worthInspecting: () => visible(SENDER_SELECTOR) !== undefined,
  inspect: async (threadId) => {
    const reply = await send<InspectSubjectReply>({ type: "inspectSameSubject", threadId });
    if (!reply.ok) throw new Error(reply.error);
    return reply.found;
  },
  inspectFailed: (error) => `Couldn't check this conversation for a calendar notification: ${error}.`,
  placementFailed: "This conversation is a calendar notification, but the extension couldn't find Gmail's Delete button to put Delete same subject beside.",
  run: deleteSameSubject,
});
