import type { PinMode } from "@core/types.js";
import { loadSettings, onSettingChanged } from "@core/settings.js";
import { errorText, type ErrorHint } from "@core/error-display.js";
import { type GmailLabel, buildSearchQuery } from "./gmail-api.js";
import { CacheManager, type CacheProgress, type ResultPush } from "./cache-manager.js";
import { handleTopicMuteMessage } from "./topic-mute-service.js";
import { handleSubjectDeleteMessage } from "./subject-delete-service.js";
import { initIconTitle } from "./action-icon.js";
import { handleBgaTurnMessage, watchBgaTab } from "./bga-turn-cleanup.js";

const GMAIL_PATTERN = /^https:\/\/mail\.google\.com\//;
const CHROME_WEB_STORE_URL = "https://chromewebstore.google.com/detail/another-assistant-for-gma/hmkfblmfbeakcddfocbnochpmbaiaakl";

/** Cached install type — populated at SW startup. "development" = loaded unpacked, "normal" = Chrome Web Store. chrome.management.getSelf() is the one management method that doesn't require the "management" permission. */
let installType: chrome.management.ExtensionInfo["installType"] | null = null;
chrome.management.getSelf().then((info) => { installType = info.installType; }).catch(() => {});

function buildFetchErrorHint(errorText: string): ErrorHint | null {
  if (/bad client id/i.test(errorText)) {
    if (installType === "development") {
      return {
        text: "Chrome may be using an extension ID from before the manifest \"key\" was set. Remove the extension from chrome://extensions and load unpacked again — the reload button (and Extensions Reloader) doesn't recompute the ID.",
      };
    }
    return {
      text: "The extension's ID doesn't match the OAuth client registration. Try reinstalling the published version:",
      linkText: "Chrome Web Store listing",
      linkUrl: CHROME_WEB_STORE_URL,
    };
  }
  if (/OAuth2 not granted|user.+(denied|cancel)/i.test(errorText)) {
    return { text: "Click the extension icon and grant access to Gmail when the consent screen appears." };
  }
  if (/Failed to fetch|NetworkError|net::ERR/i.test(errorText)) {
    return { text: "Check your internet connection and reload Gmail." };
  }
  return null;
}

interface PortSelection { labelId: string | null; scopeTimestamp: number | null }
interface PortState { onSearchTab: boolean; gmailTabId: number | null; gmailTabUrl: string | null; windowId: number | null; lastScopeTimestamp: number | null | undefined; lastSelection: PortSelection | null; pushGeneration: number }
const portState = new Map<chrome.runtime.Port, PortState>();
const pendingReturnToInbox = new Map<number, ReturnType<typeof setTimeout>>();
/** Last hash fragment the extension navigated each tab to via selectionChanged — used to suppress userNavigated for our own navigations. */
const lastExtensionNavHash = new Map<number, string>();
/** Per-tab generation counter for navigateGmailToLabel — prevents stale loadLabels callbacks from navigating to an outdated label after rapid label changes. Keyed by tabId to avoid cross-tab interference in multi-window scenarios. */
const navGeneration = new Map<number, number>();
/** Summary label-name lookups that arrived before labels finished loading. Flushed once labels are available, so Summary never has to know about the label list or wait on a push. */
interface PendingLabelRequest { port: chrome.runtime.Port; labelName: string; requestId: string }
let pendingLabelRequests: PendingLabelRequest[] = [];
let pinMode: PinMode = "pinned";
let returnToInbox = true;
let includeChildren = true;

const cacheManager = new CacheManager();
let currentAccountPath: string | null = null;
const CACHE_ALARM_NAME = "cache-keepalive";

