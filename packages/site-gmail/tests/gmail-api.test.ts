import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildSearchQuery, formatLabelForQuery, type PageResult } from "../src/gmail-api.js";

describe("buildSearchQuery", () => {
  it("returns empty string with no filters", () => {
    expect(buildSearchQuery(null, null)).toBe("");
  });

  it("adds label filter with name escaping for user labels", () => {
    expect(buildSearchQuery("Work/Projects", null)).toBe('label:"work-projects"');
  });

  it("escapes quotes in label names", () => {
    expect(buildSearchQuery('My "Label"', null)).toBe('label:"my-label"');
  });

  it("converts spaces to dashes in labels", () => {
    expect(buildSearchQuery("My Label", null)).toBe('label:"my-label"');
  });

  it("uses in:inbox for INBOX system label", () => {
    expect(buildSearchQuery("INBOX", null)).toBe("in:inbox");
  });

  it("uses in:sent for SENT system label", () => {
    expect(buildSearchQuery("SENT", null)).toBe("in:sent");
  });

  it("uses in:starred for STARRED system label", () => {
    expect(buildSearchQuery("STARRED", null)).toBe("in:starred");
  });

  it("uses in:important for IMPORTANT system label", () => {
    expect(buildSearchQuery("IMPORTANT", null)).toBe("in:important");
  });

  it("adds after:scope when provided", () => {
    expect(buildSearchQuery("INBOX", "2024/01/01")).toBe("in:inbox after:2024/01/01");
  });

  it("adds before:date when provided", () => {
    expect(buildSearchQuery(null, null, "2024/06/01")).toBe("before:2024/06/01");
  });

  it("combines label, scope, and beforeDate", () => {
    const result = buildSearchQuery("Work", "2024/01/01", "2024/06/01");
    expect(result).toBe('label:"work" after:2024/01/01 before:2024/06/01');
  });

  it("omits beforeDate when null", () => {
    const result = buildSearchQuery("Work", "2024/01/01", null);
    expect(result).toBe('label:"work" after:2024/01/01');
  });

  it("omits scope when null", () => {
    const result = buildSearchQuery("Reports", null);
    expect(result).toBe('label:"reports"');
  });

  it("produces single label format for single-element array", () => {
    expect(buildSearchQuery(["Work"], null)).toBe('label:"work"');
  });

  it("produces OR-grouped format for multiple labels", () => {
    const result = buildSearchQuery(["Games", "Games/18xx", "Games/Chess"], null);
    expect(result).toBe('{label:"games" OR label:"games-18xx" OR label:"games-chess"}');
  });

  it("combines multiple labels with scope and beforeDate", () => {
    const result = buildSearchQuery(["Work", "Work/Projects"], "2024/01/01", "2024/06/01");
    expect(result).toBe('{label:"work" OR label:"work-projects"} after:2024/01/01 before:2024/06/01');
  });

  it("mixes system and user labels in OR group", () => {
    const result = buildSearchQuery(["INBOX", "Work"], null);
    expect(result).toBe('{in:inbox OR label:"work"}');
  });

  it("system label with scope produces in: with after:", () => {
    const result = buildSearchQuery("SENT", "2024/01/01");
    expect(result).toBe("in:sent after:2024/01/01");
  });
});


describe("formatLabelForQuery", () => {
  it("lowercases and quotes label names", () => {
    expect(formatLabelForQuery("INBOX")).toBe('"inbox"');
  });

  it("replaces slashes with dashes", () => {
    expect(formatLabelForQuery("Work/Projects")).toBe('"work-projects"');
  });

  it("replaces spaces with dashes", () => {
    expect(formatLabelForQuery("My Label")).toBe('"my-label"');
  });

  it("strips quotes from label names", () => {
    expect(formatLabelForQuery('My "Special" Label')).toBe('"my-special-label"');
  });
});

