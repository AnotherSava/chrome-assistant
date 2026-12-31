// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeGmail } from "./fakes/gmail.js";

/** What the service worker holds in the cached index of the `remind` label. */
let remindIds: string[] = [];
let gmail: FakeGmail;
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
  management: { getSelf: vi.fn().mockResolvedValue({ installType: "normal" }) },
  windows: { getCurrent: vi.fn().mockResolvedValue({ id: 1 }) },
  identity: { getAuthToken: vi.fn(async () => ({ token: "t" })), removeCachedAuthToken: vi.fn() },
};

document.body.innerHTML = `<div id="tab-bar"><div class="tab" data-tab="summary"></div><div class="tab active" data-tab="search"></div></div><div id="content"></div><div id="zoom-indicator"></div><button id="btn-zoom-out"></button><button id="btn-zoom-in"></button><button id="btn-pin"></button><div id="pin-dropdown"></div><button id="btn-display"></button><div id="display-panel"></div><button id="btn-help"></button>`;
const { handleMessage, ready } = await import("../src/sidepanel.js");
const { openDatabase, closeDatabase, getMeta, setMeta, getSummaryRecords, SUMMARY_REMINDERS_STORE } = await import("../src/cache-db.js");
await ready;

function subjects(): string[] {
  return [...document.querySelectorAll<HTMLElement>("#sub-reminders .summary-row")].map((row) => row.dataset.subject!);
}

/** Put the list on screen without rows, so the ones a test then waits for are not the previous test's. */
async function showEmptyList(): Promise<void> {
  remindIds = [];
  handleMessage({ type: "resultsReady", accountPath: "/mail/u/0/" });
  handleMessage({ type: "userNavigated" });
  handleMessage({ type: "labelIndexChanged" });
  await vi.waitFor(() => expect(subjects()).toEqual([]));
}

beforeEach(async () => {
  const message = (id: string, title: string, date: number) => ({ id, threadId: `t-${id}`, labelIds: ["Label_9"], date, subject: `Notification: ${title} @ Tue 29 Dec 2026`, from: "calendar-notification@google.com" });
  gmail = new FakeGmail([message("a", "Water plants", 2000), message("b", "Pay rent", 1000)]);
  gmail.messages.get("a")!.labelIds.push("INBOX");
  vi.stubGlobal("fetch", gmail.fetch);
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

  it("deletes a row from every cached index its message is in, and Undo puts it back", async () => {
    await showEmptyList();

    remindIds = ["a", "b"];
    await setMeta("labelIdx:INBOX", ["a", "x"]);
    await setMeta("labelIdx:Label_9", ["a", "b"]);
    handleMessage({ type: "labelIndexChanged" });
    await vi.waitFor(() => expect(subjects()).toEqual(["Water plants", "Pay rent"]));

    document.querySelector<HTMLButtonElement>('[data-action="delete"][data-subject="Water plants"]')!.click();
    const undo = document.querySelector<HTMLButtonElement>(".summary-undo-btn")!;
    await vi.waitFor(() => expect(undo.disabled).toBe(false));
    expect(gmail.labelsOf("a")).toContain("TRASH");
    expect(await getMeta("labelIdx:INBOX")).toEqual(["x"]);
    expect(await getMeta("labelIdx:Label_9")).toEqual(["b"]);

    // The restore must put INBOX back itself if moving to Trash took it away.
    gmail.messages.get("a")!.labelIds = gmail.labelsOf("a").filter((l) => l !== "INBOX");
    undo.click();
    await vi.waitFor(() => expect(subjects()).toEqual(["Water plants", "Pay rent"]));
    expect(gmail.labelsOf("a").sort()).toEqual(["INBOX", "Label_9"]);
    expect(await getMeta("labelIdx:INBOX")).toEqual(["x", "a"]);
    expect(await getMeta("labelIdx:Label_9")).toEqual(["b", "a"]);
  });

  it("deletes a group that lists a message Gmail no longer has, and Undo brings back only the live one", async () => {
    await showEmptyList();

    gmail.messages.set("gone", { ...gmail.messages.get("a")!, id: "gone", labelIds: ["Label_9"] });
    remindIds = ["a", "gone"];
    await setMeta("labelIdx:Label_9", ["a", "gone", "b"]);
    handleMessage({ type: "labelIndexChanged" });
    const count = (): string | null | undefined => document.querySelector('.sub-tab[data-sub-tab="reminders"]')?.textContent;
    await vi.waitFor(() => expect(count()).toBe("Reminders (2)"));
    expect(subjects()).toEqual(["Water plants"]);
    gmail.messages.delete("gone");

    const undo = document.querySelector<HTMLButtonElement>(".summary-undo-btn")!;
    document.querySelector<HTMLButtonElement>('[data-action="delete"][data-subject="Water plants"]')!.click();
    await vi.waitFor(() => expect(undo.disabled).toBe(false));
    expect(gmail.labelsOf("a")).toContain("TRASH");
    expect(subjects()).toEqual([]);
    expect(await getMeta("labelIdx:Label_9")).toEqual(["b"]);
    expect([...(await getSummaryRecords(SUMMARY_REMINDERS_STORE, ["a", "gone"])).keys()]).toEqual([]);

    undo.click();
    await vi.waitFor(() => expect(subjects()).toEqual(["Water plants"]));
    expect(count()).toBe("Reminders (1)");
    expect(gmail.labelsOf("a")).not.toContain("TRASH");
    expect(await getMeta("labelIdx:Label_9")).toEqual(["b", "a"]);
    expect([...(await getSummaryRecords(SUMMARY_REMINDERS_STORE, ["a", "gone"])).keys()]).toEqual(["a"]);
  });
});