/** Relay cache manager result pushes to all connected sidepanel ports. For ports whose last selection differs from the pushed filterConfig, compute and send their own results so multi-window use stays fresh. */
function relayResultPush(result: ResultPush): void {
  const { labelId, coLabelCounts, counts, filterConfig, partial } = result;
  // Ensure all active port scopes are fetched by the orchestrator (multi-window support)
  for (const [, s] of portState) {
    const ts = s.lastSelection?.scopeTimestamp ?? s.lastScopeTimestamp;
    if (ts !== null && ts !== undefined) cacheManager.requestScopeFetch(ts);
  }
  for (const [port, state] of portState) {
    const sel = state.lastSelection;
    // Determine the port's effective scope — from explicit selection or from stored scope
    const portScope = sel?.scopeTimestamp ?? state.lastScopeTimestamp;
    const effectivePortScope = portScope ?? null;
    // If this port's selection matches the pushed filterConfig, relay directly
    if (sel ? (sel.labelId === filterConfig.labelId && sel.scopeTimestamp === filterConfig.scopeTimestamp) : (effectivePortScope === filterConfig.scopeTimestamp)) {
      // Bump generation to invalidate any in-flight pushResultsForPort() for this port
      state.pushGeneration++;
      try {
        port.postMessage({ type: "filterResults", labelId, coLabelCounts, counts, filterConfig, partial });
      } catch { /* port may be dead */ }
    } else {
      // This port has a different selection or scope — compute its own results
      pushResultsForPort(port, sel ?? { labelId: null, scopeTimestamp: effectivePortScope });
    }
  }
}

/** Compute and send results for a specific port's selection. Skips when the port's scope hasn't been fetched yet — the orchestrator will push results once the scope arrives via requestScopeFetch. */
function pushResultsForPort(port: chrome.runtime.Port, sel: PortSelection): void {
  const { labelId, scopeTimestamp } = sel;
  // Guard: don't send unscoped data tagged as scoped — wait for scope fetch to complete
  if (!cacheManager.isScopeReady(scopeTimestamp)) return;
  const state = portState.get(port);
  if (!state) return;
  const myGeneration = ++state.pushGeneration;
  const portFilterConfig = { labelId, includeChildren, scopeTimestamp };
  (async () => {
    let portCoLabelCounts: Record<string, number> = {};
    if (labelId !== null) {
      const result = await cacheManager.queryLabel(labelId, includeChildren, scopeTimestamp);
      // Discard if a newer push started for this port
      if (state.pushGeneration !== myGeneration) return;
      portCoLabelCounts = result.coLabelCounts;
    }
    const portCounts = await cacheManager.getLabelCounts(undefined, scopeTimestamp);
    // Discard if a newer push started for this port
    if (state.pushGeneration !== myGeneration) return;
    try {
      port.postMessage({ type: "filterResults", labelId, coLabelCounts: portCoLabelCounts, counts: portCounts, filterConfig: portFilterConfig, partial: !cacheManager.isInitialBuildComplete() });
    } catch { /* port may be dead */ }
  })().catch(() => { /* swallow errors */ });
}

cacheManager.setResultCallback(relayResultPush);

let labelsPushed = false;
cacheManager.setProgressCallback((progress: CacheProgress) => {
  // Push labels to all ports the first time the cache manager reports progress —
  // labels are loaded in cacheManager.start() before the loop, so they're available
  // on any progress event regardless of phase (including "scope" during scope fetch).
  if (!labelsPushed) {
    const labels = cacheManager.getLabels();
    if (labels.length > 0) {
      labelsPushed = true;
      const labelsWithNone = labels.some(l => l.id === "NONE") ? labels : [...labels, { id: "NONE", name: "No user labels", type: "system" }];
      broadcast({ type: "labelsReady", labels: labelsWithNone });
    }
  }
  // Answer any Summary label-name lookups that were waiting for labels to load.
  flushPendingLabelRequests();
  broadcast({ type: "cacheState", ...progress });
  if (progress.phase === "complete") {
    // Schedule a future wake-up for incremental refresh — only if no alarm is already pending
    chrome.alarms.get(CACHE_ALARM_NAME).then(existing => {
      if (!existing) chrome.alarms.create(CACHE_ALARM_NAME, { delayInMinutes: 11 });
    }).catch(() => {});
  }
});

// Shared settings defaults — keys match the sidepanel's saveSetting calls
const SHARED_SETTINGS_DEFAULTS = { ca_show_starred: false, ca_show_important: false, ca_include_children: true, ca_concurrency: 10, ca_pin_mode: "pinned" as PinMode, ca_return_to_inbox: true };