describe("fetchLabelMessageIdsPage", () => {
  let capturedUrls: string[];

  beforeEach(() => {
    capturedUrls = [];
    vi.stubGlobal("chrome", { identity: { getAuthToken: vi.fn().mockResolvedValue({ token: "test-token" }), removeCachedAuthToken: vi.fn() } });
  });

  it("returns ids and nextPageToken from a single page", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "m1" }, { id: "m2" }], nextPageToken: "tok2" }) };
    }));
    const { fetchLabelMessageIdsPage } = await import("../src/gmail-api.js");
    const result: PageResult = await fetchLabelMessageIdsPage("INBOX");
    expect(result.ids).toEqual(["m1", "m2"]);
    expect(result.nextPageToken).toBe("tok2");
    expect(capturedUrls.length).toBe(1);
  });

  it("returns null nextPageToken when no more pages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: "m1" }] }) })));
    const { fetchLabelMessageIdsPage } = await import("../src/gmail-api.js");
    const result = await fetchLabelMessageIdsPage("INBOX");
    expect(result.nextPageToken).toBeNull();
  });

  it("passes pageToken when provided", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, json: async () => ({ messages: [] }) };
    }));
    const { fetchLabelMessageIdsPage } = await import("../src/gmail-api.js");
    await fetchLabelMessageIdsPage("INBOX", "page2");
    const url = capturedUrls[0];
    expect(url).toContain("pageToken=page2");
  });

  it("includes scopeDate and beforeDate in query", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, json: async () => ({ messages: [] }) };
    }));
    const { fetchLabelMessageIdsPage } = await import("../src/gmail-api.js");
    await fetchLabelMessageIdsPage("Label_1", undefined, "2024/01/01", "2024/06/01");
    const qParam = decodeURIComponent(new URL(capturedUrls[0]).searchParams.get("q") ?? "");
    expect(qParam).toBe("after:2024/01/01 before:2024/06/01");
  });

  it("returns empty ids when no messages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })));
    const { fetchLabelMessageIdsPage } = await import("../src/gmail-api.js");
    const result = await fetchLabelMessageIdsPage("INBOX");
    expect(result.ids).toEqual([]);
    expect(result.nextPageToken).toBeNull();
  });
});

describe("fetchScopedMessageIdsPage", () => {
  let capturedUrls: string[];

  beforeEach(() => {
    capturedUrls = [];
    vi.stubGlobal("chrome", { identity: { getAuthToken: vi.fn().mockResolvedValue({ token: "test-token" }), removeCachedAuthToken: vi.fn() } });
  });

  it("returns ids and nextPageToken from a single page", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "s1" }, { id: "s2" }], nextPageToken: "stok2" }) };
    }));
    const { fetchScopedMessageIdsPage } = await import("../src/gmail-api.js");
    const result = await fetchScopedMessageIdsPage("2024/01/01");
    expect(result.ids).toEqual(["s1", "s2"]);
    expect(result.nextPageToken).toBe("stok2");
  });

  it("includes after:scopeDate in query", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, json: async () => ({ messages: [] }) };
    }));
    const { fetchScopedMessageIdsPage } = await import("../src/gmail-api.js");
    await fetchScopedMessageIdsPage("2024/03/15");
    const qParam = decodeURIComponent(new URL(capturedUrls[0]).searchParams.get("q") ?? "");
    expect(qParam).toBe("after:2024/03/15");
  });

  it("passes pageToken when provided", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, json: async () => ({ messages: [] }) };
    }));
    const { fetchScopedMessageIdsPage } = await import("../src/gmail-api.js");
    await fetchScopedMessageIdsPage("2024/01/01", "nextPage");
    expect(capturedUrls[0]).toContain("pageToken=nextPage");
  });

  it("returns null nextPageToken when no more pages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: "s1" }] }) })));
    const { fetchScopedMessageIdsPage } = await import("../src/gmail-api.js");
    const result = await fetchScopedMessageIdsPage("2024/01/01");
    expect(result.nextPageToken).toBeNull();
  });
});


describe("an expired token", () => {
  type Sent = { url: string; method: string; authorization: string; contentType: string | undefined; body: unknown };
  let sent: Sent[];
  let removeCachedAuthToken: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sent = [];
    removeCachedAuthToken = vi.fn(async () => {});
    vi.stubGlobal("chrome", { identity: { getAuthToken: vi.fn().mockResolvedValueOnce({ token: "stale" }).mockResolvedValue({ token: "fresh" }), removeCachedAuthToken } });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      sent.push({ url, method: init.method ?? "GET", authorization: headers.Authorization, contentType: headers["Content-Type"], body: init.body });
      if (headers.Authorization === "Bearer stale") return { ok: false, status: 401, statusText: "Unauthorized" };
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "m1" }] }) };
    }));
  });

  it("is dropped and a read is sent again with a fresh one", async () => {
    const { fetchLabelMessageIdsPage } = await import("../src/gmail-api.js");
    expect((await fetchLabelMessageIdsPage("INBOX")).ids).toEqual(["m1"]);
    expect(removeCachedAuthToken).toHaveBeenCalledWith({ token: "stale" });
    expect(sent.map((s) => s.authorization)).toEqual(["Bearer stale", "Bearer fresh"]);
    expect(sent[1].url).toBe(sent[0].url);
  });

  it("is dropped and a change is sent again with a fresh one, method and body unchanged", async () => {
    const { modifyMessageLabels } = await import("../src/gmail-api.js");
    await modifyMessageLabels(["m1"], [], ["INBOX"]);
    expect(sent.map((s) => s.authorization)).toEqual(["Bearer stale", "Bearer fresh"]);
    expect(sent[1]).toEqual({ ...sent[0], authorization: "Bearer fresh" });
    expect(sent[1].method).toBe("POST");
    expect(sent[1].contentType).toBe("application/json");
  });
});
