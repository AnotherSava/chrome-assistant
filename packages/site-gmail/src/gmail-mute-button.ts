import type { GroupsIoTopic } from "./topic-mute.js";
import type { ConfirmOutcome } from "./groupsio-confirm.js";
import type { InspectReply, MuteReply, ShowTabReply, TopicMuteRequest } from "./topic-mute-service.js";

// Content script on Gmail: a "Mute topic" button in the toolbar above an open conversation that is a
// groups.io topic, with what the click did shown in a toast at the bottom left. The work happens in
// the service worker (topic-mute-service.ts). Chrome loads a content script as a classic script, so
// this file imports types only; vite.config.ts fails the build if the bundle imports anything.
//
// Gmail's markup, read from a saved conversation page on 2026-12-21: the conversation toolbar is
// [gh="mtb"]; its button groups are .G-Ni, and Archive/Spam/Delete share the one holding [act="10"]
// (Delete). A button is div.T-I[role=button] around a div.Bn text label (the account shows text
// labels), and Gmail's script adds T-I-JW to it on hover. The subject heading h2.hP carries the API
// thread id in data-legacy-thread-id. The footer's link is a[href^="https://groups.io/mt/"].

/** The page listing the member's muted topics across all their groups, from groups.io's Topics home page help. */
const MUTED_TOPICS_URL = "https://groups.io/topics?m=1";
const MUTE_LINK_SELECTOR = 'a[href^="https://groups.io/mt/"]';
const BUTTON_GROUP_ATTRIBUTE = "data-assistant-mute-topic";
const SYNC_DELAY_MS = 200;
const SUCCESS_TOAST_MS = 10000;

interface OpenConversation { threadId: string; toolbar: HTMLElement }

/** What is known about the open conversation. `checked` is set once its thread has been sent for inspection. */
let current: { threadId: string; checked: boolean; topic: GroupsIoTopic | null; placementFailed: boolean } | null = null;
let busy = false;
let syncTimer: ReturnType<typeof setTimeout> | null = null;

function visible<T extends HTMLElement>(selector: string): T | undefined {
  return [...document.querySelectorAll<T>(selector)].find((el) => el.checkVisibility());
}

function openConversation(): OpenConversation | null {
  const threadId = visible("h2.hP[data-legacy-thread-id]")?.dataset.legacyThreadId;
  const toolbar = visible('[gh="mtb"]');
  return threadId && toolbar ? { threadId, toolbar } : null;
}

/** What a content script orphaned by an extension reload or update says: it can no longer reach the extension, and only a fresh page gets the new script. */
const RELOAD_GMAIL = "the extension was reloaded or updated after this Gmail tab opened, so reload the tab";

/** errorText from core/error-display.ts plus the reload hint; a copy because a classic content script cannot import it at runtime. */
function errorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return /Extension context invalidated/i.test(text) ? RELOAD_GMAIL : text;
}

/** Always answers with a promise. In an orphaned content script chrome.runtime.id is gone and sendMessage throws synchronously, which would otherwise escape the caller's promise chain. The message still goes out in the caller's turn, which the click's gesture needs. */
function send<T>(request: TopicMuteRequest): Promise<T> {
  try {
    if (chrome.runtime?.id === undefined) throw new Error("Extension context invalidated.");
    return chrome.runtime.sendMessage(request) as Promise<T>;
  } catch (err) {
    return Promise.reject(err);
  }
}