/** Apply shared settings from chrome.storage.local to in-memory state. */
function applySharedSettings(settings: Record<string, unknown>): void {
  if ("ca_show_starred" in settings || "ca_show_important" in settings) {
    cacheManager.updateSystemLabelSettings(settings.ca_show_starred as boolean ?? cacheManager.showStarred, settings.ca_show_important as boolean ?? cacheManager.showImportant);
    if (cacheManager.isOrchestratorRunning()) cacheManager.wakeOrchestrator();
  }
  if ("ca_include_children" in settings) {
    includeChildren = settings.ca_include_children as boolean;
    // Re-apply filter config and re-navigate Gmail tabs with updated includeChildren
    const config = cacheManager.getFilterConfig();
    cacheManager.setFilterConfig({ ...config, includeChildren });
    for (const [, s] of portState) {
      if (s.lastSelection && s.gmailTabId !== null && s.gmailTabUrl) {
        navigateToSelection(s.gmailTabId, s.gmailTabUrl, s.lastSelection);
      }
    }
  }
  if ("ca_concurrency" in settings) cacheManager.setConcurrency(settings.ca_concurrency as number);
  if ("ca_pin_mode" in settings) pinMode = settings.ca_pin_mode as PinMode;
  if ("ca_return_to_inbox" in settings) returnToInbox = settings.ca_return_to_inbox as boolean;
}

// Load shared settings on startup and listen for changes
loadSettings(SHARED_SETTINGS_DEFAULTS).then(applySharedSettings);
onSettingChanged(applySharedSettings);

// Keep service worker alive during active cache fetch; restart orchestrator after SW suspension
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CACHE_ALARM_NAME) {
    if (cacheManager.isOrchestratorRunning()) {
      // Orchestrator is active — just wake it (keeps SW alive during expansion/refresh)
      cacheManager.wakeOrchestrator();
    } else {
      // Service worker was suspended and restarted — restore account and restart orchestrator
      chrome.storage.session.get("accountPath", (result) => {
        if (result.accountPath) {
          startOrchestrator(result.accountPath, getScopeForWindow());
        }
      });
    }
  }
});

// We handle open/close manually via togglePanel
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });

void initIconTitle();

/** Get the active scope timestamp from the sidepanel port for a specific window. Falls back to any connected port if no window match. */
function getScopeForWindow(windowId?: number): number | null | undefined {
  if (windowId !== undefined) {
    for (const [, state] of portState) {
      if (state.windowId === windowId && state.lastScopeTimestamp !== undefined) return state.lastScopeTimestamp;
    }
  }
  for (const [, state] of portState) {
    if (state.lastScopeTimestamp !== undefined) return state.lastScopeTimestamp;
  }
  return undefined;
}

/** Start the orchestrator for a Gmail account. Idempotent — if already running for the same account, does nothing. On account change, stops and restarts. */
export function startOrchestrator(accountPath: string, scopeTimestamp?: number | null): void {
  if (cacheManager.isOrchestratorRunning() && currentAccountPath === accountPath) return;
  labelsPushed = false;
  // Invalidate any in-flight pushResultsForPort() calls for all ports so stale data
  // from the previous account doesn't leak through after the switch.
  for (const [, state] of portState) state.pushGeneration++;
  currentAccountPath = accountPath;
  // Persist account path so the alarm handler can restart after SW suspension
  chrome.storage.session.set({ accountPath });
  // Set initial filter config from scope before starting so decide() knows about it.
  // Skip the push to avoid emitting stale counts from the previous account — start() will
  // clear old data and push fresh results after labels load.
  if (scopeTimestamp !== undefined) {
    cacheManager.setFilterConfig({ labelId: null, includeChildren, scopeTimestamp: scopeTimestamp ?? null }, true);
  }
  chrome.alarms.create(CACHE_ALARM_NAME, { periodInMinutes: 0.4 });
  cacheManager.start(accountPath).catch((err) => {
    console.warn("Orchestrator start failed:", err);
    currentAccountPath = null;
    labelsPushed = false;
    chrome.alarms.clear(CACHE_ALARM_NAME).catch(() => {});
    const message = errorText(err);
    const hint = buildFetchErrorHint(message);
    broadcast({ type: "fetchError", errorText: message, hint });
  });
}

