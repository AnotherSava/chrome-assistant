import "fake-indexeddb/auto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeGmail, type FakeMessage } from "./fakes/gmail.js";
import type { TrashedMessages } from "../src/subject-delete.js";

(globalThis as Record<string, unknown>).chrome = { identity: { getAuthToken: vi.fn(async () => ({ token: "t" })), removeCachedAuthToken: vi.fn() } };

const { handleSubjectDeleteMessage } = await import("../src/subject-delete-service.js");
const { clearAll, closeDatabase, getMeta, openDatabase, setMeta } = await import("../src/cache-db.js");

const CALENDAR = '"Google Calendar" <calendar-notification@google.com>';
const PLANTS = 'Notification: water "big" plants';

/** The open conversation p1, the event's other occurrences, and look-alikes that must stay. */
function mailbox(): FakeMessage[] {
  return [
    { id: "p1", threadId: "t1", labelIds: ["INBOX", "Label_1"], date: 5000, subject: `${PLANTS} @ Tue 29 Dec 2026 13:00 - 14:00 (PST) (me)`, from: CALENDAR },
    { id: "p2", threadId: "t2", labelIds: ["INBOX", "UNREAD"], date: 4000, subject: `${PLANTS} @ Sat 26 Dec 2026 13:00 - 14:00 (PST) (me)`, from: CALENDAR },
    { id: "p3", threadId: "t3", labelIds: ["Label_1"], date: 3000, subject: `${PLANTS} @ Thu 24 Dec 2026 (Home)`, from: CALENDAR },
    { id: "trashed", threadId: "t4", labelIds: ["TRASH"], date: 2000, subject: `${PLANTS} @ Tue 22 Dec 2026 (me)`, from: CALENDAR },
    { id: "longer", threadId: "t5", labelIds: ["INBOX"], date: 2000, subject: `${PLANTS} again @ Tue 22 Dec 2026 (me)`, from: CALENDAR },
    { id: "venue", threadId: "t6", labelIds: ["INBOX"], date: 2000, subject: `${PLANTS} @ Bob's @ Tue 22 Dec 2026 (me)`, from: CALENDAR },
    { id: "canceled", threadId: "t7", labelIds: ["INBOX"], date: 2000, subject: 'Canceled: water "big" plants @ Tue 22 Dec 2026 (me)', from: CALENDAR },
    { id: "person", threadId: "t8", labelIds: ["INBOX"], date: 2000, subject: `${PLANTS} @ Tue 22 Dec 2026 (me)`, from: '"calendar-notification@google.com" <someone@example.com>' },
  ];
}

let gmail: FakeGmail;
const labelIndexChanged = vi.fn();

beforeEach(async () => {
  labelIndexChanged.mockClear();
  gmail = new FakeGmail(mailbox());
  vi.stubGlobal("fetch", gmail.fetch);
  await openDatabase();
  await clearAll();
});

afterEach(async () => {
  await closeDatabase();
  vi.unstubAllGlobals();
});

function ask(message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    expect(handleSubjectDeleteMessage(message, resolve, labelIndexChanged)).toBe(true);
  });
}

function inTrash(): string[] {
  return [...gmail.messages.values()].filter((m) => m.labelIds.includes("TRASH")).map((m) => m.id).sort();
}

async function trash(threadId: string): Promise<TrashedMessages> {
  const reply = await ask({ type: "trashSameSubject", threadId }) as { ok: boolean; trashed: TrashedMessages };
  expect(reply.ok).toBe(true);
  return reply.trashed;
}

