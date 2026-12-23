import { errorText } from "@core/error-display.js";

// The groups.io half of muting a topic: open the footer's "Mute This Topic" link in a background
// tab, answer Yes to the question it asks, and close the tab once groups.io's Muted Topics page
// lists the topic.
// Anything else leaves the tab open behind the Gmail tab, where the toast says why and offers to
// show it (showGroupsIoTab): a tab brought to front would hide the reason.
//
// The question page, read from a logged-in copy on 2026-12-21: a card titled "Mute Topic" saying
// "Mute the <b>{subject}</b> topic in the <b>{group}</b> group?", over
// <form method="POST" action="/mt/{topic id}"> holding a csrf field and the buttons
// <button name="doit" value="yes">Yes</button> and <button name="doit" value="no">No</button>.
// The body has hx-boost="false", so the form posts as a plain page load. Logged out, the link
// redirects to /login?r=<the link>. The question looks the same for a topic already muted.
//
// After Yes, read from a copy saved on 2026-12-22 for an already muted topic: groups.io redirects to
// its Muted Topics page, https://groups.io/topics?m=1, whose table links each muted topic as
// /g/{group}/topic/{topic id}, with "The topic has already been muted." as an .alert-danger in
// #alertdiv. The notice after a first mute has not been seen, so the mute counts as done when that
// page lists the topic, and the notice is only passed on. The list is the first page, newest post
// first; a topic whose last post is older than twenty other muted topics' would not be on it.

export const GROUPS_IO_ORIGIN = "https://groups.io/*";

const LOAD_TIMEOUT_MS = 30000;
const NOTICE_WAIT_MS = 2000;
const NOTICE_POLL_MS = 250;

export type ConfirmOutcome =
  | { kind: "muted"; notice: string | null }
  | { kind: "declined"; tabId: number }
  | { kind: "login"; tabId: number }
  /** `tabId` is the groups.io tab left open, null when there is none. */
  | { kind: "unexpected"; reason: string; tabId: number | null };

interface QuestionPage { formAction: string | null; hasYes: boolean; subject: string | null }

/** Counts completed loads per tab from the moment it is created, so no load is missed between starting a navigation and waiting for it. */
class LoadWatcher {
  private readonly completed = new Map<number, number>();
  private readonly listener = (tabId: number, info: { status?: string }): void => {
    if (info.status === "complete") this.completed.set(tabId, (this.completed.get(tabId) ?? 0) + 1);
  };

  constructor() {
    chrome.tabs.onUpdated.addListener(this.listener);
  }

  count(tabId: number): number {
    return this.completed.get(tabId) ?? 0;
  }

  async waitBeyond(tabId: number, seen: number): Promise<boolean> {
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    while (this.count(tabId) <= seen) {
      if (Date.now() > deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return true;
  }

  stop(): void {
    chrome.tabs.onUpdated.removeListener(this.listener);
  }
}

function sameSubject(a: string, b: string): boolean {
  const fold = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
  return fold(a) === fold(b);
}

/** Bring a groups.io tab the mute left open to the front of its window, and the window to the front. */
export async function showGroupsIoTab(tabId: number): Promise<void> {
  const tab = await chrome.tabs.update(tabId, { active: true });
  if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
}

async function readQuestion(tabId: number): Promise<QuestionPage | null> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    // Serialized into the groups.io page: must not reference anything outside its own body.
    func: (): QuestionPage => {
      const form = document.querySelector<HTMLFormElement>('form[method="POST" i][action^="/mt/"]');
      return { formAction: form?.getAttribute("action") ?? null, hasYes: form?.querySelector('button[name="doit"][value="yes"]') != null, subject: document.querySelector(".card-body b")?.textContent ?? null };
    },
  });
  return (result?.result as QuestionPage | undefined) ?? null;
}

async function pressYes(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (): void => {
      const form = document.querySelector<HTMLFormElement>('form[method="POST" i][action^="/mt/"]');
      const yes = form?.querySelector<HTMLButtonElement>('button[name="doit"][value="yes"]');
      if (form && yes) form.requestSubmit(yes);
    },
  });
}