/** Resolve a label name to its ID and cached message IDs against the live label list, replying on the port. Returns false (doing nothing) if the answer isn't final yet — labels still loading, or the label's index not yet built — so the caller can queue the request until it is. A name that resolves to no label is answered immediately (genuine absence). */
function tryResolveLabelRequest(port: chrome.runtime.Port, labelName: string, requestId: string): boolean {
  const labels = cacheManager.getLabels();
  if (labels.length === 0) return false;
  const lower = labelName.toLowerCase();
  const labelId = labels.find((l) => l.name.toLowerCase() === lower)?.id ?? null;
  if (labelId !== null && !cacheManager.isLabelReady(labelId)) return false;
  void (async () => {
    const ids = labelId ? await cacheManager.getCachedLabelIds(labelId) : [];
    try { port.postMessage({ type: "labelMessageIds", requestId, labelId, ids }); } catch { /* port may be dead */ }
  })();
  return true;
}

/** Answer queued label-name lookups whose data has since become available; keep the rest queued. Called on every orchestrator progress event, so each request resolves as soon as its label finishes indexing. */
function flushPendingLabelRequests(): void {
  if (pendingLabelRequests.length === 0) return;
  pendingLabelRequests = pendingLabelRequests.filter((req) => !tryResolveLabelRequest(req.port, req.labelName, req.requestId));
}

function isGmail(url: string | undefined): boolean {
  return url !== undefined && GMAIL_PATTERN.test(url);
}

/** Click Gmail's own Refresh toolbar button via an injected script — re-queries the server without a full page reload. Falls back to chrome.tabs.reload if the button can't be located (e.g. non-English UI). */
async function refreshGmailSearchUI(tabId: number): Promise<void> {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: (): boolean => {
        const btn = document.querySelector<HTMLElement>('[role="button"][aria-label="Refresh"]') ?? document.querySelector<HTMLElement>('[aria-label="Refresh"]');
        if (!btn) return false;
        btn.click();
        return true;
      },
    });
    if (results[0]?.result !== true) chrome.tabs.reload(tabId).catch(() => {});
  } catch {
    chrome.tabs.reload(tabId).catch(() => {});
  }
}

function urlHash(url: string): string {
  const idx = url.indexOf("#");
  if (idx === -1) return "";
  try { return decodeURIComponent(url.slice(idx + 1).replace(/\+/g, " ")); } catch { return url.slice(idx + 1).replace(/\+/g, " "); }
}

/** Returns true if the Gmail URL hash is a list/section view (not an individual email). */
export function isGmailListView(url: string): boolean {
  const hashIdx = url.indexOf("#");
  if (hashIdx === -1) return true;
  const hash = url.slice(hashIdx + 1);
  // Known section-only views (no sub-path)
  if (/^(inbox|sent|starred|snoozed|drafts|imp|chats|trash|spam|all|scheduled|settings)$/.test(hash)) return true;
  // Category views: category/social, category/updates, etc.
  if (/^category\/\w+$/.test(hash)) return true;
  // Label views: label/Name or label/Name/SubName (but not label/Name/MessageId)
  // Gmail message IDs in URLs are 16+ char alphanumeric strings
  if (hash.startsWith("label/")) {
    const lastSegment = hash.split("/").pop() ?? "";
    return lastSegment.length < 16 || !/^[A-Za-z0-9_-]+$/.test(lastSegment);
  }
  // Search views — but not individual emails opened from search (search/.../MessageId)
  if (hash.startsWith("search/")) {
    const lastSegment = hash.split("/").pop() ?? "";
    return lastSegment.length < 16 || !/^[A-Za-z0-9_-]+$/.test(lastSegment);
  }
  // Settings sub-pages
  if (hash.startsWith("settings/")) return true;
  // Anything else with a long last segment is likely a message view
  const segments = hash.split("/");
  if (segments.length >= 2) {
    const last = segments[segments.length - 1];
    if (last.length >= 16 && /^[A-Za-z0-9_-]+$/.test(last)) return false;
  }
  return true;
}

