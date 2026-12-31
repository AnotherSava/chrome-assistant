// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeGmail } from "./fakes/gmail.js";

const PAGE = "https://boardgamearena.com/gameinprogress";
const TURN = "Label_turn";

const sendMessage = vi.fn(async () => {});
const executeScript = vi.fn(async (_injection: { func: (...args: unknown[]) => void; args: unknown[] }) => []);
const setBadgeText = vi.fn();
const setTitle = vi.fn();
let stored: Record<string, string> = {};
let installType = "development";
let tabUrl = PAGE;
/** The token Chrome holds, and whether the user's grant lets it get another without a sign-in. */
let cachedToken: string | null = null;
let granted = true;
const getAuthToken = vi.fn(async ({ interactive }: { interactive: boolean }) => {
  if (cachedToken === null && !granted && !interactive) throw new Error("OAuth2 not granted or revoked.");
  cachedToken ??= "t";
  return { token: cachedToken };
});
(globalThis as Record<string, unknown>).chrome = {
  identity: { getAuthToken, removeCachedAuthToken: vi.fn(async () => { cachedToken = null; }) },
  storage: { local: { get: vi.fn(async () => stored) } },
  management: { getSelf: vi.fn(async () => ({ installType })) },
  runtime: { sendMessage, getManifest: () => ({ action: { default_title: "Toggle side panel" } }) },
  scripting: { executeScript },
  tabs: { get: vi.fn(async () => ({ url: tabUrl })) },
  action: { setBadgeText, setTitle },
  commands: { getAll: vi.fn((callback: (commands: unknown[]) => void) => callback([])) },
};

const { handleBgaTurnMessage, isBgaTurnCleanupEnabled, watchBgaTab } = await import("../src/bga-turn-cleanup.js");
const { clearAll, closeDatabase, getMeta, openDatabase, setMeta } = await import("../src/cache-db.js");

beforeEach(() => {
  vi.clearAllMocks();
  stored = {};
  installType = "development";
  tabUrl = PAGE;
  cachedToken = null;
  granted = true;
});

describe("isBgaTurnCleanupEnabled", () => {
  it("is on for an unpacked install and off for a store install", async () => {
    expect(await isBgaTurnCleanupEnabled()).toBe(true);
    installType = "normal";
    expect(await isBgaTurnCleanupEnabled()).toBe(false);
  });

  it("follows the user's own choice on either install", async () => {
    stored = { ca_bga_turn_cleanup: "false" };
    expect(await isBgaTurnCleanupEnabled()).toBe(false);
    installType = "normal";
    stored = { ca_bga_turn_cleanup: "true" };
    expect(await isBgaTurnCleanupEnabled()).toBe(true);
  });
});

