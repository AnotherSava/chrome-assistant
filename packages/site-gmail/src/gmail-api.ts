import type { GmailLabel } from "@core/types.js";
export type { GmailLabel };

const GMAIL_BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

async function getAuthToken(interactive: boolean = true): Promise<string> {
  const result = await chrome.identity.getAuthToken({ interactive });
  if (!result.token) throw new Error("Failed to get auth token");
  return result.token;
}

/**
 * Get a new token without opening Google's sign-in, or throw when that takes one. Work the user didn't start calls it
 * first, so that the requests after it find a token Google accepts. The cached token is dropped because Chrome keeps
 * handing it out after the grant was revoked, and the retry after Gmail's 401 may open the sign-in.
 */
export async function renewTokenSilently(): Promise<void> {
  await chrome.identity.removeCachedAuthToken({ token: await getAuthToken(false) });
  await getAuthToken(false);
}

/** A Gmail API call answered with an error status, kept so a caller can tell "not found" from a failure. */
export class GmailApiError extends Error {
  readonly status: number;
  constructor(response: Response) {
    super(`Gmail API ${response.status}: ${response.statusText}`);
    this.status = response.status;
  }
}

/**
 * What a read found, or null when Gmail answered 404. For a toolbar button's inspection that is a thread shown in
 * another account's tab, where no button belongs: the token is the Chrome profile's account, but the content script
 * runs in every Gmail tab. For a message listed earlier it is one deleted permanently since.
 */
export async function nullIfNotInMailbox<T>(read: Promise<T | null>): Promise<T | null> {
  try {
    return await read;
  } catch (err) {
    if (err instanceof GmailApiError && err.status === 404) return null;
    throw err;
  }
}

let refreshPromise: Promise<string> | null = null;

async function refreshToken(staleToken: string): Promise<string> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      await chrome.identity.removeCachedAuthToken({ token: staleToken });
      return getAuthToken();
    })();
    refreshPromise.finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

/** Send a Gmail API request, once more with a fresh token when the first is rejected as expired; throws GmailApiError on an error status. */
async function gmailRequest(path: string, token: string, init: RequestInit = {}): Promise<Response> {
  const send = (bearer: string): Promise<Response> => fetch(`${GMAIL_BASE}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${bearer}` } });
  let response = await send(token);
  if (response.status === 401) response = await send(await refreshToken(token));
  if (!response.ok) throw new GmailApiError(response);
  return response;
}

async function gmailFetch<T>(path: string, token: string): Promise<T> {
  const response = await gmailRequest(path, token);
  return response.json() as Promise<T>;
}