function gmailAccountPath(url: string | undefined): string {
  const match = url?.match(/\/mail\/u\/(\d+)\//);
  return `/mail/u/${match ? match[1] : "0"}/`;
}

async function closePanel(tabId: number): Promise<void> {
  try {
    const tab = await chrome.tabs.get(tabId);
    await chrome.sidePanel.close({ windowId: tab.windowId });
  } catch (err) {
    console.warn("Could not close side panel:", err);
  }
}

/** Convert a scope timestamp to a date string for Gmail search queries. Returns null if timestamp is null. */
function scopeDateString(scopeTimestamp: number | null): string | null {
  if (scopeTimestamp === null) return null;
  const d = new Date(scopeTimestamp);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

/** Navigate a Gmail tab to match a selection. If labelId is set, navigates to the label view; otherwise navigates to the scope/all view. */
function navigateToSelection(tabId: number, tabUrl: string, sel: PortSelection): void {
  const base = `https://mail.google.com${gmailAccountPath(tabUrl)}`;
  const scope = scopeDateString(sel.scopeTimestamp);
  if (sel.labelId) {
    navigateGmailToLabel(tabId, base, sel.labelId, scope);
  } else {
    navGeneration.set(tabId, (navGeneration.get(tabId) ?? 0) + 1);
    const url = buildGmailUrl(base, null, scope);
    lastExtensionNavHash.set(tabId, urlHash(url));
    chrome.tabs.update(tabId, { url });
  }
}

/** Navigate a Gmail tab to show the given label. Uses cached labels for URL building; falls back to loadLabels if empty. A generation guard prevents stale loadLabels callbacks from overriding a newer navigation after rapid label changes. */
function navigateGmailToLabel(tabId: number, base: string, labelId: string, scope: string | null): void {
  const gen = (navGeneration.get(tabId) ?? 0) + 1;
  navGeneration.set(tabId, gen);
  const labels = cacheManager.getLabels();
  const doNav = (labels: GmailLabel[]): void => {
    if (gen !== navGeneration.get(tabId)) return;
    // Synthetic NONE label — use has:nouserlabels search
    if (labelId === "NONE") {
      const query = scope ? `has:nouserlabels after:${scope}` : "has:nouserlabels";
      const url = `${base}#search/${encodeURIComponent(query)}`;
      lastExtensionNavHash.set(tabId, urlHash(url));
      chrome.tabs.update(tabId, { url });
      return;
    }
    const label = labels.find(l => l.id === labelId);
    if (!label) return;
    let labelName: string | string[] = label.name;
    if (includeChildren) {
      const descendants = labels.filter(l => l.id !== labelId && l.name.startsWith(label.name + "/"));
      if (descendants.length > 0) labelName = [label.name, ...descendants.map(l => l.name)];
    }
    const url = buildGmailUrl(base, labelName, scope);
    lastExtensionNavHash.set(tabId, urlHash(url));
    chrome.tabs.update(tabId, { url });
  };
  if (labels.length > 0) {
    doNav(labels);
  } else {
    // Labels not yet loaded — load them first, then navigate
    cacheManager.loadLabels().then(() => { doNav(cacheManager.getLabels()); }).catch(() => {});
  }
}

function updateGmailTab(windowId: number, tabId: number | null, tabUrl: string | null): void {
  for (const [, state] of portState) {
    if (state.windowId === windowId) {
      state.gmailTabId = tabId;
      state.gmailTabUrl = tabUrl;
    }
  }
}

/** Post a message to every open side panel. */
function broadcast(message: Record<string, unknown>): void {
  for (const [port] of portState) {
    try { port.postMessage(message); } catch { /* port may be dead */ }
  }
}

function broadcastToWindow(windowId: number, message: Record<string, unknown>): void {
  for (const [port, state] of portState) {
    if (state.windowId === windowId) {
      try { port.postMessage(message); } catch { /* port may be dead */ }
    }
  }
}

function broadcastGmailHash(windowId: number, url: string | null | undefined): void {
  const onGmail = !!url && isGmail(url);
  const hash = onGmail ? urlHash(url!) : "";
  const isListView = !onGmail || isGmailListView(url!);
  broadcastToWindow(windowId, { type: "gmailHashChanged", hash, isListView });
}

/** Tell every open side panel that Delete same subject, its Undo or the BGA turn cleanup changed the cached label indexes, so a list built from them reloads. */
function broadcastLabelIndexChanged(): void {
  broadcast({ type: "labelIndexChanged" });
}

chrome.runtime.onMessage.addListener((message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => handleTopicMuteMessage(message, sendResponse) || handleSubjectDeleteMessage(message, sendResponse, broadcastLabelIndexChanged) || handleBgaTurnMessage(message, sender, broadcastLabelIndexChanged));

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => { void watchBgaTab(tabId, changeInfo, tab); });

chrome.runtime.onConnect.addListener((port: chrome.runtime.Port) => {
  if (port.name !== "sidepanel") return;

  const state: PortState = { onSearchTab: true, gmailTabId: null, gmailTabUrl: null, windowId: null, lastScopeTimestamp: undefined, lastSelection: null, pushGeneration: 0 };
  portState.set(port, state);

  // Window ID will be set by the "initWindow" message from the side panel

  const pushLabelsToPort = (): void => {
    const labels = cacheManager.getLabels();
    if (labels.length === 0) return;
    const labelsWithNone = labels.some(l => l.id === "NONE") ? labels : [...labels, { id: "NONE", name: "No user labels", type: "system" }];
    try { port.postMessage({ type: "labelsReady", labels: labelsWithNone }); } catch { /* port may be dead */ }
  };

  port.onMessage.addListener((message: { type: string; labelId?: string; labelName?: string; scopeTimestamp?: number | null; windowId?: number; requestId?: string; url?: string; query?: string | null }) => {
    if (message.type === "initWindow" && message.windowId !== undefined) {
      state.windowId = message.windowId;
      chrome.tabs.query({ active: true, windowId: message.windowId }).then((tabs) => {
        const tab = tabs[0];
        if (!tab?.id || !tab.url) return;
        if (isGmail(tab.url)) {
          state.gmailTabId = tab.id;
          state.gmailTabUrl = tab.url;
          // Cancel any pending return-to-inbox for this tab (e.g. after service worker restart)
          const pending = pendingReturnToInbox.get(tab.id);
          if (pending !== undefined) { clearTimeout(pending); pendingReturnToInbox.delete(tab.id); }
          const account = gmailAccountPath(tab.url);
          const wasAlreadyRunning = cacheManager.isOrchestratorRunning() && currentAccountPath === account;
          port.postMessage({ type: "resultsReady", accountPath: account });
          try { port.postMessage({ type: "gmailHashChanged", hash: urlHash(tab.url), isListView: isGmailListView(tab.url) }); } catch { /* port may be dead */ }
          startOrchestrator(account, getScopeForWindow(message.windowId));
          // Apply pending selection — selectionChanged may have arrived before
          // gmailTabId was set, so its navigation was skipped. Navigate now.
          if (state.lastSelection) {
            navigateToSelection(tab.id, tab.url!, state.lastSelection);
          }
          // When the orchestrator is already warm, push cached labels and counts immediately
          if (wasAlreadyRunning) {
            pushLabelsToPort();
            const scopeTimestamp = state.lastScopeTimestamp ?? null;
            if (scopeTimestamp !== null) cacheManager.requestScopeFetch(scopeTimestamp);
            pushResultsForPort(port, { labelId: null, scopeTimestamp });
          }
        } else {
          port.postMessage({ type: "notOnGmail" });
        }
      });
    } else if (message.type === "selectionChanged") {
      state.onSearchTab = true;
      const labelId = message.labelId ?? null;
      const scopeTimestamp = message.scopeTimestamp ?? null;
      state.lastSelection = { labelId, scopeTimestamp };
      state.lastScopeTimestamp = scopeTimestamp;
      // Navigate Gmail immediately — independent of cache manager
      if (state.gmailTabId !== null && state.gmailTabUrl) {
        navigateToSelection(state.gmailTabId, state.gmailTabUrl, state.lastSelection!);
      }
      // Inform cache manager — it will push results via callback when data is available
      cacheManager.setFilterConfig({ labelId, includeChildren, scopeTimestamp });
    } else if (message.type === "filtersOff") {
      state.onSearchTab = false;
      // Navigate Gmail to inbox without changing selection state.
      // Invalidate pending navigateGmailToLabel callbacks so a stale loadLabels
      // completion doesn't override this inbox navigation.
      if (state.gmailTabId !== null) navGeneration.set(state.gmailTabId, (navGeneration.get(state.gmailTabId) ?? 0) + 1);
      if (state.gmailTabId !== null && state.gmailTabUrl) {
        const base = `https://mail.google.com${gmailAccountPath(state.gmailTabUrl)}`;
        const url = `${base}#inbox`;
        lastExtensionNavHash.set(state.gmailTabId, "inbox");
        chrome.tabs.update(state.gmailTabId, { url });
      }
    } else if (message.type === "summaryFilter") {
      state.onSearchTab = false;
      if (state.gmailTabId !== null && state.gmailTabUrl) {
        const tabId = state.gmailTabId;
        const base = `https://mail.google.com${gmailAccountPath(state.gmailTabUrl)}`;
        const query = message.query ?? null;
        navGeneration.set(tabId, (navGeneration.get(tabId) ?? 0) + 1);
        const url = query ? `${base}#search/${encodeURIComponent(query)}` : `${base}#inbox`;
        const targetHash = urlHash(url);
        const currentHash = urlHash(state.gmailTabUrl);
        lastExtensionNavHash.set(tabId, targetHash);
        // Same URL: no-op (Gmail is already there). Different URL: SPA navigate.
        if (currentHash !== targetHash) chrome.tabs.update(tabId, { url });
      }
    } else if (message.type === "refreshGmailView") {
      if (state.gmailTabId !== null) void refreshGmailSearchUI(state.gmailTabId);
    } else if (message.type === "openMessage" && message.url !== undefined) {
      const url = message.url;
      if (state.gmailTabId !== null) {
        const tabId = state.gmailTabId;
        navGeneration.set(tabId, (navGeneration.get(tabId) ?? 0) + 1);
        lastExtensionNavHash.set(tabId, urlHash(url));
        chrome.tabs.update(tabId, { url, active: true }).catch(() => {});
      }
    } else if (message.type === "getLabelMessageIds" && message.labelName !== undefined && message.requestId !== undefined) {
      // Summary asks for a label by name; the background owns name→ID resolution against
      // the live label list. If labels haven't loaded yet, queue until they do.
      if (!tryResolveLabelRequest(port, message.labelName, message.requestId)) {
        pendingLabelRequests.push({ port, labelName: message.labelName, requestId: message.requestId });
      }
    } else if (message.type === "resetCache") {
      const account = currentAccountPath ?? (state.gmailTabUrl ? gmailAccountPath(state.gmailTabUrl) : null);
      currentAccountPath = null;
      labelsPushed = false;
      cacheManager.reset().then(() => {
        if (account) startOrchestrator(account, getScopeForWindow(state.windowId ?? undefined));
      });
    }
  });

  port.onDisconnect.addListener(() => {
    const s = portState.get(port);
    if (returnToInbox && s?.onSearchTab && s.gmailTabId !== null && s.gmailTabUrl) {
      const tabId = s.gmailTabId;
      const base = `https://mail.google.com${gmailAccountPath(s.gmailTabUrl)}`;
      // Delay return-to-inbox so reconnects after service worker restarts can cancel it
      const timeoutId = setTimeout(() => {
        pendingReturnToInbox.delete(tabId);
        const url = `${base}#inbox`;
        lastExtensionNavHash.set(tabId, "inbox");
        chrome.tabs.update(tabId, { url }).catch(() => {});
      }, 2000);
      pendingReturnToInbox.set(tabId, timeoutId);
    }
    pendingLabelRequests = pendingLabelRequests.filter((r) => r.port !== port);
    portState.delete(port);
  });
});

// Re-fetch when Gmail tab finishes loading
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (tab.windowId === undefined) return;
  // Cancel pending return-to-inbox if the tab navigated (user moved elsewhere during the delay)
  if (changeInfo.url !== undefined) {
    const pending = pendingReturnToInbox.get(tabId);
    if (pending !== undefined) { clearTimeout(pending); pendingReturnToInbox.delete(tabId); }
  }
  // Detect user-initiated Gmail navigation (hash changes not caused by the extension)
  if (changeInfo.url !== undefined && isGmail(changeInfo.url) && portState.size > 0) {
    const lastHash = lastExtensionNavHash.get(tabId);
    const currentHash = urlHash(changeInfo.url);
    if (lastHash && (currentHash === lastHash || currentHash.startsWith(lastHash + "/"))) {
      // Hash matches (or is a sub-path of) what the extension navigated to — not a user action
    } else if (isGmailListView(changeInfo.url)) {
      // User navigated to a different list view — clear stored hash, mark filters off, and notify sidepanel
      lastExtensionNavHash.delete(tabId);
      if (tab.windowId !== undefined) {
        for (const [, s] of portState) {
          if (s.windowId === tab.windowId) s.onSearchTab = false;
        }
        broadcastToWindow(tab.windowId, { type: "userNavigated" });
      }
    }
    // Keep stored URL fresh for hash-only navigations and notify sidepanel for row highlighting
    if (tab.windowId !== undefined) {
      for (const [, s] of portState) {
        if (s.windowId === tab.windowId && s.gmailTabId === tabId) s.gmailTabUrl = changeInfo.url;
      }
      broadcastGmailHash(tab.windowId, changeInfo.url);
    }
  }
  if (portState.size === 0) return;
  if (changeInfo.status === "complete") {
    const [activeTab] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (activeTab?.id === tabId) {
      if (isGmail(tab.url)) {
        const account = gmailAccountPath(tab.url);
        updateGmailTab(tab.windowId, tabId, tab.url ?? null);
        const currentHash = urlHash(tab.url ?? "");
        const lastHash = lastExtensionNavHash.get(tabId);
        if (!lastHash || (currentHash !== lastHash && !currentHash.startsWith(lastHash + "/"))) {
          broadcastToWindow(tab.windowId, { type: "resultsReady", accountPath: account });
        }
        broadcastGmailHash(tab.windowId, tab.url);
        startOrchestrator(account, getScopeForWindow(tab.windowId));
      } else {
        updateGmailTab(tab.windowId, null, null);
        broadcastToWindow(tab.windowId, { type: "notOnGmail" });
        broadcastGmailHash(tab.windowId, null);
        if (pinMode !== "pinned") closePanel(tabId);
      }
    }
  } else if (changeInfo.url !== undefined && !isGmail(changeInfo.url) && pinMode !== "pinned") {
    const [activeTab] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (activeTab?.id === tabId) closePanel(tabId);
  }
});

