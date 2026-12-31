// The toolbar icon's tooltip and badge. Both outlive the service worker, but not the browser session.

function showShortcutTitle(): void {
  chrome.commands.getAll((commands) => {
    const cmd = commands.find((c) => c.name === "toggle-sidepanel");
    // Chrome shows the extension's name for an empty title, so the manifest's own has to be set by hand.
    void chrome.action.setTitle({ title: cmd?.shortcut ? `Another Assistant for Gmail (${cmd.shortcut})` : chrome.runtime.getManifest().action!.default_title! });
  });
}

/** Show a failure the user has no other view open for: a "!" on the icon, with the reason in its tooltip. */
export function showIconFailure(reason: string): void {
  void chrome.action.setBadgeText({ text: "!" });
  void chrome.action.setTitle({ title: reason });
}

export function clearIconFailure(): void {
  void chrome.action.setBadgeText({ text: "" });
  showShortcutTitle();
}

/** Put the keyboard shortcut in the tooltip at service worker start, unless a failure from before a restart is still showing. */
export async function initIconTitle(): Promise<void> {
  if ((await chrome.action.getBadgeText({})) === "") showShortcutTitle();
}
