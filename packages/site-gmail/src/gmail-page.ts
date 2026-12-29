import type { SubjectDeleteRequest } from "./subject-delete-service.js";
import type { TopicMuteRequest } from "./topic-mute-service.js";

// What the buttons the extension puts on the Gmail page share: finding the open conversation,
// messaging the service worker, the toast, and keeping a button on the conversation toolbar.
// Bundled into the content script gmail-toolbar.ts, which Chrome loads as a classic script: anything
// imported here at runtime must not be used by another entry point, or the bundle would import a
// shared chunk and vite.config.ts fails the build.
//
// Gmail's markup, read from a saved conversation page on 2026-12-21: the conversation toolbar is
// [gh="mtb"]; its button groups are .G-Ni, and Archive/Spam/Delete share the one holding [act="10"]
// (Delete). A button is div.T-I[role=button] around a div.Bn text label (the account shows text
// labels), and Gmail's script adds T-I-JW to it on hover. The subject heading h2.hP carries the API
// thread id in data-legacy-thread-id.

/** The `act` number of Gmail's Delete button. */
export const GMAIL_DELETE = "10";
const SYNC_DELAY_MS = 200;

interface OpenConversation { threadId: string; toolbar: HTMLElement }

export function visible<T extends HTMLElement>(selector: string): T | undefined {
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
export function errorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return /Extension context invalidated/i.test(text) ? RELOAD_GMAIL : text;
}

/** Always answers with a promise. In an orphaned content script chrome.runtime.id is gone and sendMessage throws synchronously, which would otherwise escape the caller's promise chain. The message still goes out in the caller's turn, which the click's gesture needs. */
export function send<T>(request: TopicMuteRequest | SubjectDeleteRequest): Promise<T> {
  try {
    if (chrome.runtime?.id === undefined) throw new Error("Extension context invalidated.");
    return chrome.runtime.sendMessage(request) as Promise<T>;
  } catch (err) {
    return Promise.reject(err);
  }
}

/** The toast action for a failure: reload the page when the extension is out of reach, else `retry`. */
export function recovery(error: string, retry: ToastAction): ToastAction {
  return error === RELOAD_GMAIL ? { label: "Reload", run: () => location.reload() } : retry;
}

export function plural(count: number, word: string): string {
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

export function showToast(text: string, options: ToastOptions = {}): void {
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

// --- Toolbar buttons -------------------------------------------------------------------------

/** Press one of Gmail's own toolbar buttons, by its `act` number, if the conversation is still open. A change made through the API only reaches the open page at Gmail's next sync; Gmail's own button updates it now and returns to the list. Gmail's buttons act on mousedown/mouseup, not on click alone. */
export function pressGmailButton(threadId: string, act: string): void {
  const open = openConversation();
  if (open?.threadId !== threadId) return;
  const button = open.toolbar.querySelector<HTMLElement>(`[act="${act}"]`);
  for (const type of ["mousedown", "mouseup", "click"]) button?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
}

/** A button on the toolbar of the conversations it applies to. `T` is what the service worker found in such a conversation. */
interface ToolbarButton<T> {
  /** Marks the button's group on the page. */
  attribute: string;
  label: string;
  hint: (found: T) => string;
  /** Whether the page shows a sign that the open conversation may qualify. Only then is it worth an API read. */
  worthInspecting: () => boolean;
  /** Ask the service worker about the conversation; null when the button does not apply to it. */
  inspect: (threadId: string) => Promise<T | null>;
  inspectFailed: (error: string) => string;
  placementFailed: string;
  /** The click's work, toasts included. Called inside the click, so a message sent before its first await carries the click's gesture. `retry` runs it again. */
  run: (threadId: string, found: T, retry: () => void) => Promise<void>;
}

/** Keep the button in line with the page: there for a conversation it applies to, gone otherwise. */
export function installToolbarButton<T>(spec: ToolbarButton<T>): void {
  /** What is known about the open conversation. `checked` is set once its thread has been sent for inspection. */
  let current: { threadId: string; checked: boolean; found: T | null; placementFailed: boolean } | null = null;
  let busy = false;
  let syncTimer: ReturnType<typeof setTimeout> | null = null;

  function buttonGroup(): HTMLElement | null {
    return document.querySelector<HTMLElement>(`[${spec.attribute}]`);
  }

  function renderBusy(): void {
    const button = buttonGroup()?.querySelector<HTMLElement>('[role="button"]');
    if (!button) return;
    button.setAttribute("aria-disabled", String(busy));
    button.style.opacity = busy ? "0.5" : "";
  }

  function run(threadId: string, found: T): void {
    if (busy) return;
    busy = true;
    renderBusy();
    void spec.run(threadId, found, () => run(threadId, found)).finally(() => { busy = false; renderBusy(); });
  }

  /** Put the button after Gmail's Archive/Spam/Delete group; false when that group is not on the toolbar. */
  function insertButton(toolbar: HTMLElement, threadId: string, found: T): boolean {
    const deleteGroup = toolbar.querySelector(`[act="${GMAIL_DELETE}"]`)?.closest(".G-Ni");
    if (!deleteGroup) return false;
    const group = document.createElement("div");
    group.className = "G-Ni J-J5-Ji";
    group.setAttribute(spec.attribute, "");
    const button = document.createElement("div");
    button.className = "T-I J-J5-Ji T-I-ax7 L3";
    button.setAttribute("role", "button");
    button.tabIndex = 0;
    const hint = spec.hint(found);
    button.setAttribute("aria-label", hint);
    button.setAttribute("data-tooltip", hint);
    const label = document.createElement("div");
    label.className = "Bn";
    label.textContent = spec.label;
    button.append(label);
    button.addEventListener("mouseenter", () => button.classList.add("T-I-JW"));
    button.addEventListener("mouseleave", () => button.classList.remove("T-I-JW"));
    button.addEventListener("click", () => run(threadId, found));
    button.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      run(threadId, found);
    });
    group.append(button);
    deleteGroup.after(group);
    renderBusy();
    return true;
  }

  async function inspect(threadId: string): Promise<void> {
    try {
      const found = await spec.inspect(threadId);
      if (current?.threadId !== threadId) return;
      current.found = found;
      sync();
    } catch (err) {
      if (current?.threadId !== threadId) return;
      const error = errorText(err);
      showToast(spec.inspectFailed(error), { error: true, action: recovery(error, { label: "Check again", run: () => { if (current?.threadId === threadId) current.checked = false; sync(); } }) });
    }
  }

  function sync(): void {
    const open = openConversation();
    const existing = buttonGroup();
    if (!open) {
      current = null;
      existing?.remove();
      return;
    }
    if (current?.threadId !== open.threadId) {
      current = { threadId: open.threadId, checked: false, found: null, placementFailed: false };
      existing?.remove();
    }
    // Messages may render after the toolbar and heading, so this is asked again on every sync until
    // the page shows the sign.
    if (!current.checked && spec.worthInspecting()) {
      current.checked = true;
      void inspect(open.threadId);
    }
    if (current.found === null) return;
    if (existing && open.toolbar.contains(existing)) return;
    existing?.remove();
    if (insertButton(open.toolbar, open.threadId, current.found)) return;
    if (!current.placementFailed) {
      current.placementFailed = true;
      showToast(spec.placementFailed, { error: true });
    }
  }

  function scheduleSync(): void {
    if (syncTimer !== null) return;
    syncTimer = setTimeout(() => { syncTimer = null; sync(); }, SYNC_DELAY_MS);
  }

  new MutationObserver(scheduleSync).observe(document.documentElement, { childList: true, subtree: true });
  scheduleSync();
}