// Re-fetch when switching to a Gmail tab
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  if (portState.size === 0) return;
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (isGmail(tab.url)) {
      const account = gmailAccountPath(tab.url);
      updateGmailTab(activeInfo.windowId, activeInfo.tabId, tab.url ?? null);
      broadcastToWindow(activeInfo.windowId, { type: "resultsReady", accountPath: account });
      broadcastGmailHash(activeInfo.windowId, tab.url);
      startOrchestrator(account, getScopeForWindow(activeInfo.windowId));
    } else {
      updateGmailTab(activeInfo.windowId, null, null);
      broadcastToWindow(activeInfo.windowId, { type: "notOnGmail" });
      broadcastGmailHash(activeInfo.windowId, null);
      if (pinMode !== "pinned") closePanel(activeInfo.tabId);
    }
  } catch { /* tab may not exist */ }
});

export function buildGmailUrl(base: string, labelName: string | string[] | null, scope: string | null): string {
  const query = buildSearchQuery(labelName, scope);
  if (!query) return `${base}#all`;
  // Single "in:..." clause with no other filters — use direct hash navigation
  const parts = query.split(" ");
  if (parts.length === 1 && parts[0].startsWith("in:")) {
    const loc = parts[0].slice(3);
    const hashMap: Record<string, string> = { inbox: "inbox", sent: "sent", starred: "starred", important: "imp" };
    return `${base}#${hashMap[loc] ?? loc}`;
  }
  return `${base}#search/${encodeURIComponent(query)}`;
}

function hasPortForWindow(windowId: number): boolean {
  for (const [, state] of portState) {
    if (state.windowId === windowId) return true;
  }
  return false;
}

// Toggle side panel: close if open in this window, open if closed.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  if (tab.windowId !== undefined && hasPortForWindow(tab.windowId)) {
    await closePanel(tab.id);
  } else {
    try { await chrome.sidePanel.open({ tabId: tab.id }); } catch (err) { console.warn("Could not open side panel:", err); }
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-sidepanel") return;
  if (portState.size === 0) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) await closePanel(tab.id);
});

/** Exported for testing — reset cache state */
export function _resetCacheState(): void {
  cacheManager.stop();
  currentAccountPath = null;
  portState.clear();
  chrome.alarms.clear(CACHE_ALARM_NAME).catch(() => {});
}

/** Exported for testing — access the cache manager instance */
export { cacheManager };
