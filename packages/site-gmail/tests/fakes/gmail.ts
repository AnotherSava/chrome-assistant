// An in-memory fake of the slice of the Gmail API the topic mute, Delete same subject, the BGA turn
// cleanup and the Summary tab's deletes use, answering through a fetch stub: labels.list,
// messages.get (metadata), threads.get, messages.list with a label, a subject: query with an optional
// from:, or both, and messages.batchModify. Its subject: search matches when every word of the quoted
// phrase occurs in the subject, which is looser than Gmail's phrase match and so exercises the header
// check that has to follow it.

import { MUTE_LINK } from "../fixtures/groupsio-pages.js";

export interface FakeMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  date: number;
  subject: string;
  listId?: string;
  from?: string;
  plain?: string;
  html?: string;
}

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

function encode(text: string): string {
  return Buffer.from(text, "utf-8").toString("base64url");
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== "");
}

export class FakeGmail {
  readonly messages = new Map<string, FakeMessage>();
  readonly labels: { id: string; name: string; type: string }[] = [];
  readonly batchModifyBodies: { ids: string[]; addLabelIds: string[]; removeLabelIds: string[] }[] = [];
  /** Paths (after the users/me prefix) that answer 500. */
  readonly failingPaths: RegExp[] = [];

  constructor(messages: FakeMessage[]) {
    for (const m of messages) this.messages.set(m.id, { ...m, labelIds: [...m.labelIds] });
  }

  labelsOf(id: string): string[] {
    return this.messages.get(id)!.labelIds;
  }

  inInbox(): string[] {
    return [...this.messages.values()].filter((m) => m.labelIds.includes("INBOX")).map((m) => m.id).sort();
  }

  private headers(m: FakeMessage): { name: string; value: string }[] {
    const h = [{ name: "Subject", value: m.subject }];
    if (m.listId !== undefined) h.push({ name: "List-Id", value: m.listId });
    if (m.from !== undefined) h.push({ name: "From", value: m.from });
    return h;
  }

  private full(m: FakeMessage): unknown {
    const parts: unknown[] = [];
    if (m.plain !== undefined) parts.push({ mimeType: "text/plain", body: { data: encode(m.plain) } });
    if (m.html !== undefined) parts.push({ mimeType: "text/html", body: { data: encode(m.html) } });
    return { id: m.id, threadId: m.threadId, labelIds: m.labelIds, internalDate: String(m.date), payload: { mimeType: "multipart/alternative", headers: this.headers(m), parts } };
  }

  readonly fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (!url.href.startsWith(API)) throw new TypeError("Failed to fetch");
    const path = url.pathname.slice(new URL(API).pathname.length);
    if (this.failingPaths.some((re) => re.test(path))) return new Response("{}", { status: 500, statusText: "Internal Server Error" });
    const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });
    const method = (init.method ?? "GET").toUpperCase();

    if (method === "POST" && path === "/messages/batchModify") {
      const body = JSON.parse(init.body as string) as { ids: string[]; addLabelIds: string[]; removeLabelIds: string[] };
      this.batchModifyBodies.push(body);
      for (const id of body.ids) {
        const m = this.messages.get(id)!;
        m.labelIds = [...m.labelIds.filter((l) => !body.removeLabelIds.includes(l)), ...body.addLabelIds];
      }
      return new Response(null, { status: 204 });
    }
    const thread = path.match(/^\/threads\/([^/]+)$/);
    if (thread) {
      // Gmail answers 404 for a thread its mailbox doesn't hold, such as one from another account's tab.
      const messages = [...this.messages.values()].filter((m) => m.threadId === thread[1]).sort((a, b) => a.date - b.date);
      if (messages.length === 0) return new Response("{}", { status: 404, statusText: "Not Found" });
      return json({ id: thread[1], messages: messages.map((m) => this.full(m)) });
    }
    const message = path.match(/^\/messages\/([^/]+)$/);
    if (message) {
      const m = this.messages.get(decodeURIComponent(message[1]));
      if (!m) return new Response("{}", { status: 404, statusText: "Not Found" });
      return json({ id: m.id, threadId: m.threadId, labelIds: m.labelIds, internalDate: String(m.date), payload: { headers: this.headers(m).filter((h) => url.searchParams.getAll("metadataHeaders").includes(h.name)) } });
    }
    if (path === "/labels") return json({ labels: this.labels });
    if (path === "/messages") {
      const label = url.searchParams.get("labelIds");
      const q = url.searchParams.get("q");
      const query = q === null && label !== null ? ["", "", ""] : (q ?? "").match(/^(?:from:(\S+) )?subject:"([^"]*)"$/);
      if (!query) throw new Error(`FakeGmail: unsupported query ${q}`);
      const [, from, phrase] = query;
      const wanted = words(phrase);
      const hits = [...this.messages.values()].filter((m) => !m.labelIds.includes("TRASH") && !m.labelIds.includes("SPAM") && (label === null || m.labelIds.includes(label)) && (!from || (m.from ?? "").includes(from)) && wanted.every((w) => words(m.subject).includes(w)));
      return json({ messages: hits.map((m) => ({ id: m.id, threadId: m.threadId })) });
    }
    throw new Error(`FakeGmail: unsupported ${method} ${path}`);
  };
}

/** A groups.io footer as it arrives in plain text and in HTML, carrying the made-up mute link from groupsio-pages.ts. */
export { MUTE_LINK };
export const FOOTER_PLAIN = `-=-=-=-=-=-=-=-=-=-=-=-\nGroups.io Links: You receive all messages sent to this group.\nView/Reply Online (#5120): https://groups.io/g/18xx/message/5120\nMute This Topic: ${MUTE_LINK}\n-=-=-=-=-=-=-=-=-=-=-=-`;
export const FOOTER_HTML = `<div>Groups.io Links: <a href="https://groups.io/g/18xx/message/5120">View/Reply Online (#5120)</a> | <a href="${MUTE_LINK}">Mute This Topic</a> | <a href="https://groups.io/g/18xx/post">New Topic</a></div>`;
export const LIST_ID = '"18xx" <18xx.groups.io>';
