// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeGmail } from "./fakes/gmail.js";

(globalThis as Record<string, unknown>).chrome = { identity: { getAuthToken: vi.fn(async () => ({ token: "t" })), removeCachedAuthToken: vi.fn() } };

const deals = await import("../src/summary-deals.js");
const { popUndo, getUndoDepth } = await import("../src/undo-stack.js");
const { closeDatabase, getMeta, getSummaryRecords, openDatabase, setMeta, SUMMARY_DEALS_STORE } = await import("../src/cache-db.js");

const LABEL_IDS: Record<string, string> = { "ads/deal": "Label_deal", pending: "Label_pending" };
let gmail: FakeGmail;

beforeEach(async () => {
  document.body.innerHTML = '<div id="sub-deals"></div>';
  gmail = new FakeGmail([{ id: "d", threadId: "t-d", labelIds: ["INBOX", "Label_deal"], date: 1000, subject: "Half price" }]);
  vi.stubGlobal("fetch", gmail.fetch);
  await openDatabase();
  const postMessage = (message: { type: string; labelName: string; requestId: string }): void => {
    if (message.type === "getLabelMessageIds") deals.handleMessage({ type: "labelMessageIds", requestId: message.requestId, labelId: LABEL_IDS[message.labelName], ids: ["d"] });
  };
  deals.setPort({ postMessage } as unknown as chrome.runtime.Port);
});

afterEach(async () => {
  await closeDatabase();
  vi.unstubAllGlobals();
});

it("deletes a deal from every cached index that lists it, and Undo puts it back", async () => {
  const indexes = ["INBOX", "Label_deal", "Label_pending"];
  // Gmail no longer has the pending label on the message, while the cached index still lists it.
  for (const labelId of indexes) await setMeta(`labelIdx:${labelId}`, ["d"]);
  await deals.activate();
  document.querySelector<HTMLButtonElement>('[data-action="delete"]')!.click();
  await vi.waitFor(() => expect(getUndoDepth()).toBe(1));
  expect(gmail.labelsOf("d")).toContain("TRASH");
  for (const labelId of indexes) expect(await getMeta(`labelIdx:${labelId}`)).toEqual([]);

  await popUndo()!.undo();
  expect(gmail.labelsOf("d")).not.toContain("TRASH");
  expect(gmail.labelsOf("d")).toContain("INBOX");
  for (const labelId of indexes) expect(await getMeta(`labelIdx:${labelId}`)).toEqual(["d"]);
  expect(document.querySelector(".deals-row")).not.toBeNull();
});

it("removes the row of a deal Gmail no longer has, with nothing to undo", async () => {
  for (const labelId of ["Label_deal", "Label_pending"]) await setMeta(`labelIdx:${labelId}`, ["d"]);
  await deals.activate();
  gmail.messages.delete("d");
  document.querySelector<HTMLButtonElement>('[data-action="delete"]')!.click();
  await vi.waitFor(async () => expect((await getSummaryRecords(SUMMARY_DEALS_STORE, ["d"])).size).toBe(0));
  expect(document.querySelector(".deals-row")).toBeNull();
  for (const labelId of ["Label_deal", "Label_pending"]) expect(await getMeta(`labelIdx:${labelId}`)).toEqual([]);
  expect(getUndoDepth()).toBe(0);
});

it("puts the row back when Gmail fails to read the message, and keeps it indexed", async () => {
  await setMeta("labelIdx:Label_pending", ["d"]);
  await deals.activate();
  gmail.failingPaths.push(/^\/messages\/d$/);
  document.querySelector<HTMLButtonElement>('[data-action="delete"]')!.click();
  expect(document.querySelector(".deals-row")).toBeNull();
  await vi.waitFor(() => expect(document.querySelector(".deals-row")).not.toBeNull());
  expect(document.body.textContent).toContain("Delete failed: Gmail API 500");
  expect(gmail.labelsOf("d")).not.toContain("TRASH");
  expect(await getMeta("labelIdx:Label_pending")).toEqual(["d"]);
  expect(getUndoDepth()).toBe(0);
});
