import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeGmail, FOOTER_HTML, FOOTER_PLAIN, LIST_ID, MUTE_LINK, type FakeMessage } from "./fakes/gmail.js";

const removeFromLabelIndex = vi.fn(async () => {});
vi.mock("../src/cache-db.js", () => ({ removeFromLabelIndex }));

(globalThis as Record<string, unknown>).chrome = { identity: { getAuthToken: vi.fn(async () => ({ token: "t" })), removeCachedAuthToken: vi.fn() } };

const { inspectConversation, archiveTopic } = await import("../src/topic-mute.js");

const OTHER_LIST = "<1846.groups.io>";

/** The open conversation t1: two group messages and the user's own reply, which quotes the footer but has no List-Id. Then the topic's other inbox mail, and look-alikes that must stay. */
function mailbox(): FakeMessage[] {
  return [
    { id: "a1", threadId: "t1", labelIds: ["INBOX", "UNREAD"], date: 1000, subject: "[18xx] 1830 brown zone price", listId: LIST_ID, plain: `First.\n${FOOTER_PLAIN}`, html: `<p>First.</p>${FOOTER_HTML}` },
    { id: "a2", threadId: "t1", labelIds: ["INBOX"], date: 2000, subject: "Re: [18xx] 1830 brown zone price", listId: LIST_ID, plain: `Second.\n${FOOTER_PLAIN}` },
    { id: "a3", threadId: "t1", labelIds: ["SENT"], date: 3000, subject: "Re: [18xx] 1830 brown zone price", plain: `Mine.\n> ${FOOTER_PLAIN}` },
    { id: "b1", threadId: "t2", labelIds: ["INBOX", "UNREAD", "Label_7"], date: 1500, subject: "RE:  [18xx]   1830 Brown Zone Price", listId: "<18xx.groups.io>", html: `<p>Split thread.</p>${FOOTER_HTML}` },
    { id: "b2", threadId: "t3", labelIds: ["INBOX"], date: 1600, subject: "Fwd: Re: [18xx] 1830 brown zone price", listId: LIST_ID },
    { id: "c1", threadId: "t4", labelIds: ["INBOX"], date: 1700, subject: "[1846] 1830 brown zone price", listId: OTHER_LIST },
    { id: "c2", threadId: "t5", labelIds: ["INBOX"], date: 1800, subject: "[18xx] 1830 brown zone price update", listId: LIST_ID },
    { id: "c3", threadId: "t6", labelIds: ["Label_9"], date: 1900, subject: "[18xx] 1830 brown zone price", listId: LIST_ID },
    { id: "d1", threadId: "t7", labelIds: ["INBOX"], date: 100, subject: "Lunch?", plain: "No footer here." },
  ];
}

let gmail: FakeGmail;

