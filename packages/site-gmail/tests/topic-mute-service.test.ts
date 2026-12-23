import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeGmail, FOOTER_PLAIN, LIST_ID, MUTE_LINK } from "./fakes/gmail.js";

const removeFromLabelIndex = vi.fn(async () => {});
vi.mock("../src/cache-db.js", () => ({ removeFromLabelIndex }));
const muteOnGroupsIo = vi.fn();
const showGroupsIoTab = vi.fn();
vi.mock("../src/groupsio-confirm.js", () => ({ GROUPS_IO_ORIGIN: "https://groups.io/*", muteOnGroupsIo, showGroupsIoTab }));

const permissionsRequest = vi.fn();
(globalThis as Record<string, unknown>).chrome = {
  permissions: { request: permissionsRequest },
  identity: { getAuthToken: vi.fn(async () => ({ token: "t" })), removeCachedAuthToken: vi.fn() },
};

const { handleTopicMuteMessage } = await import("../src/topic-mute-service.js");

let gmail: FakeGmail;

beforeEach(() => {
  gmail = new FakeGmail([
    { id: "a1", threadId: "t1", labelIds: ["INBOX", "UNREAD"], date: 1000, subject: "[18xx] 1830 brown zone price", listId: LIST_ID, plain: FOOTER_PLAIN },
    { id: "a2", threadId: "t1", labelIds: ["INBOX"], date: 2000, subject: "Re: [18xx] 1830 brown zone price", listId: LIST_ID, plain: FOOTER_PLAIN },
    { id: "b1", threadId: "t2", labelIds: ["INBOX"], date: 1500, subject: "Re: [18xx] 1830 brown zone price", listId: LIST_ID, plain: FOOTER_PLAIN },
    { id: "d1", threadId: "t7", labelIds: ["INBOX"], date: 100, subject: "Lunch?", plain: "No footer." },
  ]);
  vi.stubGlobal("fetch", gmail.fetch);
  removeFromLabelIndex.mockClear();
  permissionsRequest.mockReset().mockResolvedValue(true);
  muteOnGroupsIo.mockReset().mockImplementation(async (_link: string, _subject: string, permission: Promise<boolean>) => {
    await permission;
    return { kind: "muted", notice: "You have muted the topic." };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function ask(message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    expect(handleTopicMuteMessage(message, resolve)).toBe(true);
  });
}

describe("handleTopicMuteMessage", () => {
  it("leaves messages that aren't its own to other listeners", () => {
    const reply = vi.fn();
    expect(handleTopicMuteMessage({ type: "selectionChanged" }, reply)).toBe(false);
    expect(handleTopicMuteMessage({ type: "muteGroupsIoTopic" }, reply)).toBe(false);
    expect(handleTopicMuteMessage({ type: "showGroupsIoTab", tabId: "50" }, reply)).toBe(false);
    expect(reply).not.toHaveBeenCalled();
  });

  it("answers an inspection with the thread's topic, or null", async () => {
    expect(await ask({ type: "inspectGroupsIoTopic", threadId: "t1" })).toEqual({ ok: true, topic: { muteLink: MUTE_LINK, listKey: "18xx.groups.io", subject: "1830 brown zone price", threadInboxIds: ["a1", "a2"] } });
    expect(await ask({ type: "inspectGroupsIoTopic", threadId: "t7" })).toEqual({ ok: true, topic: null });
    expect(permissionsRequest).not.toHaveBeenCalled();
  });

  it("answers no topic for a thread the token's mailbox doesn't hold, as in another account's Gmail tab", async () => {
    expect(await ask({ type: "inspectGroupsIoTopic", threadId: "t-other-account" })).toEqual({ ok: true, topic: null });
  });

  it("answers a failed inspection with Gmail's error", async () => {
    gmail.failingPaths.push(/^\/threads\//);
    expect(await ask({ type: "inspectGroupsIoTopic", threadId: "t1" })).toEqual({ ok: false, error: "Gmail API 500: Internal Server Error" });
  });

  it("asks for groups.io access before its first await, archives the topic, then mutes it on groups.io", async () => {
    const pending = ask({ type: "muteGroupsIoTopic", threadId: "t1" });
    expect(permissionsRequest).toHaveBeenCalledWith({ origins: ["https://groups.io/*"] });
    expect(await pending).toEqual({ ok: true, subject: "1830 brown zone price", archived: 3, outcome: { kind: "muted", notice: "You have muted the topic." } });
    expect(gmail.inInbox()).toEqual(["d1"]);
    expect(muteOnGroupsIo).toHaveBeenCalledWith(MUTE_LINK, "1830 brown zone price", permissionsRequest.mock.results[0].value);
  });

  it("reports a failed archive and opens nothing on groups.io", async () => {
    gmail.failingPaths.push(/^\/messages\/batchModify$/);
    expect(await ask({ type: "muteGroupsIoTopic", threadId: "t1" })).toEqual({ ok: false, error: "Gmail API 500: Internal Server Error", archived: null });
    expect(muteOnGroupsIo).not.toHaveBeenCalled();
  });

  it("reports what it archived when Chrome refuses the groups.io access request", async () => {
    permissionsRequest.mockReturnValue(Promise.reject(new Error("This function must be called during a user gesture")));
    expect(await ask({ type: "muteGroupsIoTopic", threadId: "t1" })).toEqual({ ok: false, error: "This function must be called during a user gesture", archived: 3 });
  });

  it("acts on nothing when the thread no longer carries a groups.io mute link", async () => {
    expect(await ask({ type: "muteGroupsIoTopic", threadId: "t7" })).toEqual({ ok: false, error: "the conversation no longer carries a groups.io mute link", archived: null });
    expect(gmail.batchModifyBodies).toEqual([]);
    expect(muteOnGroupsIo).not.toHaveBeenCalled();
  });

  it("brings a groups.io tab the mute left open to the front on request, and says when it can't", async () => {
    showGroupsIoTab.mockResolvedValueOnce(undefined);
    expect(await ask({ type: "showGroupsIoTab", tabId: 50 })).toEqual({ ok: true });
    expect(showGroupsIoTab).toHaveBeenCalledWith(50);
    showGroupsIoTab.mockRejectedValueOnce(new Error("No tab with id: 50."));
    expect(await ask({ type: "showGroupsIoTab", tabId: 50 })).toEqual({ ok: false, error: "No tab with id: 50." });
  });
});