describe("watchGamesInProgress", () => {
  // Status lines as BGA's page renders them, cut down from the live page and its script (2026-12-30).
  const card = (status: string): string => `<div class="bga-table-list-item"><div class="bga-table-list-item__details">${status}</div></div>`;
  const THEIRS = card('<div class="text-base text-gray-500 flex items-center font-bold"><i class="mr-2 fa fa-clock-o text-red-600"></i> <span><span class="text-bga-username">someone</span>\'s turn</span></div>');
  const MINE = card('<div class="flex items-center font-bold pr-14"><span class="text-red-600 mr-1"><svg></svg></span> <span class="text-red-600">It\'s your turn!</span></div>');
  const OPEN = card('<div class="flex items-center font-bold pr-14"><span class="text-red-600">Waiting for players</span></div>');
  const section = (name: string, cards: string): string => `<div class="bga-player-progress-list__section" id="section-${name}">${cards}</div>`;

  /** Run what the service worker injects, with its arguments as Chrome passes them: through JSON. */
  async function startWatch(): Promise<void> {
    await watchBgaTab(7, { status: "complete" }, { url: PAGE });
    const { func, args } = executeScript.mock.lastCall![0];
    func(...JSON.parse(JSON.stringify(args)));
  }

  beforeEach(() => {
    vi.useFakeTimers();
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(PAGE);
    document.body.innerHTML = "";
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("reports once when every table is someone else's turn or not started", async () => {
    document.body.innerHTML = section("play", THEIRS + OPEN) + section("arena", "");
    await startWatch();
    vi.advanceTimersByTime(60000);
    expect(sendMessage.mock.calls).toEqual([[{ type: "bgaNothingWaiting" }]]);
  });

  it("reports beside BGA's empty \"You're up to date\" section", async () => {
    document.body.innerHTML = section("waiting", "You're up to date") + section("play", THEIRS);
    await startWatch();
    vi.advanceTimersByTime(5000);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a table is in the waiting section", section("waiting", THEIRS) + section("play", THEIRS)],
    ["a table shows it is the user's turn", section("play", THEIRS) + section("tournament", MINE)],
    ["there are no tables", section("play", "")],
    ["the page is not the games list", "<h1>Log in</h1>"],
  ])("stays silent when %s", async (_name, html) => {
    document.body.innerHTML = html;
    await startWatch();
    vi.advanceTimersByTime(60000);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("does not take a half-drawn list for an empty one", async () => {
    document.body.innerHTML = section("play", THEIRS);
    await startWatch();
    vi.advanceTimersByTime(2000);
    document.body.innerHTML = section("waiting", MINE) + section("play", THEIRS + MINE);
    vi.advanceTimersByTime(60000);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("reports again after a turn came and was played, with the page left open", async () => {
    document.body.innerHTML = section("play", THEIRS);
    await startWatch();
    vi.advanceTimersByTime(5000);
    document.body.innerHTML = section("waiting", MINE) + section("play", MINE);
    vi.advanceTimersByTime(5000);
    document.body.innerHTML = section("play", THEIRS);
    vi.advanceTimersByTime(5000);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it("stops at another page BGA navigated to in place", async () => {
    document.body.innerHTML = section("play", THEIRS);
    history.replaceState(null, "", "/playertables");
    await startWatch();
    vi.advanceTimersByTime(60000);
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe("watchBgaTab", () => {
  it("starts the watch on a page load and on in-page navigation, on that page only", async () => {
    await watchBgaTab(7, { status: "complete" }, { url: `${PAGE}#section-play` });
    await watchBgaTab(7, { url: PAGE }, { url: PAGE });
    expect(executeScript).toHaveBeenCalledTimes(2);
    await watchBgaTab(7, { status: "loading" }, { url: PAGE });
    await watchBgaTab(7, { status: "complete" }, { url: "https://boardgamearena.com/gameinprogressive" });
    await watchBgaTab(7, { status: "complete" }, { url: `${PAGE}/other` });
    await watchBgaTab(7, { status: "complete" }, { url: `https://example.com/?u=${PAGE}` });
    expect(executeScript).toHaveBeenCalledTimes(2);
  });

  it("does nothing when switched off", async () => {
    installType = "normal";
    await watchBgaTab(7, { status: "complete" }, { url: PAGE });
    expect(executeScript).not.toHaveBeenCalled();
  });

  it("shows a failure on the icon unless the tab has left the page", async () => {
    executeScript.mockRejectedValue(new Error("Cannot access contents of the page"));
    await watchBgaTab(7, { status: "complete" }, { url: PAGE });
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: "!" });
    setBadgeText.mockClear();
    tabUrl = "https://boardgamearena.com/";
    await watchBgaTab(7, { status: "complete" }, { url: PAGE });
    expect(setBadgeText).not.toHaveBeenCalled();
    executeScript.mockResolvedValue([]);
  });
});

describe("handleBgaTurnMessage", () => {
  let gmail: FakeGmail;
  const labelIndexChanged = vi.fn();
  const report = (url: string = PAGE): boolean => handleBgaTurnMessage({ type: "bgaNothingWaiting" }, { url } as chrome.runtime.MessageSender, labelIndexChanged);
  const inTrash = (): string[] => [...gmail.messages.values()].filter((m) => m.labelIds.includes("TRASH")).map((m) => m.id).sort();

  beforeEach(async () => {
    gmail = new FakeGmail([
      { id: "a", threadId: "a", labelIds: ["INBOX", "UNREAD", TURN], date: 2, subject: "it's your turn!" },
      { id: "b", threadId: "b", labelIds: [TURN], date: 1, subject: "it's your turn!" },
      { id: "summary", threadId: "c", labelIds: ["INBOX", "Label_summary"], date: 1, subject: "Game over" },
    ]);
    gmail.labels.push({ id: "Label_summary", name: "notifications/bga/summary", type: "user" }, { id: TURN, name: "notifications/bga/turn", type: "user" });
    vi.stubGlobal("fetch", gmail.fetch);
    await openDatabase();
    await clearAll();
  });

  afterEach(async () => {
    await closeDatabase();
    vi.unstubAllGlobals();
  });

  it("moves the label's mail, archived included, to Trash and out of the cached indexes", async () => {
    await setMeta("labelIdx:INBOX", ["a", "summary"]);
    await setMeta(`labelIdx:${TURN}`, ["a", "b"]);
    expect(report()).toBe(false);
    await vi.waitFor(() => expect(labelIndexChanged).toHaveBeenCalledTimes(1));
    expect(inTrash()).toEqual(["a", "b"]);
    expect(await getMeta("labelIdx:INBOX")).toEqual(["summary"]);
    expect(await getMeta(`labelIdx:${TURN}`)).toEqual([]);
  });

  it("changes nothing when switched off or when the report is from another page", async () => {
    report("https://boardgamearena.com/");
    stored = { ca_bga_turn_cleanup: "false" };
    report();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(inTrash()).toEqual([]);
  });

  it("shows a Gmail failure on the icon and clears it on the next success", async () => {
    gmail.failingPaths.push(/batchModify/);
    report();
    await vi.waitFor(() => expect(setBadgeText).toHaveBeenLastCalledWith({ text: "!" }));
    expect(labelIndexChanged).not.toHaveBeenCalled();
    gmail.failingPaths.length = 0;
    report();
    await vi.waitFor(() => expect(setBadgeText).toHaveBeenLastCalledWith({ text: "" }));
    expect(setTitle).toHaveBeenLastCalledWith({ title: "Toggle side panel" });
    expect(inTrash()).toEqual(["a", "b"]);
  });

  it.each([
    ["no token", null],
    ["a cached token from before the grant was revoked", "stale"],
  ])("shows a lapsed sign-in on the icon and never opens Google's window, with %s", async (_name, token) => {
    cachedToken = token;
    granted = false;
    report();
    await vi.waitFor(() => expect(setTitle).toHaveBeenLastCalledWith({ title: expect.stringContaining("OAuth2 not granted or revoked") }));
    expect(getAuthToken).not.toHaveBeenCalledWith({ interactive: true });
    expect(inTrash()).toEqual([]);
  });

  it("says so when the label is missing", async () => {
    gmail.labels.length = 0;
    report();
    await vi.waitFor(() => expect(setTitle).toHaveBeenLastCalledWith({ title: expect.stringContaining('no Gmail label "notifications/bga/turn"') }));
  });
});