/** The toast action for a failure: reload the page when the extension is out of reach, else `retry`. */
function recovery(error: string, retry: ToastAction): ToastAction {
  return error === RELOAD_GMAIL ? { label: "Reload", run: () => location.reload() } : retry;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// --- Toast -----------------------------------------------------------------------------------

interface ToastAction { label: string; run: () => void }
interface ToastOptions { error?: boolean; action?: ToastAction; link?: { label: string; href: string }; hideAfterMs?: number }

const TOAST_STYLE = `
  .toast { position: fixed; left: 24px; bottom: 24px; z-index: 2147483647; display: flex; align-items: center; gap: 12px; max-width: 560px; padding: 12px 16px; border-radius: 4px; background: #323232; color: #fff; font: 14px/20px "Google Sans", Roboto, Arial, sans-serif; box-shadow: 0 3px 5px -1px rgba(0,0,0,.2), 0 6px 10px rgba(0,0,0,.14); }
  .toast.error { border-left: 4px solid #f28b82; }
  .text { flex: 1; }
  button, a { flex: none; background: none; border: none; padding: 0; color: #8ab4f8; font: inherit; font-weight: 500; cursor: pointer; text-decoration: none; }
  button.close { color: #bbb; font-size: 18px; }
`;

let toastHost: HTMLElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function hideToast(): void {
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = null;
  toastHost?.remove();
  toastHost = null;
}

function showToast(text: string, options: ToastOptions = {}): void {
  hideToast();
  toastHost = document.createElement("div");
  toastHost.setAttribute("data-assistant-toast", "");
  const root = toastHost.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = TOAST_STYLE;
  const toast = document.createElement("div");
  toast.className = options.error ? "toast error" : "toast";
  toast.setAttribute("role", options.error ? "alert" : "status");
  const label = document.createElement("span");
  label.className = "text";
  label.textContent = text;
  toast.append(label);
  if (options.link) {
    const link = document.createElement("a");
    link.href = options.link.href;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = options.link.label;
    toast.append(link);
  }
  if (options.action) {
    const { run } = options.action;
    const action = document.createElement("button");
    action.textContent = options.action.label;
    action.addEventListener("click", () => { hideToast(); run(); });
    toast.append(action);
  }
  const close = document.createElement("button");
  close.className = "close";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close");
  close.addEventListener("click", hideToast);
  toast.append(close);
  root.append(style, toast);
  document.body.append(toastHost);
  if (options.hideAfterMs !== undefined) toastTimer = setTimeout(hideToast, options.hideAfterMs);
}

// --- Muting ----------------------------------------------------------------------------------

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

/** The archive goes through the API, which the open Gmail page only learns of at its next sync. Pressing Gmail's own Archive on the conversation updates the page now and returns to the list. Gmail's buttons act on mousedown/mouseup, not on click alone. */
function pressGmailArchive(threadId: string): void {
  const open = openConversation();
  if (open?.threadId !== threadId) return;
  const archive = open.toolbar.querySelector<HTMLElement>('[act="7"]');
  for (const type of ["mousedown", "mouseup", "click"]) archive?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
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

/** Runs inside the click (or the toast's Try again click): the message must go out in the same turn, since Chrome passes the gesture on with it and the service worker spends it on the groups.io permission request. */
function muteTopic(threadId: string, topic: GroupsIoTopic): void {
  if (busy) return;
  busy = true;
  renderBusy();
  showToast(`Muting "${topic.subject}"…`);
  const retry = (): void => muteTopic(threadId, topic);
  send<MuteReply>({ type: "muteGroupsIoTopic", threadId })
    .then((reply) => {
      if (reply.ok || reply.archived !== null) pressGmailArchive(threadId);
      showMuteReply(reply, topic.subject, retry);
    })
    .catch((err: unknown) => showMuteReply({ ok: false, error: errorText(err), archived: null }, topic.subject, retry))
    .finally(() => { busy = false; renderBusy(); });
}

// --- The button ------------------------------------------------------------------------------

function buttonGroup(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[${BUTTON_GROUP_ATTRIBUTE}]`);
}

function renderBusy(): void {
  const button = buttonGroup()?.querySelector<HTMLElement>('[role="button"]');
  if (!button) return;
  button.setAttribute("aria-disabled", String(busy));
  button.style.opacity = busy ? "0.5" : "";
}

/** Put the button after Gmail's Archive/Spam/Delete group; false when that group is not on the toolbar. */
function insertButton(toolbar: HTMLElement, threadId: string, topic: GroupsIoTopic): boolean {
  const deleteGroup = toolbar.querySelector('[act="10"]')?.closest(".G-Ni");
  if (!deleteGroup) return false;
  const group = document.createElement("div");
  group.className = "G-Ni J-J5-Ji";
  group.setAttribute(BUTTON_GROUP_ATTRIBUTE, "");
  const button = document.createElement("div");
  button.className = "T-I J-J5-Ji T-I-ax7 L3";
  button.setAttribute("role", "button");
  button.tabIndex = 0;
  const hint = `Archive this topic's mail in the inbox and mute "${topic.subject}" on groups.io`;
  button.setAttribute("aria-label", hint);
  button.setAttribute("data-tooltip", hint);
  const label = document.createElement("div");
  label.className = "Bn";
  label.textContent = "Mute topic";
  button.append(label);
  button.addEventListener("mouseenter", () => button.classList.add("T-I-JW"));
  button.addEventListener("mouseleave", () => button.classList.remove("T-I-JW"));
  button.addEventListener("click", () => muteTopic(threadId, topic));
  button.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    muteTopic(threadId, topic);
  });
  group.append(button);
  deleteGroup.after(group);
  renderBusy();
  return true;
}

async function inspect(threadId: string): Promise<void> {
  let reply: InspectReply;
  try {
    reply = await send<InspectReply>({ type: "inspectGroupsIoTopic", threadId });
  } catch (err) {
    reply = { ok: false, error: errorText(err) };
  }
  if (current?.threadId !== threadId) return;
  if (reply.ok) {
    current.topic = reply.topic;
    sync();
    return;
  }
  showToast(`Couldn't check this conversation for a groups.io topic: ${reply.error}.`, { error: true, action: recovery(reply.error, { label: "Check again", run: () => { if (current?.threadId === threadId) current.checked = false; sync(); } }) });
}

/** Bring the button in line with the page: there for an open groups.io conversation, gone otherwise. */
function sync(): void {
  const open = openConversation();
  const existing = buttonGroup();
  if (!open) {
    current = null;
    existing?.remove();
    return;
  }
  if (current?.threadId !== open.threadId) {
    current = { threadId: open.threadId, checked: false, topic: null, placementFailed: false };
    existing?.remove();
  }
  // Only a conversation showing a groups.io mute link is worth an API read. The link may render
  // after the toolbar and heading, so this is asked again on every sync until it shows.
  if (!current.checked && document.querySelector(MUTE_LINK_SELECTOR)) {
    current.checked = true;
    void inspect(open.threadId);
  }
  if (!current.topic) return;
  if (existing && open.toolbar.contains(existing)) return;
  existing?.remove();
  if (insertButton(open.toolbar, open.threadId, current.topic)) return;
  if (!current.placementFailed) {
    current.placementFailed = true;
    showToast("This conversation is a groups.io topic, but the extension couldn't find Gmail's Delete button to put Mute topic beside.", { error: true });
  }
}

function scheduleSync(): void {
  if (syncTimer !== null) return;
  syncTimer = setTimeout(() => { syncTimer = null; sync(); }, SYNC_DELAY_MS);
}

new MutationObserver(scheduleSync).observe(document.documentElement, { childList: true, subtree: true });
scheduleSync();
