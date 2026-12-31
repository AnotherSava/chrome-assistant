import { loadSettings } from "@core/settings.js";
import { errorText } from "@core/error-display.js";
import { fetchLabels, renewTokenSilently, searchLabelMessageIds } from "./gmail-api.js";
import { trashListed } from "./trash.js";
import { clearIconFailure, showIconFailure } from "./action-icon.js";

// Moves Board Game Arena's "it's your turn" mail to Trash once BGA's Games in progress page shows
// no table waiting for the user.

export const KEY_BGA_TURN_CLEANUP = "ca_bga_turn_cleanup";

const TURN_LABEL = "notifications/bga/turn";
const PAGE_URL = /^https:\/\/boardgamearena\.com\/gameinprogress\/?(?:[?#]|$)/;

/** The user's own choice, or, until they make one, on for an unpacked install and off for a store install. */
export async function isBgaTurnCleanupEnabled(): Promise<boolean> {
  const { [KEY_BGA_TURN_CLEANUP]: chosen } = await loadSettings({ [KEY_BGA_TURN_CLEANUP]: null as boolean | null });
  return chosen ?? (await chrome.management.getSelf()).installType === "development";
}

/**
 * Runs in the BGA page, so it can use nothing from this module. Reports `bgaNothingWaiting` each time
 * the page comes to show no table waiting for the user. `pagePattern` is the source of PAGE_URL.
 *
 * Read from the live page and its script on 2026-12-30: tables waiting for the user are listed in
 * #section-waiting, which is absent when there are none and the user has hidden it, and again in
 * #section-play, -arena or -tournament with every other table of theirs. A table where it is their
 * turn has an arrow in its red status line. A page without a single table counts as unknown: it
 * looks the same as one whose tables have not been drawn.
 */
function watchGamesInProgress(pagePattern: string): void {
  const POLL_MS = 1000;
  // The tables are drawn after the sections, so one reading is not enough.
  const STEADY_READINGS = 3;
  const page = globalThis as { caBgaTurnTimer?: ReturnType<typeof setInterval> };
  const read = (): "waiting" | "clear" | "unknown" => {
    if (!new RegExp(pagePattern).test(location.href)) return "unknown";
    if (document.querySelector("#section-waiting .bga-table-list-item, .bga-table-list-item span.text-red-600 svg")) return "waiting";
    return document.querySelector("#section-play") && document.querySelector(".bga-player-progress-list__section .bga-table-list-item") ? "clear" : "unknown";
  };
  let last = "";
  let readings = 0;
  clearInterval(page.caBgaTurnTimer);
  page.caBgaTurnTimer = setInterval(() => {
    const state = read();
    readings = state === last ? readings + 1 : 1;
    last = state;
    if (state !== "clear" || readings !== STEADY_READINGS) return;
    try {
      // The service worker doesn't reply, which Chrome reports as a rejection.
      chrome.runtime.sendMessage({ type: "bgaNothingWaiting" }).catch(() => {});
    } catch {
      // The extension was reloaded or updated; its new copy watches from the page's next load.
      clearInterval(page.caBgaTurnTimer);
    }
  }, POLL_MS);
}

/** The side panel is usually closed here, so a failure shows on the toolbar icon. */
function showFailure(err: unknown): void {
  console.error("[bga-turn-cleanup]", err);
  showIconFailure(`BGA turn emails were not deleted: ${errorText(err)}`);
}

async function trashTurnMail(labelIndexChanged: () => void): Promise<void> {
  try {
    if (!(await isBgaTurnCleanupEnabled())) return;
    await renewTokenSilently();
    const label = (await fetchLabels()).find((l) => l.name.toLowerCase() === TURN_LABEL);
    if (!label) throw new Error(`there is no Gmail label "${TURN_LABEL}"`);
    const ids = await searchLabelMessageIds(label.id, "");
    if (ids.length > 0) {
      await trashListed(ids, [label.id]);
      labelIndexChanged();
    }
    clearIconFailure();
  } catch (err) {
    showFailure(err);
  }
}

/** A chrome.tabs.onUpdated listener: starts the watch when a tab reaches the Games in progress page, by a page load or by BGA's in-page navigation. */
export async function watchBgaTab(tabId: number, changeInfo: { status?: string; url?: string }, tab: { url?: string }): Promise<void> {
  if (changeInfo.status !== "complete" && changeInfo.url === undefined) return;
  if (!PAGE_URL.test(tab.url ?? "")) return;
  try {
    if (!(await isBgaTurnCleanupEnabled())) return;
    // chrome-types declares func without parameters, though Chrome passes it args.
    await chrome.scripting.executeScript({ target: { tabId }, func: watchGamesInProgress as () => void, args: [PAGE_URL.source] });
  } catch (err) {
    // A tab closed or moved on while this ran is no failure.
    const now = await chrome.tabs.get(tabId).catch(() => null);
    if (now && PAGE_URL.test(now.url ?? "")) showFailure(err);
  }
}

/** A chrome.runtime.onMessage listener: acts on the watch's report and leaves every other message alone. It never replies. */
export function handleBgaTurnMessage(message: unknown, sender: chrome.runtime.MessageSender, labelIndexChanged: () => void): boolean {
  if ((message as { type?: unknown } | null)?.type === "bgaNothingWaiting" && PAGE_URL.test(sender.url ?? "")) void trashTurnMail(labelIndexChanged);
  return false;
}
