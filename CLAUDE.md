Read `~/.claude/learnings/chrome-extension.md` for domain-specific patterns. When you discover new Chrome extension gotchas, API quirks, or non-obvious behaviors during this project, update that file with the new finding.

## Architecture

Monorepo for a family of Chrome extensions that share a common side panel framework. Each site (Gmail, BGA, etc.) is built as an independent extension with its own manifest, permissions, and Chrome Web Store listing. A future hub extension can coordinate installed site extensions via `chrome.runtime.sendMessage` / `externally_connectable`.

The reference implementation for shared/core functionality is the BGA extension repo ([BGA Assistant](https://github.com/AnotherSava/bga-assistant)). When implementing core features (side panel shell, messaging, settings, icons, toggles, zoom, pin mode, help, CSS), port the logic from the BGA extension rather than rewriting from scratch.

### Why separate extensions, not one super-extension

- Users install only the sites they need — no bloat
- Each extension requests only its own host permissions
- Updates are scoped — a BGA change doesn't push an update to Gmail users
- Chrome Web Store listings are focused and discoverable

### Monorepo Layout

```
packages/
  core/             # shared side panel shell, settings, icons, toggles, messaging, CSS
  site-gmail/       # Gmail extension (standalone)
  site-bga/         # BGA extension (future — migrate from [BGA Assistant](https://github.com/AnotherSava/bga-assistant))
  hub/              # coordinator extension (future — unified icon, discovers installed sites)
docs/               # GitHub Pages documentation site (shared across all extensions)
  index.md
  pages/
    gmail/          # Gmail extension docs
    bga/            # BGA extension docs (future)
```

Each `packages/site-*/` is a buildable extension that bundles `core/` at build time — no runtime dependency between extensions. The hub is optional; site extensions work standalone.

### Site Interface

Each site package imports core and implements a common interface so the shared side panel can drive it without site-specific knowledge. Sites provide: URL pattern, extraction logic, rendering, and optional custom CSS/toggles.

### Future: BGA Migration

The BGA extension ([BGA Assistant](https://github.com/AnotherSava/bga-assistant)) will eventually move into `packages/site-bga/`. Both projects should maintain structural alignment to make the migration mechanical: same build tooling, entry point patterns, messaging protocol, and shared core interface.

## TypeScript Conventions

This is a TypeScript Chrome extension project. Build with Vite, test with vitest.

Use explicit type annotations on function parameters and return values. Use modern union syntax (`string | null`) — not utility types where a union suffices.

Do not break long single-expression lines (template literals, chained calls, etc.) into multiple lines for formatting. Keep them on one line.

Avoid cryptic abbreviations in variable and attribute names. Use descriptive names.

## Workflow

Run `npm run build` after each batch of changes so the extension can be reloaded and tested in the browser.

## Commands

- `npm run build` — build the extension to dist/
- `npm test` — run all tests
- `npm run lint` — TypeScript type checking (`tsc --noEmit`)
- `npm run dev` — watch mode build
- `npm run package` — build and create Chrome Web Store ZIP

## Project Structure

- `vite.config.ts` — root Vite/vitest config (test environment, `@core` alias for tests, coverage settings)
- `vite.config.base.ts` — shared Vite build config (output naming, `@core` alias, icon copy plugin)
- `scripts/package.ts` — Chrome Web Store ZIP packaging script (drops the manifest's "key" and makes the boardgamearena.com permission optional)
- `.claude/commit-checks.sh` — commit gate run by /yolo and /wrap-up before committing: conventions checker, `npm run lint`, `npm test`, `npm run build`
- `packages/core/tests/` — unit tests for core modules (icons, settings)
- `packages/site-gmail/tests/fakes/gmail.ts` — in-memory fake of the Gmail API slice the topic mute, Delete same subject, the BGA turn cleanup and the Summary tab's deletes use (labels.list, messages.get, threads.get answering 404 for a thread it doesn't hold, messages.list with a label, a subject: query with an optional from:, or both, batchModify) behind a fetch stub, plus a groups.io footer fixture with a made-up member id
- `packages/site-gmail/tests/fixtures/gmail-conversation.ts` — a Gmail conversation page cut down from a saved copy (the conversation toolbar as rendered, the subject heading with `data-legacy-thread-id`, a message with a groups.io footer, a Google Calendar notification) for the Mute topic and Delete same subject button tests
- `packages/site-gmail/tests/fixtures/groupsio-pages.ts` — groups.io pages for the confirm tests: the Mute Topic question card from a real logged-in copy (ids replaced), a login page, and the Muted Topics page groups.io redirects to after Yes (from a saved copy, ids replaced)
- `packages/core/src/settings.ts` — shared chrome.storage.local persistence (async loadSettings batch loader, saveSetting, onSettingChanged listener with typed defaults)
- `packages/core/src/icons.ts` — shared SVG icon constants and escapeHtml utility
- `packages/core/src/error-display.ts` — shared error UI helper (ErrorHint type, buildErrorHtml(errorText, hint) for distinct error rendering with optional link, errorText(err) for the message of a caught value)
- `packages/core/src/types.ts` — shared TypeScript types (PinMode, GmailLabel)
- `packages/core/src/sidepanel.css` — shared side panel styles (dark theme, top bar, labels, help, zoom)
- `packages/site-gmail/` — Gmail extension package
- `packages/site-gmail/manifest.json` — Gmail extension manifest (includes top-level "key" pinning the unpacked extension ID to the CWS-published ID; `https://groups.io/*` is an optional host permission, asked for at the first Mute topic click; `https://boardgamearena.com/*` is required here and made optional in the store ZIP; one content script, `dist/gmail-toolbar.js`, on mail.google.com)
- `packages/site-gmail/sidepanel.html` — side panel HTML entry point
- `packages/site-gmail/vite.config.ts` — Gmail-specific Vite config (extends base, sets entry points: background, sidepanel and the gmail-toolbar content script; a classic-script plugin fails the build if the content script's bundle imports or exports anything, since Chrome loads it as a classic script)
- `packages/site-gmail/src/background.ts` — service worker (port-based messaging, orchestrator integration via start()/setFilterConfig(), selectionChanged handler with Gmail navigation + setFilterConfig, result callback relay as filterResults to sidepanel, cacheState push to sidepanel, resetCache handler, return-to-inbox on disconnect, user-navigation detection for auto-tab-switch, chrome.storage.onChanged listener for shared settings, getLabelMessageIds resolves a label NAME (not ID) to its label ID + cached message IDs against the live label list, queuing the request until that label's index is ready (cacheManager.isLabelReady) and flushing on each progress event — so the Summary tab never depends on the label-list push, can't get stuck on "Loading labels…", and won't show a premature empty result during a cold build, openMessage navigation handler, gmailHashChanged broadcast on URL/tab changes for Summary row highlighting, fetchError broadcast to all ports on orchestrator start failure with installType-aware hint generation via buildFetchErrorHint, chrome.runtime.onMessage handed to topic-mute-service.ts and subject-delete-service.ts for the toolbar buttons and to bga-turn-cleanup.ts for the Games in progress page's report, chrome.tabs.onUpdated handed to watchBgaTab in bga-turn-cleanup.ts, which starts the watch on that page, labelIndexChanged broadcast to all ports after Delete same subject, its Undo or the BGA turn cleanup)
- `packages/site-gmail/src/sidepanel.ts` — side panel shell (connection, tab switching, zoom, pin mode, display settings panel with chrome.storage.local persistence, whose BGA turn emails checkbox asks for the boardgamearena.com permission when switched on, cache reset button, help, handleMessage dispatch to search-tab and summary-tab)
- `packages/site-gmail/src/search-tab.ts` — Search tab (label tree building, rendering, filtering, selection, scope, cache progress, co-label counts, sends selectionChanged to service worker, exposes getCachedLabels for summary-tab, sticky lastFetchError/lastFetchHint state rendered via buildErrorHtml in place of "Loading labels..." until labels arrive)
- `packages/site-gmail/src/summary-tab.ts` — Summary tab shell (sub-tab bar with Deals/Reminders, persists active sub-tab in chrome.storage.local, dispatches lifecycle calls and message routing to sub-views, renders per-sub-tab counts in the bar, hosts the Undo button at the right of the bar that pops the shared undo stack and invokes the entry's undo callback; clears the undo stack on sub-tab switch and on Summary tab deactivate)
- `packages/site-gmail/src/summary-deals.ts` — Deals sub-view (intersects `ads/deal` AND `pending` labels, fetches full bodies via Gmail API only for IDs missing from the per-tab cache, runs expiry + max-discount extraction once and persists records in SUMMARY_DEALS_STORE, renders a sender/subject/discount/expiry table sorted by expiry desc with rows lacking an expiry at the bottom; click navigates the Gmail tab to the message and highlights the row until Gmail navigates to a list view; renders fetchError state via buildErrorHtml in place of the loading placeholder, and surfaces a non-fatal "trouble reaching Gmail — retrying" sub-note (from cacheState errorText) under the loading placeholder so a stuck/erroring cache build is visible on the Summary tab too, not only on Search; per-row hover-revealed archive (remove pending) + delete (trash) buttons that optimistically patch local cache, call batchModify, and push undo entries on success; delete and its undo go through trash.ts)
- `packages/site-gmail/src/summary-reminders.ts` — Reminders sub-view (filters by the `remind` label, persists per-message records in SUMMARY_REMINDERS_STORE, strips `Notification:` prefix and date-range tail from subjects at extraction time, groups by cleaned subject with `(+N)` count and latest date; single-message rows open that message, grouped rows open a Gmail search of the group; clicked row stays highlighted — grouped rows by URL match against the search query, single-message rows until Gmail navigates to a list view; renders fetchError state via buildErrorHtml in place of the loading placeholder, and surfaces a non-fatal "trouble reaching Gmail — retrying" sub-note (from cacheState errorText) under the loading placeholder so a stuck/erroring cache build is visible on the Summary tab too, not only on Search; per-row hover-revealed archive (removes `remind`) + delete (trash) buttons act on all messages of a grouped row in a single batchModify call and push undo entries, delete and its undo through trash.ts; reloads the list on labelIndexChanged)
- `packages/site-gmail/src/gmail-toolbar.ts` — content script entry on Gmail, importing the two toolbar button modules; its bundle must share no chunk with another entry point
- `packages/site-gmail/src/gmail-page.ts` — what the toolbar buttons share: installToolbarButton (reads the API thread id from the subject heading's `data-legacy-thread-id`, inspects a conversation the page marks as a candidate, places the button after the Archive/Spam/Delete group of the conversation toolbar (`[gh="mtb"]`) with Gmail's own button classes, re-inserts it when Gmail redraws, blocks clicks while busy, offers Check again when the inspection fails); showToast (shadow DOM, bottom left); send to the service worker; recovery, which offers Reload when an extension reload or update has orphaned the content script (no chrome.runtime.id, or sendMessage throwing); pressGmailButton, which presses one of Gmail's own toolbar buttons (mousedown/mouseup/click) so the open page updates without waiting for Gmail's sync
- `packages/site-gmail/src/gmail-delete-button.ts` — "Delete same subject" button, shown only when the open conversation has a message from calendar-notification@google.com (`.gD[email=…]`); after the delete presses Gmail's own Delete (`[act="10"]`) and shows a toast with Undo that stays until closed or replaced by the next toast
- `packages/site-gmail/src/subject-delete-service.ts` — the service worker's end of that button: inspectSameSubject, trashSameSubject, restoreSameSubject
- `packages/site-gmail/src/subject-delete.ts` — trashes the open conversation plus all mail (archived included) from calendar-notification@google.com whose subject matches exactly up to the last ` @ ` (the event's date follows it); trashes through trash.ts and returns what its restoreTrashed needs to undo it
- `packages/site-gmail/src/gmail-mute-button.ts` — "Mute topic" button, shown only for a groups.io topic; asks the service worker only once a `groups.io/mt/` link is on the page; the click sends the mute request in the same turn so Chrome passes its gesture on; once the archive has gone through, presses Gmail's own Archive (`[act="7"]`); the toast offers Muted topics / Show groups.io tab / Try again
- `packages/site-gmail/src/trash.ts` — shared by every delete (Delete same subject, the BGA turn cleanup, the Summary rows): trashAndUnindex moves messages to Trash, drops them from the cached label indexes and returns what an undo needs; trashListed does so for the BGA turn cleanup and the Summary rows, which know only message ids: it reads the labels first, and a message Gmail no longer has only leaves the cached indexes it was listed from; restoreTrashed undoes it, back into the inbox where the message was in it
- `packages/site-gmail/src/bga-turn-cleanup.ts` — moves mail labelled `notifications/bga/turn` to Trash once boardgamearena.com/gameinprogress shows no table waiting for the user; watchGamesInProgress is injected into that page and must stay self-contained; a page without any table counts as unknown and deletes nothing; a cleanup calls renewTokenSilently first, so it never opens Google's sign-in; the setting `ca_bga_turn_cleanup`, while unset, is on for an unpacked install and off for a store install
- `packages/site-gmail/src/bga-origin.ts` — the boardgamearena.com origin, shared by the setting's permission request and scripts/package.ts, which checks it against the manifest
- `packages/site-gmail/src/action-icon.ts` — the toolbar icon's tooltip (keyboard shortcut, or the manifest's default_title without one) and its "!" failure badge
- `packages/site-gmail/src/topic-mute-service.ts` — the service worker's end of the Mute topic button: `inspectGroupsIoTopic` answers the thread's topic or null, null also for a thread Gmail answers 404 for (another account's Gmail tab, since the token is the Chrome profile's account); `muteGroupsIoTopic` calls chrome.permissions.request for groups.io synchronously in the listener (the forwarded gesture lasts that turn), re-reads the thread, archives the topic, then runs the groups.io confirm; `showGroupsIoTab` brings a tab the mute left open to the front; replies carry errors and the archived count
- `packages/site-gmail/src/groupsio-confirm.ts` — groups.io half of the topic mute: opens the footer's /mt/ link in a background tab, checks it is the Mute Topic question for this topic id and subject, answers Yes (`button[name=doit][value=yes]`), and closes the tab only when Yes leads to the Muted Topics page (`/topics?m=1`) and its table links `/topic/{topic id}`, passing on any #alertdiv notice ("The topic has already been muted." for a topic already muted); a login page, a declined permission or anything unrecognized leaves the tab open behind the Gmail tab, reported as not muted with its tab id; showGroupsIoTab brings such a tab and its window to the front
- `packages/site-gmail/src/topic-mute.ts` — Gmail half of muting a groups.io topic: inspectConversation(threadId) finds the newest thread message carrying a `groups.io/mt/` link and a List-Id; archiveTopic removes INBOX (only) from the conversation and from inbox messages whose List-Id and stripped subject (Re:/Re[2]:/Fwd:/Fw: and the group tag, the first leading [..], removed, the tag again wherever it recurs among the prefixes; any other bracket is the title's own; whitespace and case folded) match, using a subject: search for candidates and the headers to decide, then drops the archived messages from the cached INBOX label index
- `packages/site-gmail/src/undo-stack.ts` — shared LIFO undo stack with depth listener (used by Summary sub-views to push reversible actions, by summary-tab.ts to enable/disable the Undo button and to clear on sub-tab switch / Summary deactivate)
- `packages/site-gmail/src/expiry.ts` — expiry-date extractor (scans text for `expires`/`valid through`/`valid until`, parses date+optional time via `Date.parse`, shifts time-bearing matches by −1ms so `12:00 AM` lands on the previous day, returns the soonest future date across all matches)
- `packages/site-gmail/src/discount.ts` — max-discount extractor (scans text for `max`/`maximum discount` and captures the nearest `$NN[.NN]` or `$N,NNN` amount, returns the largest if multiple)
- `packages/site-gmail/src/gmail-api.ts` — Gmail API client (OAuth2 auth, renewTokenSilently for work the user didn't start, label fetch, per-page fetch variants for orchestrator pagination, scope-based message search with beforeDate support for parallel segments, search query builder, fetchMessagesMetadata/fetchMessagesFull return both `id` and `threadId` for navigation and the message's labels, fetchThreadMetadata returns the same metadata for a whole thread, with DOMParser-based HTML-to-text extraction that prefers text/html over text/plain; write helpers archiveMessages/unarchiveMessages/trashMessages/untrashMessages via users.messages.batchModify; fetchThreadMessages (labels, Subject/List-Id, raw text parts) and fetchMessagesListHeaders for topic-mute; searchLabelMessageIds for topic-mute, subject-delete and bga-turn-cleanup (label null searches all mail but Trash and Spam); nullIfNotInMailbox turns a 404 into null, for another account's thread in both buttons' inspections and for a permanently deleted message in fetchExistingMessagesMetadata, which trash.ts reads listed ids with; batchModify chunked at 1000 ids; a response with an error status throws GmailApiError carrying that status)
- `packages/site-gmail/src/cache-db.ts` — IndexedDB storage layer (meta store for label indexes and fetch state, label coverage tracking, summary-deals and summary-reminders stores for per-tab extracted records; helpers removeFromLabelIndex/addToLabelIndex for patching label indexes after archive/delete actions and deleteSummaryRecords for purging affected entries)
- `packages/site-gmail/src/cache-manager.ts` — cache orchestrator (single-loop architecture with decide()/executeAction() and configurable concurrency, setFilterConfig() for priority control with push-based result callback, all-time per-label fetch with in-memory ID accumulation, co-label counts via label index intersection, incremental refresh, reset support, getCachedLabelIds for Summary tab consumers, isLabelReady(labelId) telling callers whether a label's index is final (build complete or label already processed) so Summary lookups can defer until the answer is real)
- `packages/site-gmail/src/help.ts` — Gmail-specific help page renderer
- `assets/extension/gmail/` — Gmail extension icons

### Path Aliases

`@core` resolves to `packages/core/` and is configured in both `vite.config.base.ts` (for builds) and `vite.config.ts` (for tests). Site packages import shared code via `@core/settings.js`, `@core/icons.js`, etc.
