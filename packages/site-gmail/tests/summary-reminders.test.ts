// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeGmail } from "./fakes/gmail.js";

/** What the service worker holds in the cached index of the `remind` label. */
let remindIds: string[] = [];
const port = {
  postMessage: vi.fn((message: { type: string; labelName?: string; requestId?: string }) => {
    if (message.type !== "getLabelMessageIds") return;
    const reply = message.labelName === "remind" ? { labelId: "Label_9", ids: remindIds } : { labelId: null, ids: [] };
    handleMessage({ type: "labelMessageIds", requestId: message.requestId, ...reply } as unknown as Parameters<typeof handleMessage>[0]);
  }),
  onMessage: { addListener: vi.fn() },
  onDisconnect: { addListener: vi.fn() },
};

(globalThis as Record<string, unknown>).chrome = {
  runtime: { connect: vi.fn(() => port), id: "test-extension-id" },
  storage: { local: { get: vi.fn().mockResolvedValue({ ca_summary_subtab: '"reminders"' }), set: vi.fn() }, onChanged: { addListener: vi.fn() } },
  windows: { getCurrent: vi.fn().mockResolvedValue({ id: 1 }) },
  identity: { getAuthToken: vi.fn(async () => ({ token: "t" })), removeCachedAuthToken: vi.fn() },
};

document.body.innerHTML = `<div id="tab-bar"><div class="tab" data-tab="summary"></div><div class="tab active" data-tab="search"></div></div><div id="content"></div><div id="zoom-indicator"></div><button id="btn-zoom-out"></button><button id="btn-zoom-in"></button><button id="btn-pin"></button><div id="pin-dropdown"></div><button id="btn-display"></button><div id="display-panel"></div><button id="btn-help"></button>`;
const { handleMessage, ready } = await import("../src/sidepanel.js");
const { openDatabase, closeDatabase } = await import("../src/cache-db.js");
await ready;

function subjects(): string[] {
  return [...document.querySelectorAll<HTMLElement>("#sub-reminders .summary-row")].map((row) => row.dataset.subject!);
}

beforeEach(async () => {
  const message = (id: string, title: string, date: number) => ({ id, threadId: `t-${id}`, labelIds: ["Label_9"], date, subject: `Notification: ${title} @ Tue 29 Dec 2026`, from: "calendar-notification@google.com" });
  vi.stubGlobal("fetch", new FakeGmail([message("a", "Water plants", 2000), message("b", "Pay rent", 1000)]).fetch);
  await openDatabase();
});

afterEach(async () => {
  await closeDatabase();
  vi.unstubAllGlobals();
});

describe("Reminders list", () => {
  it("follows Delete same subject and its Undo while it is on screen", async () => {
    remindIds = ["a", "b"];
    handleMessage({ type: "resultsReady", accountPath: "/mail/u/0/" });
    handleMessage({ type: "userNavigated" });
    await vi.waitFor(() => expect(subjects()).toEqual(["Water plants", "Pay rent"]));

    remindIds = ["b"];
    handleMessage({ type: "labelIndexChanged" });
    await vi.waitFor(() => expect(subjects()).toEqual(["Pay rent"]));
    expect(document.querySelector('.sub-tab[data-sub-tab="reminders"]')!.textContent).toBe("Reminders (1)");

    remindIds = ["b", "a"];
    handleMessage({ type: "labelIndexChanged" });
    await vi.waitFor(() => expect(subjects()).toEqual(["Water plants", "Pay rent"]));
  });
});
