import { fetchThreadMessages, searchLabelMessageIds, fetchMessagesListHeaders, modifyMessageLabels } from "./gmail-api.js";
import { removeFromLabelIndex } from "./cache-db.js";

// The Gmail half of muting a groups.io topic: find the topic of the open conversation, and archive
// the topic's mail already in the inbox. groups.io itself stops future mail through the "Mute This
// Topic" link in every message footer; groupsio-confirm.ts answers it.

const MUTE_LINK = /https:\/\/groups\.io\/mt\/\d+\/\d+/;

export interface GroupsIoTopic {
  /** The footer's "Mute This Topic" link; it carries the member's id. */
  muteLink: string;
  /** The list's id from the List-Id header, lowercased, without the display name and angle brackets. */
  listKey: string;
  /** The subject with reply/forward prefixes and the group tag stripped, as shown to the user. */
  subject: string;
  /** Messages of the conversation that are in the inbox. */
  threadInboxIds: string[];
}

/** `"Group name" <18xx.groups.io>` → `18xx.groups.io`. */
function listKey(header: string): string {
  const bracketed = header.match(/<([^>]+)>/);
  return (bracketed ? bracketed[1] : header).trim().toLowerCase();
}

/** Strip any run of `Re:` (also `Re[2]:`), `Fwd:`, `Fw:` and `[group tag]` prefixes, then collapse whitespace. */
function stripSubject(subject: string): string {
  let s = subject.replace(/\s+/g, " ").trim();
  let previous: string;
  do {
    previous = s;
    s = s.replace(/^(re(\[\d+\])?|fwd?)\s*:\s*/i, "").replace(/^\[[^\]]*\]\s*/, "");
  } while (s !== previous);
  return s;
}

/** The key two subjects of one topic share: stripped and case-folded. */
function subjectKey(subject: string): string {
  return stripSubject(subject).toLowerCase();
}

/** The groups.io topic of a conversation, from its newest message that carries a mute link and a List-Id; null when none does. */
export async function inspectConversation(threadId: string): Promise<GroupsIoTopic | null> {
  const messages = await fetchThreadMessages(threadId);
  const newestFirst = [...messages].sort((a, b) => b.date - a.date);
  for (const m of newestFirst) {
    const link = m.bodies.map((body) => body.match(MUTE_LINK)?.[0]).find((found) => found !== undefined);
    if (link && m.listId !== "") {
      return { muteLink: link, listKey: listKey(m.listId), subject: stripSubject(m.subject), threadInboxIds: messages.filter((x) => x.labelIds.includes("INBOX")).map((x) => x.id) };
    }
  }
  return null;
}

/** Remove INBOX from the conversation and from every inbox message with the topic's List-Id and subject. Leaves every other label, UNREAD included. Returns how many messages it archived. */
export async function archiveTopic(topic: GroupsIoTopic): Promise<number> {
  const ids = new Set(topic.threadInboxIds);
  const key = subjectKey(topic.subject);
  if (key !== "") {
    // Gmail's subject: search narrows the candidates; the headers decide, since the search
    // matches words, not the whole subject, and knows nothing of the List-Id.
    const candidates = (await searchLabelMessageIds("INBOX", `subject:"${topic.subject.replace(/"/g, "")}"`)).filter((id) => !ids.has(id));
    const headers = await fetchMessagesListHeaders(candidates);
    for (const h of headers) {
      if (listKey(h.listId) === topic.listKey && subjectKey(h.subject) === key) ids.add(h.id);
    }
  }
  const archived = [...ids];
  if (archived.length === 0) return 0;
  await modifyMessageLabels(archived, [], ["INBOX"]);
  await removeFromLabelIndex("INBOX", archived);
  return archived.length;
}