beforeEach(() => {
  gmail = new FakeGmail(mailbox());
  vi.stubGlobal("fetch", gmail.fetch);
  removeFromLabelIndex.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("inspectConversation", () => {
  it("takes the topic from the newest group message, skipping the user's own reply", async () => {
    const topic = await inspectConversation("t1");
    expect(topic).toEqual({ muteLink: MUTE_LINK, listKey: "18xx.groups.io", subject: "1830 brown zone price", threadInboxIds: ["a1", "a2"] });
  });

  it("finds the link in an HTML-only footer, where it is only an href", async () => {
    const topic = await inspectConversation("t2");
    expect(topic?.muteLink).toBe(MUTE_LINK);
    expect(topic?.subject).toBe("1830 Brown Zone Price");
  });

  it("answers null for a conversation without a groups.io mute link", async () => {
    expect(await inspectConversation("t7")).toBeNull();
  });

  it("answers null for a link without a List-Id, as in a forwarded footer", async () => {
    gmail = new FakeGmail([{ id: "e1", threadId: "t8", labelIds: ["INBOX"], date: 1, subject: "Fwd: something", plain: FOOTER_PLAIN }]);
    vi.stubGlobal("fetch", gmail.fetch);
    expect(await inspectConversation("t8")).toBeNull();
  });
});

describe("archiveTopic", () => {
  it("removes INBOX from the conversation and the topic's other inbox mail, and from nothing else", async () => {
    const topic = (await inspectConversation("t1"))!;
    const archived = await archiveTopic(topic);
    expect(archived).toBe(4);
    expect(gmail.inInbox()).toEqual(["c1", "c2", "d1"]);
    expect(gmail.batchModifyBodies).toHaveLength(1);
    expect(gmail.batchModifyBodies[0].addLabelIds).toEqual([]);
    expect(gmail.batchModifyBodies[0].removeLabelIds).toEqual(["INBOX"]);
    expect([...gmail.batchModifyBodies[0].ids].sort()).toEqual(["a1", "a2", "b1", "b2"]);
    expect(removeFromLabelIndex).toHaveBeenCalledWith("INBOX", expect.arrayContaining(["a1", "a2", "b1", "b2"]));
  });

  it("leaves UNREAD and every other label alone", async () => {
    await archiveTopic((await inspectConversation("t1"))!);
    expect(gmail.labelsOf("a1")).toEqual(["UNREAD"]);
    expect(gmail.labelsOf("b1")).toEqual(["UNREAD", "Label_7"]);
    expect(gmail.labelsOf("c3")).toEqual(["Label_9"]);
  });

  it("archives nothing and calls nothing when the topic's mail has already left the inbox", async () => {
    const topic = (await inspectConversation("t1"))!;
    await archiveTopic(topic);
    gmail.batchModifyBodies.length = 0;
    const again = await archiveTopic({ ...topic, threadInboxIds: [] });
    expect(again).toBe(0);
    expect(gmail.batchModifyBodies).toEqual([]);
  });

  it("strips every leading reply prefix, Re[2]: included, before comparing subjects", async () => {
    gmail = new FakeGmail([
      { id: "a1", threadId: "t1", labelIds: ["INBOX"], date: 1, subject: "[18xx] Rust", listId: LIST_ID, plain: FOOTER_PLAIN },
      { id: "b1", threadId: "t2", labelIds: ["INBOX"], date: 2, subject: "Re: Re[2]: RE: [18xx] Rust", listId: LIST_ID },
      { id: "c1", threadId: "t3", labelIds: ["INBOX"], date: 3, subject: "[18xx] Rust belt", listId: LIST_ID },
    ]);
    vi.stubGlobal("fetch", gmail.fetch);
    expect(await archiveTopic((await inspectConversation("t1"))!)).toBe(2);
    expect(gmail.inInbox()).toEqual(["c1"]);
  });

  it("strips only the group tag, keeping a bracket of the topic's own title in the subject and the match", async () => {
    gmail = new FakeGmail([
      { id: "a1", threadId: "t1", labelIds: ["INBOX"], date: 1, subject: "[18xx] [1846] Rules question", listId: LIST_ID, plain: FOOTER_PLAIN },
      { id: "b1", threadId: "t2", labelIds: ["INBOX"], date: 2, subject: "Re: [18xx] Re: [18xx] [1846] Rules question", listId: LIST_ID },
      { id: "c1", threadId: "t3", labelIds: ["INBOX"], date: 3, subject: "[18xx] [1830] Rules question", listId: LIST_ID },
      { id: "c2", threadId: "t4", labelIds: ["INBOX"], date: 4, subject: "[18xx] Rules question", listId: LIST_ID },
    ]);
    vi.stubGlobal("fetch", gmail.fetch);
    const topic = (await inspectConversation("t1"))!;
    expect(topic.subject).toBe("[1846] Rules question");
    expect(await archiveTopic(topic)).toBe(2);
    expect(gmail.inInbox()).toEqual(["c1", "c2"]);
  });

  it("throws when Gmail refuses the change, archiving nothing", async () => {
    gmail.failingPaths.push(/^\/messages\/batchModify$/);
    await expect(archiveTopic((await inspectConversation("t1"))!)).rejects.toThrow("Gmail API 500");
    expect(gmail.inInbox()).toContain("a1");
    expect(removeFromLabelIndex).not.toHaveBeenCalled();
  });
});