async function gmailPost(path: string, body: unknown): Promise<void> {
  await gmailRequest(path, await getAuthToken(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

interface LabelsResponse {
  labels?: GmailLabel[];
}

export async function fetchLabels(): Promise<GmailLabel[]> {
  const token = await getAuthToken();
  const data = await gmailFetch<LabelsResponse>("/labels", token);
  return data.labels ?? [];
}

interface MessagesListResponse {
  messages?: { id: string }[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
}

const SYSTEM_LABEL_IN_MAP: Record<string, string> = { INBOX: "inbox", SENT: "sent", STARRED: "starred", IMPORTANT: "important" };

export function buildSearchQuery(labelName: string | string[] | null, scope: string | null, beforeDate?: string | null): string {
  const parts: string[] = [];
  if (labelName) {
    const names = Array.isArray(labelName) ? labelName : [labelName];
    if (names.length === 1) {
      const inClause = SYSTEM_LABEL_IN_MAP[names[0]];
      parts.push(inClause ? `in:${inClause}` : `label:${formatLabelForQuery(names[0])}`);
    } else if (names.length > 1) {
      const formatted = names.map(n => { const inClause = SYSTEM_LABEL_IN_MAP[n]; return inClause ? `in:${inClause}` : `label:${formatLabelForQuery(n)}`; });
      parts.push(`{${formatted.join(" OR ")}}`);
    }
  }
  if (scope) parts.push(`after:${scope}`);
  if (beforeDate) parts.push(`before:${beforeDate}`);
  return parts.join(" ");
}

export interface PageResult {
  ids: string[];
  nextPageToken: string | null;
}

/** Fetch one page of message IDs for a label (null: all mail but Trash and Spam), narrowed by an optional date range and search query. Returns IDs and the next page token (null if no more pages). */
export async function fetchLabelMessageIdsPage(labelId: string | null, pageToken?: string, scopeDate?: string, beforeDate?: string, query?: string): Promise<PageResult> {
  const token = await getAuthToken();
  const qParts: string[] = [];
  let path = "/messages?maxResults=500";
  if (labelId === "NONE") qParts.push("has:nouserlabels");
  else if (labelId !== null) path += `&labelIds=${encodeURIComponent(labelId)}`;
  if (scopeDate) qParts.push(`after:${scopeDate}`);
  if (beforeDate) qParts.push(`before:${beforeDate}`);
  if (query) qParts.push(query);
  if (qParts.length > 0) path += `&q=${encodeURIComponent(qParts.join(" "))}`;
  if (pageToken) path += `&pageToken=${encodeURIComponent(pageToken)}`;
  const data = await gmailFetch<MessagesListResponse>(path, token);
  return { ids: (data.messages ?? []).map(m => m.id), nextPageToken: data.nextPageToken ?? null };
}

/** Fetch one page of message IDs matching a date range (q=after:DATE [before:DATE]). Returns IDs and the next page token (null if no more pages). */
export async function fetchScopedMessageIdsPage(scopeDate: string, pageToken?: string, beforeDate?: string): Promise<PageResult> {
  return fetchLabelMessageIdsPage(null, pageToken, scopeDate, beforeDate);
}

/** Format a label name for use in a Gmail search query. */
export function formatLabelForQuery(labelName: string): string {
  return `"${labelName.replace(/"/g, "").replace(/[/ ]/g, "-").toLowerCase()}"`;
}

export interface MessageMetadata { id: string; threadId: string; labelIds: string[]; subject: string; from: string; date: number }
export interface MessageFull extends MessageMetadata { body: string }

interface MessagePart {
  mimeType?: string;
  body?: { data?: string };
  parts?: MessagePart[];
  headers?: { name: string; value: string }[];
}

interface MessageGetResponse {
  id: string;
  threadId?: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: MessagePart;
}

function internalDateMs(message: MessageGetResponse): number {
  return message.internalDate ? parseInt(message.internalDate, 10) : 0;
}

function parseHeader(headers: { name: string; value: string }[] | undefined, name: string): string {
  if (!headers) return "";
  const lower = name.toLowerCase();
  for (const h of headers) {
    if (h.name.toLowerCase() === lower) return h.value;
  }
  return "";
}

function decodeBase64Url(data: string): string {
  const padded = data + "=".repeat((4 - (data.length % 4)) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

function findPart(part: MessagePart, mimeType: string): MessagePart | null {
  if (part.mimeType === mimeType && part.body?.data) return part;
  for (const child of part.parts ?? []) {
    const found = findPart(child, mimeType);
    if (found) return found;
  }
  return null;
}

function stripHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style").forEach((el) => el.remove());
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
}

function extractBodyText(payload: MessagePart | undefined): string {
  if (!payload) return "";
  const html = findPart(payload, "text/html");
  if (html?.body?.data) return stripHtml(decodeBase64Url(html.body.data));
  const plain = findPart(payload, "text/plain");
  if (plain?.body?.data) return decodeBase64Url(plain.body.data);
  return "";
}

/** Asks for a message or thread without bodies, with the headers messageMetadata reads. */
const METADATA_QUERY = "format=metadata&metadataHeaders=Subject&metadataHeaders=From";

function messageMetadata(m: MessageGetResponse): MessageMetadata {
  return { id: m.id, threadId: m.threadId ?? m.id, labelIds: m.labelIds ?? [], subject: parseHeader(m.payload?.headers, "Subject"), from: parseHeader(m.payload?.headers, "From"), date: internalDateMs(m) };
}

async function fetchOneMessageMetadata(id: string, token: string): Promise<MessageMetadata> {
  return messageMetadata(await gmailFetch<MessageGetResponse>(`/messages/${encodeURIComponent(id)}?${METADATA_QUERY}`, token));
}

async function fetchOneMessageFull(id: string, token: string): Promise<MessageFull> {
  const path = `/messages/${encodeURIComponent(id)}?format=full`;
  const data = await gmailFetch<MessageGetResponse>(path, token);
  return { ...messageMetadata(data), body: extractBodyText(data.payload) };
}

async function fetchMessagesConcurrent<T>(ids: string[], concurrency: number, fetchOne: (id: string, token: string) => Promise<T>, onProgress?: (done: number, total: number) => void): Promise<T[]> {
  if (ids.length === 0) return [];
  const token = await getAuthToken();
  const results: T[] = new Array(ids.length);
  let nextIndex = 0;
  let done = 0;
  const workers: Promise<void>[] = [];
  const workerCount = Math.min(concurrency, ids.length);
  for (let w = 0; w < workerCount; w++) {
    workers.push((async () => {
      while (true) {
        const i = nextIndex++;
        if (i >= ids.length) return;
        results[i] = await fetchOne(ids[i], token);
        done++;
        if (onProgress) onProgress(done, ids.length);
      }
    })());
  }
  await Promise.all(workers);
  return results;
}

/** Fetch metadata (labels, subject, from, date) for many messages. */
export async function fetchMessagesMetadata(ids: string[], concurrency: number = 10, onProgress?: (done: number, total: number) => void): Promise<MessageMetadata[]> {
  return fetchMessagesConcurrent(ids, concurrency, fetchOneMessageMetadata, onProgress);
}

/** fetchMessagesMetadata for ids that may be out of date: leaves out the messages the mailbox no longer has. */
export async function fetchExistingMessagesMetadata(ids: string[]): Promise<MessageMetadata[]> {
  const messages = await fetchMessagesConcurrent(ids, 10, (id, token) => nullIfNotInMailbox(fetchOneMessageMetadata(id, token)));
  return messages.filter((m) => m !== null);
}

/** Fetch metadata for every message of a thread. */
export async function fetchThreadMetadata(threadId: string): Promise<MessageMetadata[]> {
  const data = await gmailFetch<{ messages?: MessageGetResponse[] }>(`/threads/${encodeURIComponent(threadId)}?${METADATA_QUERY}`, await getAuthToken());
  return (data.messages ?? []).map(messageMetadata);
}

/** Fetch full messages (metadata + decoded body text) for many messages. */
export async function fetchMessagesFull(ids: string[], concurrency: number = 5, onProgress?: (done: number, total: number) => void): Promise<MessageFull[]> {
  return fetchMessagesConcurrent(ids, concurrency, fetchOneMessageFull, onProgress);
}

/** A thread message with what the topic mute needs: its labels, Subject and List-Id headers, and every text part decoded but otherwise raw (HTML keeps its markup, so link targets survive). */
export interface ThreadMessage { id: string; labelIds: string[]; date: number; subject: string; listId: string; bodies: string[] }

function collectTextBodies(part: MessagePart | undefined, out: string[]): string[] {
  if (!part) return out;
  if ((part.mimeType === "text/plain" || part.mimeType === "text/html") && part.body?.data) out.push(decodeBase64Url(part.body.data));
  for (const child of part.parts ?? []) collectTextBodies(child, out);
  return out;
}

/** Every message of a thread, in full. */
export async function fetchThreadMessages(threadId: string): Promise<ThreadMessage[]> {
  const token = await getAuthToken();
  const data = await gmailFetch<{ messages?: MessageGetResponse[] }>(`/threads/${encodeURIComponent(threadId)}?format=full`, token);
  return (data.messages ?? []).map((m) => ({ id: m.id, labelIds: m.labelIds ?? [], date: internalDateMs(m), subject: parseHeader(m.payload?.headers, "Subject"), listId: parseHeader(m.payload?.headers, "List-Id"), bodies: collectTextBodies(m.payload, []) }));
}

/** IDs of every message in a label (null: all mail but Trash and Spam) that matches a search query, all pages. */
export async function searchLabelMessageIds(labelId: string | null, query: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const page = await fetchLabelMessageIdsPage(labelId, pageToken, undefined, undefined, query);
    ids.push(...page.ids);
    pageToken = page.nextPageToken ?? undefined;
  } while (pageToken);
  return ids;
}

export interface MessageListHeaders { id: string; subject: string; listId: string }

async function fetchOneMessageListHeaders(id: string, token: string): Promise<MessageListHeaders> {
  const data = await gmailFetch<MessageGetResponse>(`/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=List-Id`, token);
  return { id: data.id, subject: parseHeader(data.payload?.headers, "Subject"), listId: parseHeader(data.payload?.headers, "List-Id") };
}

/** Subject and List-Id headers of many messages. */
export async function fetchMessagesListHeaders(ids: string[]): Promise<MessageListHeaders[]> {
  return fetchMessagesConcurrent(ids, 10, fetchOneMessageListHeaders);
}

/** Batch-modify labels on a set of messages. */
export async function modifyMessageLabels(ids: string[], addLabelIds: string[], removeLabelIds: string[]): Promise<void> {
  // batchModify takes at most 1000 ids per call.
  for (let start = 0; start < ids.length; start += 1000) {
    await gmailPost("/messages/batchModify", { ids: ids.slice(start, start + 1000), addLabelIds, removeLabelIds });
  }
}

/** Remove a label from messages (e.g. archive = remove "pending"). */
export async function archiveMessages(ids: string[], pendingLabelId: string): Promise<void> {
  await modifyMessageLabels(ids, [], [pendingLabelId]);
}

/** Re-add a label to messages (undo archive). */
export async function unarchiveMessages(ids: string[], pendingLabelId: string): Promise<void> {
  await modifyMessageLabels(ids, [pendingLabelId], []);
}

/** Move messages to Trash (recoverable, 30-day window). */
export async function trashMessages(ids: string[]): Promise<void> {
  await modifyMessageLabels(ids, ["TRASH"], []);
}

/** Restore messages from Trash (undo delete). */
export async function untrashMessages(ids: string[]): Promise<void> {
  await modifyMessageLabels(ids, [], ["TRASH"]);
}

