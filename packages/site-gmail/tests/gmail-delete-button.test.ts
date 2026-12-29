// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { CALENDAR_MESSAGE, conversationPage, PLAIN_MESSAGE } from "./fixtures/gmail-conversation.js";

const SUBJECT = "Notification: water plants";
const TRASHED = { ids: ["p1", "p2"], inboxIds: ["p1"], indexed: {} };

let answers: Record<string, unknown>;
const sendMessage = vi.fn(async (request: { type: string }): Promise<unknown> => answers[request.type]);
(globalThis as Record<string, unknown>).chrome = { runtime: { id: "extension-id", sendMessage } };

let threadCounter = 0;
function openConversation(message: string): string {
  const threadId = `1b0000000000${String(100 + threadCounter++)}`;
  document.body.innerHTML = conversationPage(threadId, message);
  return threadId;
}

function deleteButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-assistant-delete-same-subject] [role=button]");
}

function toastText(): string {
  return document.querySelector("[data-assistant-toast]")?.shadowRoot?.querySelector(".text")?.textContent ?? "";
}

function toastButton(label: string): HTMLElement {
  const root = document.querySelector("[data-assistant-toast]")!.shadowRoot!;
  return [...root.querySelectorAll<HTMLElement>("button")].find((el) => el.textContent === label)!;
}

await import("../src/gmail-delete-button.js");

beforeEach(() => {
  sendMessage.mockClear();
  answers = { inspectSameSubject: { ok: true, found: { subject: SUBJECT } }, trashSameSubject: { ok: true, trashed: TRASHED }, restoreSameSubject: { ok: true } };
});

/** Opens a calendar notification, clicks the button, and returns the events Gmail's own Delete received. */
async function clickDelete(): Promise<{ threadId: string; pressed: string[] }> {
  const threadId = openConversation(CALENDAR_MESSAGE);
  const pressed: string[] = [];
  for (const type of ["mousedown", "mouseup", "click"]) document.querySelector('[act="10"]')!.addEventListener(type, () => pressed.push(type));
  await vi.waitFor(() => expect(deleteButton()).not.toBeNull());
  deleteButton()!.click();
  return { threadId, pressed };
}

describe("the Delete same subject button", () => {
  it("asks nothing and shows nothing for another sender's conversation", async () => {
    openConversation(PLAIN_MESSAGE);
    await new Promise((r) => setTimeout(r, 400));
    expect(sendMessage).not.toHaveBeenCalled();
    expect(deleteButton()).toBeNull();
  });

  it("deletes, presses Gmail's own Delete, and offers Undo", async () => {
    const { threadId, pressed } = await clickDelete();
    expect(sendMessage).toHaveBeenLastCalledWith({ type: "trashSameSubject", threadId });
    await vi.waitFor(() => expect(toastText()).toBe(`Moved 2 messages of "${SUBJECT}" to Trash.`));
    expect(pressed).toEqual(["mousedown", "mouseup", "click"]);
    toastButton("Undo").click();
    expect(sendMessage).toHaveBeenLastCalledWith({ type: "restoreSameSubject", trashed: TRASHED });
    await vi.waitFor(() => expect(toastText()).toBe(`Restored 2 messages of "${SUBJECT}".`));
  });

  it("reports a failed delete, leaves Gmail's Delete alone, and tries again on request", async () => {
    answers.trashSameSubject = { ok: false, error: "Gmail API 500: Internal Server Error" };
    const { pressed } = await clickDelete();
    await vi.waitFor(() => expect(toastText()).toBe(`Couldn't delete "${SUBJECT}": Gmail API 500: Internal Server Error.`));
    expect(pressed).toEqual([]);
    await vi.waitFor(() => expect(deleteButton()!.getAttribute("aria-disabled")).toBe("false"));
    answers.trashSameSubject = { ok: true, trashed: TRASHED };
    toastButton("Try again").click();
    await vi.waitFor(() => expect(toastText()).toContain("Moved 2 messages"));
  });

  it("offers a failed restore again", async () => {
    answers.restoreSameSubject = { ok: false, error: "Gmail API 500: Internal Server Error" };
    await clickDelete();
    await vi.waitFor(() => expect(toastText()).toContain("Moved 2 messages"));
    toastButton("Undo").click();
    await vi.waitFor(() => expect(toastText()).toBe(`Couldn't restore "${SUBJECT}": Gmail API 500: Internal Server Error.`));
    answers.restoreSameSubject = { ok: true };
    toastButton("Try again").click();
    await vi.waitFor(() => expect(toastText()).toContain("Restored 2 messages"));
  });
});
