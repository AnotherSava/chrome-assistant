import type { GroupsIoTopic } from "./topic-mute.js";
import type { ConfirmOutcome } from "./groupsio-confirm.js";
import type { InspectReply, MuteReply, ShowTabReply } from "./topic-mute-service.js";
import { errorText, installToolbarButton, plural, pressGmailButton, recovery, send, showToast } from "./gmail-page.js";

// The "Mute topic" button above an open conversation that is a groups.io topic, with what the click
// did shown in a toast. The work happens in the service worker (topic-mute-service.ts).

/** The page listing the member's muted topics across all their groups, from groups.io's Topics home page help. */
const MUTED_TOPICS_URL = "https://groups.io/topics?m=1";
/** The "Mute This Topic" link in a groups.io message footer. */
const MUTE_LINK_SELECTOR = 'a[href^="https://groups.io/mt/"]';
/** The `act` number of Gmail's Archive button. */
const GMAIL_ARCHIVE = "7";
const SUCCESS_TOAST_MS = 10000;

function outcomeText(outcome: ConfirmOutcome): string {
  switch (outcome.kind) {
    case "muted":
      return outcome.notice === null ? "Muted on groups.io." : `Muted on groups.io ("${outcome.notice}").`;
    case "declined":
      return "Without access to groups.io the extension can't answer its question: confirm the mute on the groups.io tab.";
    case "login":
      return "groups.io asks you to log in on its tab, and asks the mute question after.";
    case "unexpected":
      return outcome.tabId === null ? `Not muted on groups.io: ${outcome.reason}.` : `Not muted on groups.io: ${outcome.reason}. The groups.io tab is left open.`;
  }
}

/** The groups.io tab a mute left open, which stays behind the Gmail tab so this toast is seen. */
function leftOpenTab(outcome: ConfirmOutcome): number | null {
  return outcome.kind === "muted" ? null : outcome.tabId;
}

function showGroupsIoTab(tabId: number): void {
  send<ShowTabReply>({ type: "showGroupsIoTab", tabId })
    .then((reply) => { if (!reply.ok) showToast(`Couldn't show the groups.io tab: ${reply.error}.`, { error: true }); })
    .catch((err: unknown) => showToast(`Couldn't show the groups.io tab: ${errorText(err)}.`, { error: true }));
}

function showMuteReply(reply: MuteReply, subject: string, retry: () => void): void {
  const tryAgain = { label: "Try again", run: retry };
  if (reply.ok) {
    const muted = reply.outcome.kind === "muted";
    const tabId = leftOpenTab(reply.outcome);
    showToast(`Archived ${plural(reply.archived, "message")} of "${reply.subject}". ${outcomeText(reply.outcome)}`, { error: !muted, link: { label: "Muted topics", href: MUTED_TOPICS_URL }, action: tabId === null ? undefined : { label: "Show groups.io tab", run: () => showGroupsIoTab(tabId) }, hideAfterMs: muted ? SUCCESS_TOAST_MS : undefined });
  } else if (reply.archived !== null) {
    showToast(`Archived ${plural(reply.archived, "message")} of "${subject}", but couldn't mute it on groups.io: ${reply.error}.`, { error: true, action: recovery(reply.error, tryAgain) });
  } else {
    showToast(`Couldn't mute "${subject}": ${reply.error}.`, { error: true, action: recovery(reply.error, tryAgain) });
  }
}

/** Sends the message in the click's own turn, since Chrome passes the gesture on with it and the service worker spends it on the groups.io permission request. */
async function muteTopic(threadId: string, topic: GroupsIoTopic, retry: () => void): Promise<void> {
  showToast(`Muting "${topic.subject}"…`);
  try {
    const reply = await send<MuteReply>({ type: "muteGroupsIoTopic", threadId });
    if (reply.ok || reply.archived !== null) pressGmailButton(threadId, GMAIL_ARCHIVE);
    showMuteReply(reply, topic.subject, retry);
  } catch (err) {
    showMuteReply({ ok: false, error: errorText(err), archived: null }, topic.subject, retry);
  }
}

installToolbarButton<GroupsIoTopic>({
  attribute: "data-assistant-mute-topic",
  label: "Mute topic",
  hint: (topic) => `Archive this topic's mail in the inbox and mute "${topic.subject}" on groups.io`,
  worthInspecting: () => document.querySelector(MUTE_LINK_SELECTOR) !== null,
  inspect: async (threadId) => {
    const reply = await send<InspectReply>({ type: "inspectGroupsIoTopic", threadId });
    if (!reply.ok) throw new Error(reply.error);
    return reply.topic;
  },
  inspectFailed: (error) => `Couldn't check this conversation for a groups.io topic: ${error}.`,
  placementFailed: "This conversation is a groups.io topic, but the extension couldn't find Gmail's Delete button to put Mute topic beside.",
  run: muteTopic,
});