describe("handleSubjectDeleteMessage", () => {
  it("leaves messages that aren't its own to other listeners", () => {
    expect(handleSubjectDeleteMessage({ type: "inspectGroupsIoTopic", threadId: "t1" }, vi.fn(), labelIndexChanged)).toBe(false);
    expect(handleSubjectDeleteMessage({ type: "trashSameSubject" }, vi.fn(), labelIndexChanged)).toBe(false);
    expect(handleSubjectDeleteMessage({ type: "restoreSameSubject" }, vi.fn(), labelIndexChanged)).toBe(false);
    expect(handleSubjectDeleteMessage(null, vi.fn(), labelIndexChanged)).toBe(false);
  });

  it("finds the subject without its date, keeping an @ in the event's own title", async () => {
    expect(await ask({ type: "inspectSameSubject", threadId: "t1" })).toEqual({ ok: true, found: { subject: PLANTS } });
    expect(await ask({ type: "inspectSameSubject", threadId: "t6" })).toEqual({ ok: true, found: { subject: `${PLANTS} @ Bob's` } });
  });

  it("finds nothing in another sender's mail, a trashed conversation, or another account's thread", async () => {
    for (const threadId of ["t8", "t4", "t-other-account"]) expect(await ask({ type: "inspectSameSubject", threadId })).toEqual({ ok: true, found: null });
  });

  it("answers a failed inspection with Gmail's error", async () => {
    gmail.failingPaths.push(/^\/threads\//);
    expect(await ask({ type: "inspectSameSubject", threadId: "t1" })).toEqual({ ok: false, error: "Gmail API 500: Internal Server Error" });
  });

  it("trashes the event's mail, archived included, and nothing that only looks like it", async () => {
    const trashed = await trash("t1");
    expect([...trashed.ids].sort()).toEqual(["p1", "p2", "p3"]);
    expect([...trashed.inboxIds].sort()).toEqual(["p1", "p2"]);
    expect(inTrash()).toEqual(["p1", "p2", "p3", "trashed"]);
  });

  it("restores exactly what it trashed, to the inbox where it was there", async () => {
    const trashed = await trash("t1");
    // The restore must put INBOX back itself if moving to Trash took it away.
    for (const id of trashed.ids) gmail.messages.get(id)!.labelIds = gmail.labelsOf(id).filter((l) => l !== "INBOX");
    expect(await ask({ type: "restoreSameSubject", trashed })).toEqual({ ok: true });
    expect(inTrash()).toEqual(["trashed"]);
    expect(gmail.labelsOf("p1")).toContain("INBOX");
    expect(gmail.labelsOf("p2")).toContain("INBOX");
    expect(gmail.labelsOf("p3")).toEqual(["Label_1"]);
  });

  it("drops the messages from the cached label indexes and puts them back on restore", async () => {
    await setMeta("labelIdx:INBOX", ["x", "p1", "p2"]);
    await setMeta("labelIdx:NONE", ["p2", "y"]);
    const trashed = await trash("t1");
    expect(await getMeta("labelIdx:INBOX")).toEqual(["x"]);
    expect(await getMeta("labelIdx:NONE")).toEqual(["y"]);
    expect(labelIndexChanged).toHaveBeenCalledTimes(1);
    await ask({ type: "restoreSameSubject", trashed });
    expect(labelIndexChanged).toHaveBeenCalledTimes(2);
    expect((await getMeta<string[]>("labelIdx:INBOX"))!.sort()).toEqual(["p1", "p2", "x"]);
    expect((await getMeta<string[]>("labelIdx:NONE"))!.sort()).toEqual(["p2", "y"]);
    // Label_1 has no index yet; a partial one would pass for the whole label.
    expect(await getMeta("labelIdx:Label_1")).toBeUndefined();
  });

  it("trashes nothing when the search fails or the conversation doesn't qualify", async () => {
    expect(await ask({ type: "trashSameSubject", threadId: "t8" })).toEqual({ ok: false, error: "the conversation no longer holds a calendar notification" });
    gmail.failingPaths.push(/^\/messages$/);
    expect(await ask({ type: "trashSameSubject", threadId: "t1" })).toEqual({ ok: false, error: "Gmail API 500: Internal Server Error" });
    expect(gmail.batchModifyBodies).toEqual([]);
    expect(labelIndexChanged).not.toHaveBeenCalled();
  });
});