interface MutedTopicsPage { linkPaths: string[]; notice: string | null }

function isMutedTopicsUrl(url: string | undefined): boolean {
  if (!url) return false;
  const parsed = new URL(url);
  return parsed.origin === "https://groups.io" && parsed.pathname === "/topics" && parsed.searchParams.get("m") === "1";
}

async function readMutedTopicsPage(tabId: number): Promise<MutedTopicsPage | null> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (): MutedTopicsPage => {
      const linkPaths = [...document.querySelectorAll<HTMLAnchorElement>("table a[href]")].map((a) => new URL(a.href, location.href).pathname);
      const notices = [...document.querySelectorAll<HTMLElement>("#alertdiv .flashmsg")].map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim()).filter((t) => t !== "");
      return { linkPaths, notice: notices.length > 0 ? notices.join(" ") : null };
    },
  });
  return (result?.result as MutedTopicsPage | undefined) ?? null;
}

function listsTopic(page: MutedTopicsPage, topicId: string): boolean {
  return page.linkPaths.some((path) => new RegExp(`/topic/${topicId}(?:/|$)`).test(path));
}

/** Mute a topic on groups.io through its footer link. `permission` is the host permission request, which must start inside the click that asked for the mute. */
export async function muteOnGroupsIo(muteLink: string, subject: string, permission: Promise<boolean>): Promise<ConfirmOutcome> {
  const topicId = muteLink.match(/\/mt\/(\d+)\//)?.[1];
  if (!topicId) return { kind: "unexpected", reason: `the link ${muteLink} isn't a groups.io mute link`, tabId: null };
  // The tab opens before the permission answer is read, whether or not Chrome is still asking: the
  // watcher counts its loads from creation and needs no host permission, and a declined permission
  // keeps the tab for the user.
  const watcher = new LoadWatcher();
  let tabId: number | undefined;
  try {
    const tab = await chrome.tabs.create({ url: muteLink, active: false });
    tabId = tab.id;
    if (tabId === undefined) return { kind: "unexpected", reason: "Chrome opened no tab", tabId: null };
    if (!(await permission)) return { kind: "declined", tabId };
    if (!(await watcher.waitBeyond(tabId, 0))) return leaveOpen(tabId, "the page didn't finish loading");
    const loaded = await chrome.tabs.get(tabId);
    if (loaded.url && new URL(loaded.url).pathname.startsWith("/login")) return { kind: "login", tabId };
    const question = await readQuestion(tabId);
    if (!question || question.formAction !== `/mt/${topicId}` || !question.hasYes) return leaveOpen(tabId, "the page isn't groups.io's Mute Topic question");
    if (question.subject === null || !sameSubject(question.subject, subject)) return leaveOpen(tabId, `the page asks about the topic "${question.subject ?? "?"}"`);
    const before = watcher.count(tabId);
    await pressYes(tabId);
    if (!(await watcher.waitBeyond(tabId, before))) return leaveOpen(tabId, "the page didn't load after Yes");
    if (!isMutedTopicsUrl((await chrome.tabs.get(tabId)).url)) return leaveOpen(tabId, "groups.io didn't go to its muted topics page after Yes");
    let page = await readMutedTopicsPage(tabId);
    if (!page || !listsTopic(page, topicId)) return leaveOpen(tabId, "groups.io's muted topics page doesn't list the topic");
    // The page's own script may draw the notice a moment after the load; the mute stands without it.
    const noticeDeadline = Date.now() + NOTICE_WAIT_MS;
    while (page.notice === null && Date.now() < noticeDeadline) {
      await new Promise((resolve) => setTimeout(resolve, NOTICE_POLL_MS));
      page = (await readMutedTopicsPage(tabId)) ?? page;
    }
    await chrome.tabs.remove(tabId);
    return { kind: "muted", notice: page.notice };
  } catch (err) {
    return { kind: "unexpected", reason: errorText(err), tabId: tabId ?? null };
  } finally {
    watcher.stop();
  }
}

function leaveOpen(tabId: number, reason: string): ConfirmOutcome {
  return { kind: "unexpected", reason, tabId };
}
