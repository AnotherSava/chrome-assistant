import { errorText } from "@core/error-display.js";
import { nullIfNotInMailbox } from "./gmail-api.js";
import { inspectSameSubject, trashSameSubject, type SameSubject } from "./subject-delete.js";
import { restoreTrashed, type TrashedMessages } from "./trash.js";

// The service worker's end of the Delete same subject button (gmail-delete-button.ts), whose content
// script has no Gmail API token.

export type SubjectDeleteRequest =
  | { type: "inspectSameSubject"; threadId: string }
  | { type: "trashSameSubject"; threadId: string }
  | { type: "restoreSameSubject"; trashed: TrashedMessages };

export type InspectSubjectReply = { ok: true; found: SameSubject | null } | { ok: false; error: string };
export type TrashReply = { ok: true; trashed: TrashedMessages } | { ok: false; error: string };
export type RestoreReply = { ok: true } | { ok: false; error: string };

function isSubjectDeleteRequest(message: unknown): message is SubjectDeleteRequest {
  const m = message as { type?: unknown; threadId?: unknown; trashed?: unknown } | null;
  if (m?.type === "restoreSameSubject") return typeof m.trashed === "object" && m.trashed !== null;
  return (m?.type === "inspectSameSubject" || m?.type === "trashSameSubject") && typeof m.threadId === "string";
}

async function answer(request: SubjectDeleteRequest, labelIndexChanged: () => void): Promise<InspectSubjectReply | TrashReply | RestoreReply> {
  try {
    switch (request.type) {
      case "inspectSameSubject":
        return { ok: true, found: await nullIfNotInMailbox(inspectSameSubject(request.threadId)) };
      case "trashSameSubject": {
        const trashed = await trashSameSubject(request.threadId);
        if (!trashed) return { ok: false, error: "the conversation no longer holds a calendar notification" };
        labelIndexChanged();
        return { ok: true, trashed };
      }
      case "restoreSameSubject":
        await restoreTrashed(request.trashed);
        labelIndexChanged();
        return { ok: true };
    }
  } catch (err) {
    return { ok: false, error: errorText(err) };
  }
}

/** A chrome.runtime.onMessage listener: answers the button's requests and leaves every other message alone. `labelIndexChanged` is called once a delete or restore has updated the cached label indexes. */
export function handleSubjectDeleteMessage(message: unknown, reply: (response: InspectSubjectReply | TrashReply | RestoreReply) => void, labelIndexChanged: () => void): boolean {
  if (!isSubjectDeleteRequest(message)) return false;
  void answer(message, labelIndexChanged).then(reply);
  return true;
}
