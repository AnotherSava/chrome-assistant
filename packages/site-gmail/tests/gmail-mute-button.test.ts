// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { conversationPage, GROUPS_IO_MESSAGE, PLAIN_MESSAGE } from "./fixtures/gmail-conversation.js";
import { MUTE_LINK } from "./fixtures/groupsio-pages.js";

const TOPIC = { muteLink: MUTE_LINK, listKey: "18xx.groups.io", subject: "1830 brown zone price", threadInboxIds: ["1a00000000000002"] };

/** What the service worker answers; each test sets what it needs. */
let inspectAnswer: unknown;
let muteAnswer: Promise<unknown>;
const sendMessage = vi.fn(async (request: { type: string; threadId: string }): Promise<unknown> => {
  if (request.type === "inspectGroupsIoTopic") return typeof inspectAnswer === "function" ? (inspectAnswer as (id: string) => unknown)(request.threadId) : inspectAnswer;
  return muteAnswer;
});
const runtime: { id?: string; sendMessage: typeof sendMessage } = { id: "extension-id", sendMessage };
(globalThis as Record<string, unknown>).chrome = { runtime };

let threadCounter = 0;
/** Opens a conversation under a thread id no earlier test used. */
function openConversation(...messages: string[]): string {
  const threadId = `1a0000000000${String(100 + threadCounter++)}`;
  document.body.innerHTML = conversationPage(threadId, ...messages);
  return threadId;
}

function muteButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-assistant-mute-topic] [role=button]");
}

function toastText(): string {
  return document.querySelector("[data-assistant-toast]")?.shadowRoot?.querySelector(".text")?.textContent ?? "";
}

function toastControl(label: string): HTMLElement | null {
  const root = document.querySelector("[data-assistant-toast]")?.shadowRoot;
  return [...(root?.querySelectorAll<HTMLElement>("a, button") ?? [])].find((el) => el.textContent === label) ?? null;
}

function inspected(threadId: string): boolean {
  return sendMessage.mock.calls.some(([r]) => r.type === "inspectGroupsIoTopic" && r.threadId === threadId);
}

await import("../src/gmail-mute-button.js");

beforeEach(() => {
  sendMessage.mockClear();
  runtime.id = "extension-id";
  inspectAnswer = (threadId: string) => ({ ok: true, topic: { ...TOPIC, threadId } });
  muteAnswer = Promise.resolve({ ok: true, subject: TOPIC.subject, archived: 3, outcome: { kind: "muted", notice: "You have muted the topic." } });
});

describe("the toolbar button", () => {
  it("appears after Gmail's Archive/Spam/Delete group for a groups.io conversation", async () => {
    const threadId = openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
    expect(inspected(threadId)).toBe(true);
    const group = muteButton()!.closest(".G-Ni")!;
    expect(group.previousElementSibling?.querySelector('[act="10"]')).not.toBeNull();
    expect(muteButton()!.textContent).toBe("Mute topic");
    expect(muteButton()!.className).toBe("T-I J-J5-Ji T-I-ax7 L3");
  });

  it("asks nothing and shows nothing for a conversation without a groups.io mute link", async () => {
    const threadId = openConversation(PLAIN_MESSAGE);
    await new Promise((r) => setTimeout(r, 400));
    expect(inspected(threadId)).toBe(false);
    expect(muteButton()).toBeNull();
  });

  it("shows nothing when the service worker finds no groups.io topic in the thread", async () => {
    inspectAnswer = { ok: true, topic: null };
    const threadId = openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(inspected(threadId)).toBe(true));
    await new Promise((r) => setTimeout(r, 400));
    expect(muteButton()).toBeNull();
  });

  it("checks a footer that renders after the toolbar", async () => {
    const threadId = openConversation();
    await new Promise((r) => setTimeout(r, 400));
    expect(inspected(threadId)).toBe(false);
    document.querySelector('[role="main"]')!.insertAdjacentHTML("beforeend", GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
  });

  it("goes when Gmail opens another conversation, and comes back for that one's own topic", async () => {
    openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
    openConversation(PLAIN_MESSAGE);
    await vi.waitFor(() => expect(muteButton()).toBeNull());
    const third = openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
    muteButton()!.click();
    expect(sendMessage).toHaveBeenCalledWith({ type: "muteGroupsIoTopic", threadId: third });
  });

  it("puts itself back when Gmail redraws the toolbar", async () => {
    openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
    const toolbar = document.querySelector('[gh="mtb"]')!;
    toolbar.replaceWith(toolbar.cloneNode(true));
    document.querySelector("[data-assistant-mute-topic]")!.remove();
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
  });

  it("says so when the conversation can't be checked, and checks again on request", async () => {
    inspectAnswer = { ok: false, error: "Gmail API 500: Internal Server Error" };
    openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(toastText()).toBe("Couldn't check this conversation for a groups.io topic: Gmail API 500: Internal Server Error."));
    inspectAnswer = (threadId: string) => ({ ok: true, topic: { ...TOPIC, threadId } });
    toastControl("Check again")!.click();
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
  });

  it("asks for a reload when the extension changed under the page", async () => {
    inspectAnswer = () => { throw new Error("Extension context invalidated."); };
    openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(toastText()).toBe("Couldn't check this conversation for a groups.io topic: the extension was reloaded or updated after this Gmail tab opened, so reload the tab."));
    expect(toastControl("Reload")).not.toBeNull();
  });
});

