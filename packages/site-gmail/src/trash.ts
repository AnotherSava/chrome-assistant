import { fetchExistingMessagesMetadata, modifyMessageLabels, trashMessages, untrashMessages, type MessageMetadata } from "./gmail-api.js";
import { addToLabelIndex, removeFromLabelIndex } from "./cache-db.js";

/** What a delete moved to Trash, with what putting it back takes. */
export interface TrashedMessages {
  ids: string[];
  /** Those that were in the inbox. */
  inboxIds: string[];
  /** The cached label indexes the messages were dropped from: label id → message ids. */
  indexed: Record<string, string[]>;
}

/** Move messages to Trash and drop them from the cached index of every label they carry. */
export async function trashAndUnindex(messages: MessageMetadata[], alsoUnindexFrom: string[] = []): Promise<TrashedMessages> {
  const ids = messages.map((m) => m.id);
  await trashMessages(ids);
  // NONE is the cache's own index of messages without a user label.
  const indexed: Record<string, string[]> = {};
  for (const labelId of new Set(["NONE", ...alsoUnindexFrom, ...messages.flatMap((m) => m.labelIds)])) {
    const removed = await removeFromLabelIndex(labelId, ids);
    if (removed.length > 0) indexed[labelId] = removed;
  }
  return { ids, inboxIds: messages.filter((m) => m.labelIds.includes("INBOX")).map((m) => m.id), indexed };
}

/**
 * trashAndUnindex for messages known only by id, whose labels have to be read first. `listedFrom` names the labels the
 * ids were listed under, since a cached index can still list a message whose label was removed in Gmail, or one deleted
 * permanently there. The latter only leaves those indexes: it is not in the result, so an undo doesn't bring it back.
 */
export async function trashListed(ids: string[], listedFrom: string[]): Promise<TrashedMessages> {
  const trashed = await trashAndUnindex(await fetchExistingMessagesMetadata(ids), listedFrom);
  const gone = ids.filter((id) => !trashed.ids.includes(id));
  for (const labelId of listedFrom) await removeFromLabelIndex(labelId, gone);
  return trashed;
}

/** Take the messages back out of Trash, into the inbox where they were in it. */
export async function restoreTrashed(trashed: TrashedMessages): Promise<void> {
  const inbox = new Set(trashed.inboxIds);
  await modifyMessageLabels(trashed.inboxIds, ["INBOX"], ["TRASH"]);
  await untrashMessages(trashed.ids.filter((id) => !inbox.has(id)));
  for (const [labelId, ids] of Object.entries(trashed.indexed)) await addToLabelIndex(labelId, ids);
}
