// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { LOGIN_BODY, MUTE_LINK, MUTED_TOPICS_URL, QUESTION_BODY, TOPIC_ID, mutedTopicsBody } from "./fixtures/groupsio-pages.js";

// The test document plays the groups.io tab: chrome.tabs.create "loads" a page into it and fires
// the tab's completed load, and executeScript runs the injected functions against it.

const TAB_ID = 50;
type Listener = (tabId: number, info: { status?: string }) => void;
const listeners = new Set<Listener>();
let tabUrl = "";
/** What groups.io answers to the mute link, and to the Yes post. */
let linkAnswer: { url: string; body: string };
let yesAnswer: { url: string; body: string } | null;
const submitted: string[] = [];

function load(url: string, body: string): void {
  tabUrl = url;
  document.body.innerHTML = body;
  setTimeout(() => { for (const l of [...listeners]) l(TAB_ID, { status: "complete" }); }, 0);
}

const tabsCreate = vi.fn(async ({ url, active }: { url: string; active: boolean }) => {
  if (url === MUTE_LINK) load(linkAnswer.url, linkAnswer.body);
  return { id: TAB_ID, windowId: 1, active };
});
const tabsUpdate = vi.fn(async (tabId: number) => ({ id: tabId, windowId: 1 }));
const tabsRemove = vi.fn(async () => {});
const windowsUpdate = vi.fn(async () => ({}));
const executeScript = vi.fn(async ({ func }: { func: () => unknown }) => [{ result: func() }]);

(globalThis as Record<string, unknown>).chrome = {
  tabs: { create: tabsCreate, update: tabsUpdate, remove: tabsRemove, get: vi.fn(async () => ({ id: TAB_ID, url: tabUrl })), onUpdated: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) } },
  windows: { update: windowsUpdate },
  scripting: { executeScript },
};

const { muteOnGroupsIo, showGroupsIoTab } = await import("../src/groupsio-confirm.js");

beforeEach(() => {
  linkAnswer = { url: MUTE_LINK, body: QUESTION_BODY };
  yesAnswer = { url: MUTED_TOPICS_URL, body: mutedTopicsBody({ text: "The topic has already been muted.", kind: "danger" }, ["100000002", TOPIC_ID]) };
  submitted.length = 0;
  for (const mock of [tabsCreate, tabsUpdate, tabsRemove, windowsUpdate, executeScript]) mock.mockClear();
  // The form posts as a plain page load (the page has hx-boost="false"): stand in for groups.io's answer.
  HTMLFormElement.prototype.requestSubmit = function (this: HTMLFormElement, submitter?: HTMLElement | null): void {
    submitted.push(`${this.getAttribute("action")} doit=${(submitter as HTMLButtonElement | null)?.value}`);
    if (yesAnswer) load(yesAnswer.url, yesAnswer.body);
  };
});

afterEach(() => {
  vi.useRealTimers();
  expect(listeners.size).toBe(0);
});

function broughtToFront(): boolean {
  return tabsUpdate.mock.calls.some((c) => (c as unknown[])[0] === TAB_ID && ((c as unknown[])[1] as { active?: boolean }).active === true);
}

