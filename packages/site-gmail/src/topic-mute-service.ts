import { errorText } from "@core/error-display.js";
import { GmailApiError } from "./gmail-api.js";
import { archiveTopic, inspectConversation, type GroupsIoTopic } from "./topic-mute.js";
import { GROUPS_IO_ORIGIN, muteOnGroupsIo, showGroupsIoTab, type ConfirmOutcome } from "./groupsio-confirm.js";

// The service worker's end of the Mute topic button that gmail-mute-button.ts puts on the Gmail
// page. The content script can reach neither the Gmail API nor chrome.permissions, so it asks here.

export type TopicMuteRequest =
  | { type: "inspectGroupsIoTopic"; threadId: string }
  | { type: "muteGroupsIoTopic"; threadId: string }
  | { type: "showGroupsIoTab"; tabId: number };

export type ShowTabReply = { ok: true } | { ok: false; error: string };

export type InspectReply = { ok: true; topic: GroupsIoTopic | null } | { ok: false; error: string };

/** `archived` is null when the failure came before anything was archived. */
export type MuteReply =
  | { ok: true; subject: string; archived: number; outcome: ConfirmOutcome }
  | { ok: false; error: string; archived: number | null };

function isTopicMuteRequest(message: unknown): message is TopicMuteRequest {
  const m = message as { type?: unknown; threadId?: unknown; tabId?: unknown } | null;
  if (m?.type === "showGroupsIoTab") return typeof m.tabId === "number";
  return (m?.type === "inspectGroupsIoTopic" || m?.type === "muteGroupsIoTopic") && typeof m.threadId === "string";
}

async function inspect(threadId: string): Promise<InspectReply> {
  try {
    return { ok: true, topic: await inspectConversation(threadId) };
  } catch (err) {
    // The token is the Chrome profile's account, but the content script runs in every Gmail tab.
    // A thread the token's mailbox doesn't hold is one shown in another account's tab: no button there.
    if (err instanceof GmailApiError && err.status === 404) return { ok: true, topic: null };
    return { ok: false, error: errorText(err) };
  }
}

async function showTab(tabId: number): Promise<ShowTabReply> {
  try {
    await showGroupsIoTab(tabId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errorText(err) };
  }
}

async function mute(threadId: string, permission: Promise<boolean>): Promise<MuteReply> {
  let archived: number | null = null;
  try {
    // Read the thread again: messages may have arrived since the button appeared.
    const topic = await inspectConversation(threadId);
    if (!topic) return { ok: false, error: "the conversation no longer carries a groups.io mute link", archived };
    archived = await archiveTopic(topic);
    return { ok: true, subject: topic.subject, archived, outcome: await muteOnGroupsIo(topic.muteLink, topic.subject, permission) };
  } catch (err) {
    return { ok: false, error: errorText(err), archived };
  }
}

/** A chrome.runtime.onMessage listener: answers the button's requests and leaves every other message alone. */
export function handleTopicMuteMessage(message: unknown, reply: (response: InspectReply | MuteReply | ShowTabReply) => void): boolean {
  if (!isTopicMuteRequest(message)) return false;
  if (message.type === "muteGroupsIoTopic") {
    // Chrome hands the click's user gesture to this listener for its synchronous turn only, so
    // the permission request starts before any await. muteOnGroupsIo awaits it after the archive
    // and reports a refusal; the empty catch only stops a refusal nothing awaits, when the archive
    // fails first, from surfacing as an unhandled rejection.
    const permission = chrome.permissions.request({ origins: [GROUPS_IO_ORIGIN] });
    permission.catch(() => {});
    void mute(message.threadId, permission).then(reply);
  } else if (message.type === "showGroupsIoTab") {
    void showTab(message.tabId).then(reply);
  } else {
    void inspect(message.threadId).then(reply);
  }
  return true;
}
