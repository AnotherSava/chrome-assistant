import { fetchMessagesMetadata, fetchThreadMetadata, searchLabelMessageIds, type MessageMetadata } from "./gmail-api.js";
import { trashAndUnindex, type TrashedMessages } from "./trash.js";

// Delete same subject: move the open conversation, and every other message its sender sent under the
// same subject, to Trash. Limited to Google Calendar's notifications.

/** The one sender the button works for. SENDER_SELECTOR in gmail-delete-button.ts carries a copy. */
const SENDER = "calendar-notification@google.com";

export interface SameSubject {
  /** The part of the subject that is compared, as shown to the user. */
  subject: string;
}

/** `"Google Calendar" <calendar-notification@google.com>` → the address, lowercased. */
function address(from: string): string {
  return (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
}

/**
 * The subject up to its date: `Notification: Water plants @ Tue 29 Dec 2026 13:00 - 14:00 (PST) (…)` →
 * `Notification: Water plants`. Each occurrence of a periodic event has its own date there, so whole
 * subjects never repeat. Cut at the last ` @ `, since an event's title can hold one too, and cutting
 * inside the title would match other events.
 */
function comparedSubject(subject: string): string {
  const at = subject.lastIndexOf(" @ ");
  return (at === -1 ? subject : subject.slice(0, at)).trim();
}

function fromSender(message: MessageMetadata): boolean {
  return address(message.from) === SENDER;
}

/** The messages of a thread that are neither in Trash nor in Spam, and the subject to delete by, from the newest one the sender sent; null when there is none. */
async function readConversation(threadId: string): Promise<{ messages: MessageMetadata[]; subject: string } | null> {
  const messages = (await fetchThreadMetadata(threadId)).filter((m) => !m.labelIds.includes("TRASH") && !m.labelIds.includes("SPAM"));
  const newest = messages.filter(fromSender).sort((a, b) => b.date - a.date)[0];
  const subject = newest ? comparedSubject(newest.subject) : "";
  return subject === "" ? null : { messages, subject };
}

export async function inspectSameSubject(threadId: string): Promise<SameSubject | null> {
  const conversation = await readConversation(threadId);
  return conversation && { subject: conversation.subject };
}

/** Move the conversation and every message from the sender with the same compared subject, archived ones included, to Trash; null when the conversation no longer qualifies. */
export async function trashSameSubject(threadId: string): Promise<TrashedMessages | null> {
  const conversation = await readConversation(threadId);
  if (!conversation) return null;
  const { messages, subject } = conversation;
  const known = new Set(messages.map((m) => m.id));
  // Gmail's subject: search matches a run of words anywhere in the subject, so it only narrows the
  // candidates and the headers decide. It leaves out Trash and Spam.
  const candidates = (await searchLabelMessageIds(null, `from:${SENDER} subject:"${subject.replace(/"/g, " ")}"`)).filter((id) => !known.has(id));
  const matches = (await fetchMessagesMetadata(candidates)).filter((m) => fromSender(m) && comparedSubject(m.subject) === subject);
  return trashAndUnindex([...messages, ...matches]);
}