describe("muteOnGroupsIo", () => {
  it("answers Yes in a background tab and closes it once groups.io's muted topics page lists the topic", async () => {
    const outcome = await muteOnGroupsIo(MUTE_LINK, "1830 Brown Zone  Price", Promise.resolve(true));
    expect(outcome).toEqual({ kind: "muted", notice: "The topic has already been muted." });
    expect(tabsCreate).toHaveBeenCalledWith({ url: MUTE_LINK, active: false });
    expect(submitted).toEqual(["/mt/100000001 doit=yes"]);
    expect(tabsRemove).toHaveBeenCalledWith(TAB_ID);
    expect(broughtToFront()).toBe(false);
  });

  it("opens the link behind the Gmail tab and touches nothing when groups.io access is declined", async () => {
    const outcome = await muteOnGroupsIo(MUTE_LINK, "1830 brown zone price", Promise.resolve(false));
    expect(outcome).toEqual({ kind: "declined", tabId: TAB_ID });
    expect(tabsCreate).toHaveBeenCalledWith({ url: MUTE_LINK, active: false });
    expect(broughtToFront()).toBe(false);
    expect(executeScript).not.toHaveBeenCalled();
  });

  it("leaves the tab behind the Gmail tab when groups.io asks for a login", async () => {
    linkAnswer = { url: `https://groups.io/login?r=${encodeURIComponent(MUTE_LINK)}`, body: LOGIN_BODY };
    const outcome = await muteOnGroupsIo(MUTE_LINK, "1830 brown zone price", Promise.resolve(true));
    expect(outcome).toEqual({ kind: "login", tabId: TAB_ID });
    expect(broughtToFront()).toBe(false);
    expect(submitted).toEqual([]);
    expect(tabsRemove).not.toHaveBeenCalled();
  });

  it("does not answer a question about another topic", async () => {
    const outcome = await muteOnGroupsIo(MUTE_LINK, "Carpool", Promise.resolve(true));
    expect(outcome).toEqual({ kind: "unexpected", reason: 'the page asks about the topic "1830 brown zone price"', tabId: TAB_ID });
    expect(submitted).toEqual([]);
    expect(broughtToFront()).toBe(false);
  });

  it("answers a question whose topic title opens with its own bracket, and only for the subject that keeps it", async () => {
    linkAnswer = { url: MUTE_LINK, body: QUESTION_BODY.replace("<b>1830 brown zone price</b>", "<b>[1846] Rules question</b>") };
    expect(await muteOnGroupsIo(MUTE_LINK, "Rules question", Promise.resolve(true))).toEqual({ kind: "unexpected", reason: 'the page asks about the topic "[1846] Rules question"', tabId: TAB_ID });
    expect(submitted).toEqual([]);
    expect(await muteOnGroupsIo(MUTE_LINK, "[1846] Rules question", Promise.resolve(true))).toEqual({ kind: "muted", notice: "The topic has already been muted." });
    expect(submitted).toEqual(["/mt/100000001 doit=yes"]);
  });

  it("does not answer a page without the Mute Topic question", async () => {
    linkAnswer = { url: MUTE_LINK, body: '<div class="card"><div class="card-body">Some other groups.io page.</div></div>' };
    const outcome = await muteOnGroupsIo(MUTE_LINK, "1830 brown zone price", Promise.resolve(true));
    expect(outcome).toEqual({ kind: "unexpected", reason: "the page isn't groups.io's Mute Topic question", tabId: TAB_ID });
    expect(submitted).toEqual([]);
    expect(broughtToFront()).toBe(false);
  });

  it("does not answer a form for another topic id", async () => {
    linkAnswer = { url: MUTE_LINK, body: QUESTION_BODY.replace('action="/mt/100000001"', 'action="/mt/100000002"') };
    const outcome = await muteOnGroupsIo(MUTE_LINK, "1830 brown zone price", Promise.resolve(true));
    expect(outcome.kind).toBe("unexpected");
    expect(submitted).toEqual([]);
  });

  it("counts a listed topic as muted without a notice, reading none from the page's notice templates", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    yesAnswer = { url: MUTED_TOPICS_URL, body: mutedTopicsBody(null, [TOPIC_ID]) };
    const pending = muteOnGroupsIo(MUTE_LINK, "1830 brown zone price", Promise.resolve(true));
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toEqual({ kind: "muted", notice: null });
    expect(tabsRemove).toHaveBeenCalledWith(TAB_ID);
  });

  it("reports no mute and leaves the tab open when the muted topics page doesn't list the topic", async () => {
    yesAnswer = { url: MUTED_TOPICS_URL, body: mutedTopicsBody({ text: "The topic has been muted.", kind: "success" }, ["100000002", "1000000010"]) };
    const outcome = await muteOnGroupsIo(MUTE_LINK, "1830 brown zone price", Promise.resolve(true));
    expect(outcome).toEqual({ kind: "unexpected", reason: "groups.io's muted topics page doesn't list the topic", tabId: TAB_ID });
    expect(submitted).toEqual(["/mt/100000001 doit=yes"]);
    expect(tabsRemove).not.toHaveBeenCalled();
    expect(broughtToFront()).toBe(false);
  });

  it("reports no mute when Yes leads anywhere but the muted topics page", async () => {
    yesAnswer = { url: "https://groups.io/g/18xx/topic/100000001", body: mutedTopicsBody({ text: "The topic has been muted.", kind: "success" }, [TOPIC_ID]) };
    const outcome = await muteOnGroupsIo(MUTE_LINK, "1830 brown zone price", Promise.resolve(true));
    expect(outcome).toEqual({ kind: "unexpected", reason: "groups.io didn't go to its muted topics page after Yes", tabId: TAB_ID });
    expect(tabsRemove).not.toHaveBeenCalled();
  });

  it("reports a page that never finishes loading after Yes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    yesAnswer = null;
    const pending = muteOnGroupsIo(MUTE_LINK, "1830 brown zone price", Promise.resolve(true));
    await vi.advanceTimersByTimeAsync(31000);
    expect(await pending).toEqual({ kind: "unexpected", reason: "the page didn't load after Yes", tabId: TAB_ID });
    expect(broughtToFront()).toBe(false);
  });
});

describe("showGroupsIoTab", () => {
  it("brings the tab and its window to the front", async () => {
    await showGroupsIoTab(TAB_ID);
    expect(broughtToFront()).toBe(true);
    expect(windowsUpdate).toHaveBeenCalledWith(1, { focused: true });
  });
});