describe("muting", () => {
  async function clickMute(): Promise<string> {
    const threadId = openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
    muteButton()!.click();
    return threadId;
  }

  it("sends the request inside the click, so the click's gesture goes with it", async () => {
    const threadId = openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
    sendMessage.mockClear();
    muteButton()!.click();
    expect(sendMessage).toHaveBeenCalledWith({ type: "muteGroupsIoTopic", threadId });
    expect(toastText()).toBe('Muting "1830 brown zone price"…');
  });

  it("reports the archive and the mute, and links the muted topics page", async () => {
    const pressed: string[] = [];
    openConversation(GROUPS_IO_MESSAGE);
    for (const type of ["mousedown", "mouseup", "click"]) document.querySelector('[act="7"]')!.addEventListener(type, () => pressed.push(type));
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
    muteButton()!.click();
    await vi.waitFor(() => expect(toastText()).toBe('Archived 3 messages of "1830 brown zone price". Muted on groups.io ("You have muted the topic.").'));
    expect(toastControl("Muted topics")?.getAttribute("href")).toBe("https://groups.io/topics?m=1");
    expect(document.querySelector("[data-assistant-toast]")!.shadowRoot!.querySelector(".error")).toBeNull();
    expect(pressed).toEqual(["mousedown", "mouseup", "click"]);
  });

  it("says plainly that it muted when groups.io showed no notice", async () => {
    muteAnswer = Promise.resolve({ ok: true, subject: TOPIC.subject, archived: 2, outcome: { kind: "muted", notice: null } });
    await clickMute();
    await vi.waitFor(() => expect(toastText()).toBe('Archived 2 messages of "1830 brown zone price". Muted on groups.io.'));
  });

  it.each([
    [{ kind: "declined", tabId: 50 }, "Without access to groups.io the extension can't answer its question: confirm the mute on the groups.io tab."],
    [{ kind: "login", tabId: 50 }, "groups.io asks you to log in on its tab, and asks the mute question after."],
    [{ kind: "unexpected", reason: "the page didn't load after Yes", tabId: 50 }, "Not muted on groups.io: the page didn't load after Yes. The groups.io tab is left open."],
    [{ kind: "unexpected", reason: "Chrome opened no tab", tabId: null }, "Not muted on groups.io: Chrome opened no tab."],
  ])("shows what groups.io did not do as an error: %o", async (outcome, text) => {
    muteAnswer = Promise.resolve({ ok: true, subject: TOPIC.subject, archived: 1, outcome });
    await clickMute();
    await vi.waitFor(() => expect(toastText()).toBe(`Archived 1 message of "1830 brown zone price". ${text}`));
    expect(document.querySelector("[data-assistant-toast]")!.shadowRoot!.querySelector(".error")).not.toBeNull();
  });

  it("says what was archived when the groups.io step failed, and offers to try again", async () => {
    muteAnswer = Promise.resolve({ ok: false, error: "This function must be called during a user gesture", archived: 2 });
    await clickMute();
    await vi.waitFor(() => expect(toastText()).toBe('Archived 2 messages of "1830 brown zone price", but couldn\'t mute it on groups.io: This function must be called during a user gesture.'));
    muteAnswer = Promise.resolve({ ok: true, subject: TOPIC.subject, archived: 0, outcome: { kind: "muted", notice: "You have muted the topic." } });
    sendMessage.mockClear();
    toastControl("Try again")!.click();
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "muteGroupsIoTopic" }));
    await vi.waitFor(() => expect(toastText()).toContain("Archived 0 messages"));
  });

  it("reports a failure before anything was archived, and leaves Gmail's Archive alone", async () => {
    muteAnswer = Promise.resolve({ ok: false, error: "Gmail API 500: Internal Server Error", archived: null });
    const pressed: string[] = [];
    openConversation(GROUPS_IO_MESSAGE);
    document.querySelector('[act="7"]')!.addEventListener("mousedown", () => pressed.push("mousedown"));
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
    muteButton()!.click();
    await vi.waitFor(() => expect(toastText()).toBe('Couldn\'t mute "1830 brown zone price": Gmail API 500: Internal Server Error.'));
    expect(pressed).toEqual([]);
  });

  it("ignores clicks while a mute is under way", async () => {
    let finish!: (value: unknown) => void;
    muteAnswer = new Promise((resolve) => { finish = resolve; });
    await clickMute();
    expect(muteButton()!.getAttribute("aria-disabled")).toBe("true");
    muteButton()!.click();
    expect(sendMessage.mock.calls.filter(([r]) => r.type === "muteGroupsIoTopic")).toHaveLength(1);
    finish({ ok: true, subject: TOPIC.subject, archived: 3, outcome: { kind: "muted", notice: "Muted." } });
    await vi.waitFor(() => expect(muteButton()!.getAttribute("aria-disabled")).toBe("false"));
  });

  it("offers the groups.io tab it left open, which stays behind Gmail", async () => {
    muteAnswer = Promise.resolve({ ok: true, subject: TOPIC.subject, archived: 1, outcome: { kind: "unexpected", reason: "groups.io's muted topics page doesn't list the topic", tabId: 50 } });
    await clickMute();
    await vi.waitFor(() => expect(toastText()).toBe('Archived 1 message of "1830 brown zone price". Not muted on groups.io: groups.io\'s muted topics page doesn\'t list the topic. The groups.io tab is left open.'));
    toastControl("Show groups.io tab")!.click();
    expect(sendMessage).toHaveBeenLastCalledWith({ type: "showGroupsIoTab", tabId: 50 });
  });

  it("says when the groups.io tab it left open is gone", async () => {
    muteAnswer = Promise.resolve({ ok: true, subject: TOPIC.subject, archived: 1, outcome: { kind: "login", tabId: 50 } });
    await clickMute();
    await vi.waitFor(() => expect(toastControl("Show groups.io tab")).not.toBeNull());
    sendMessage.mockImplementationOnce(async () => ({ ok: false, error: "No tab with id: 50." }));
    toastControl("Show groups.io tab")!.click();
    await vi.waitFor(() => expect(toastText()).toBe("Couldn't show the groups.io tab: No tab with id: 50.."));
  });

  it("reports a click in a Gmail tab the extension's reload orphaned, and frees the button", async () => {
    const threadId = openConversation(GROUPS_IO_MESSAGE);
    await vi.waitFor(() => expect(muteButton()).not.toBeNull());
    delete runtime.id;
    muteButton()!.click();
    await vi.waitFor(() => expect(toastText()).toBe('Couldn\'t mute "1830 brown zone price": the extension was reloaded or updated after this Gmail tab opened, so reload the tab.'));
    expect(toastControl("Reload")).not.toBeNull();
    expect(sendMessage.mock.calls.some(([r]) => r.type === "muteGroupsIoTopic" && r.threadId === threadId)).toBe(false);
    await vi.waitFor(() => expect(muteButton()!.getAttribute("aria-disabled")).toBe("false"));
  });

  it("survives sendMessage throwing in the click itself", async () => {
    await clickMute();
    await vi.waitFor(() => expect(muteButton()!.getAttribute("aria-disabled")).toBe("false"));
    sendMessage.mockImplementationOnce(() => { throw new Error("Extension context invalidated."); });
    muteButton()!.click();
    await vi.waitFor(() => expect(toastText()).toContain("so reload the tab."));
    await vi.waitFor(() => expect(muteButton()!.getAttribute("aria-disabled")).toBe("false"));
  });
});
