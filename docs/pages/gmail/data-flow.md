---
layout: default
title: Gmail data flow
parent: Development
nav_order: 1
---

# Gmail Extension Data Flow

## Components

- **Sidepanel** (`sidepanel.ts`) — UI layer. Expresses user intent via messages. Does not resolve descendants, build URLs, or query the cache directly.
- **Service Worker** (`background.ts`) — Coordinator. Handles Gmail navigation and relays pushed results to the sidepanel.
- **Cache Manager** (`cache-manager.ts`) — Data layer. Fetches and indexes Gmail messages, resolves label descendants, pushes results via callback when data is available.
- **Gmail API** (`gmail-api.ts`) — Network layer. OAuth2 auth, label fetch, per-page message ID fetch with configurable concurrency, scope-based message search with parallel segments, search query building.
- **Cache DB** (`cache-db.ts`) — IndexedDB persistence. Meta store for label indexes (`labelIdx:*`) and fetch state, plus the `summary-deals` and `summary-reminders` stores holding the Summary tab's extracted per-message records. No per-message label data — co-labels computed via index intersection.
- **Gmail toolbar** (`gmail-toolbar.ts`) — Content script on Gmail, made of the two buttons below and `gmail-page.ts`, which finds the open conversation, keeps a button on its toolbar and shows the toast. Chrome loads it as a classic script, so its bundle must import nothing; `vite.config.ts` fails the build otherwise.
- **Mute topic button** (`gmail-mute-button.ts`) — Shown when the open conversation carries a groups.io mute link.
- **Delete same subject button** (`gmail-delete-button.ts`) — Shown when the open conversation has a message from `calendar-notification@google.com`.
- **Subject delete** (`subject-delete-service.ts`, `subject-delete.ts`) — The service worker's end of Delete same subject. Finds the sender's messages whose subject matches up to the last ` @ `, where the event's date starts, moves them to Trash, and restores them.
- **Trash** (`trash.ts`) — Shared by Delete same subject, the BGA turn cleanup and the Summary rows' delete. Moves messages to Trash and out of the cached label indexes, and restores them.
- **BGA turn cleanup** (`bga-turn-cleanup.ts`) — Watches Board Game Arena's Games in progress page and moves the mail labelled `notifications/bga/turn` to Trash once no table is waiting for the user.
- **Topic mute service** (`topic-mute-service.ts`) — The service worker's end of the Mute topic button's requests, which the content script cannot serve itself: it has no Gmail API token and no `chrome.permissions`.
- **Topic mute** (`topic-mute.ts`) — Gmail half of a mute. Finds the conversation's groups.io topic and archives the topic's inbox mail by removing INBOX only.
- **groups.io confirm** (`groupsio-confirm.ts`) — groups.io half of a mute. Answers the topic's Mute Topic question in a background tab and counts the mute as done only when groups.io's Muted Topics page then lists the topic.

## Message Types (sidepanel → service worker)

| Message | Purpose |
|---------|---------|
| `initWindow` | Sidepanel opened — sends windowId so service worker can track which Gmail tab belongs to which panel. Always followed immediately by `selectionChanged`. |
| `selectionChanged` | User selected/deselected a label or changed scope. Carries `{ labelId, scopeTimestamp }`. Service worker converts timestamp to date string for Gmail URLs, navigates Gmail, and calls `cacheManager.setFilterConfig()`. Also signals the search tab is active. `includeChildren` is read from `chrome.storage.local` by the SW. |
| `filtersOff` | Navigate Gmail to inbox without changing label selection (used when switching away from Search tab with return-to-inbox enabled). Also signals the search tab is inactive. |
| `summaryFilter` | A Summary sub-view is shown — navigates Gmail to a search for that sub-view's labels. Carries `{ query }`; a null query navigates to inbox. Also signals the search tab is inactive. |
| `refreshGmailView` | After a Summary archive, delete or undo — the service worker clicks Gmail's own Refresh button through `chrome.scripting` so the list shows the change, reloading the tab if the button is not found. |
| `resetCache` | Clear IndexedDB cache and restart the orchestrator from scratch |
| `getLabelMessageIds` | Summary tab asks for a label's cached message IDs **by name**. Carries `{ labelName, requestId }`; the service worker resolves the name to an ID against the live label list and replies with `labelMessageIds`, queuing the request until that label's index is built (so Summary never depends on the label-list push). |
| `openMessage` | Navigate the Gmail tab to a URL (single message or search). Carries `{ url }`. |

## Message Types (service worker → sidepanel)

| Message | Purpose |
|---------|---------|
| `resultsReady` | Gmail tab detected — carries `accountPath` so sidepanel can initialize |
| `notOnGmail` | Active tab is not Gmail |
| `fetchError` | The cache orchestrator failed to start (sign-in or Gmail API error). Carries `{ errorText, hint }`, broadcast to every connected sidepanel; Search and Summary render it in place of their loading placeholder. |
| `labelsReady` | Label list pushed proactively — carries `labels` array (includes synthetic NONE label). Sent on warm reconnect (from cache manager's in-memory list) and on cold start (when initial build begins). |
| `filterResults` | Pushed results from cache manager — carries `labelId`, `count`, `coLabelCounts`, `counts`, `filterConfig`, `partial` |
| `cacheState` | Cache build progress — carries `phase`, `labelsTotal`, `labelsDone`, optional `currentLabel`, and optional `errorText` when the current fetch is failing/backing off. Phases: `labels` (initial build — fetching all-time message IDs per label), `scope` (fetching scoped message ID set via paginated search), `complete` (all work done, cache idle). Consumed by Search (progress bar + ⚠) and Summary (a "retrying" note while a lookup waits on a stuck build). |
| `userNavigated` | User navigated Gmail to a different list view (not caused by the extension) |
| `labelMessageIds` | Reply to `getLabelMessageIds`. Carries `{ requestId, labelId, ids }` where `labelId` is the resolved label ID (`null` if the name matches no label) and `ids` are its cached message IDs. |
| `gmailHashChanged` | Gmail tab URL changed (or sidepanel just connected). Carries `{ hash, isListView }` — the decoded hash and whether it is a list view. Summary tab uses this to keep the clicked row highlighted until Gmail navigates away to a list view. |
| `labelIndexChanged` | Delete same subject, its Undo or the BGA turn cleanup changed the cached label indexes. Broadcast to every connected sidepanel; the Reminders list reloads from its index. |

## Message Types (Gmail content script → service worker)

The toolbar buttons send one-off messages with `chrome.runtime.sendMessage`, outside the sidepanel port; the service worker answers each through `sendResponse`.

| Message | Purpose |
|---------|---------|
| `inspectGroupsIoTopic` | Carries `{ threadId }`. Sent once the open conversation shows a groups.io mute link. The service worker reads the thread and answers `{ ok: true, topic }`, where `topic` is null when no message carries both a mute link and a List-Id or when Gmail answers 404 for the thread (a conversation in a tab of another account than the token's), or `{ ok: false, error }` on any other failure. |
| `muteGroupsIoTopic` | Carries `{ threadId }`, sent in the button's click handler. The service worker starts `chrome.permissions.request` for groups.io in the listener's synchronous turn, since Chrome hands the click's user gesture to that turn only. It then re-reads the thread, archives the topic and mutes it on groups.io, answering `{ ok: true, subject, archived, outcome }` or `{ ok: false, error, archived }`. |
| `showGroupsIoTab` | Carries `{ tabId }`, from the toast's "Show groups.io tab" action. Brings the groups.io tab a mute left open, and its window, to the front. |
| `inspectSameSubject` | Carries `{ threadId }`. Sent once the open conversation shows a message from the calendar notification sender. Answers `{ ok: true, found }`, where `found` is `{ subject }` or null (no such message outside Trash and Spam, or a 404 for another account's thread), or `{ ok: false, error }`. |
| `trashSameSubject` | Carries `{ threadId }`, from the button's click. Moves the conversation and the matching messages to Trash and answers `{ ok: true, trashed }`, which holds what a restore needs, or `{ ok: false, error }`. |
| `restoreSameSubject` | Carries `{ trashed }`, from the toast's Undo. Answers `{ ok: true }` or `{ ok: false, error }`. |

## Message Types (Board Game Arena page → service worker)

The function the service worker injects into the Games in progress page sends this with `chrome.runtime.sendMessage`. The service worker never replies.

| Message | Purpose |
|---------|---------|
| `bgaNothingWaiting` | The page has come to show no table waiting for the user. Carries nothing. The service worker acts on it only when it comes from the Games in progress page and the setting is on. See [BGA Turn Cleanup](#bga-turn-cleanup). |

## Key Flows

### Filter Change

When the user changes filter criteria (clicks a label, deselects one, or changes scope), the sidepanel expresses the new state via `selectionChanged` and the service worker + cache manager handle the rest. Display settings (include-children, show starred, etc.) follow a separate flow via `chrome.storage.local` — see [Display Settings Change](#display-settings-change).

1. User changes filter criteria in the sidepanel (clicks label or changes scope)
2. Sidepanel sends `selectionChanged { labelId, scopeTimestamp }` to service worker
3. Service worker navigates Gmail immediately (resolves label names, builds URL, updates tab)
4. Service worker calls `cacheManager.setFilterConfig({ labelId, includeChildren, scopeTimestamp })` (includeChildren from shared settings)
5. Cache manager pushes results to service worker via registered callback whenever data is available:
   - Immediately if data is cached and initial build is complete
   - After orchestrator fetches missing label/scope data
   - Progressively during initial build (after each label is indexed)
   - Suppressed during cache reset (old view stays frozen until rebuild completes)
   - When cache refresh finishes
6. Service worker relays each push as `filterResults` to sidepanel
7. Sidepanel renders whatever arrives — progressively accurate counts

No request/response. No seq correlation. Staleness handled by filter config comparison in push callback.

### Cache Orchestrator

The cache manager uses a single orchestrator loop with configurable concurrency (default 10). Multiple labels are fetched in parallel via `Promise.all`. The loop calls `decide()` to determine up to N non-conflicting actions, executes them concurrently, then loops back.

The orchestrator is driven by `cacheManager.setFilterConfig()` signals from the service worker. When the user changes label selection or scope (via `selectionChanged`) or toggles include-children (via `chrome.storage.onChanged`), the service worker calls `cacheManager.setFilterConfig()` which wakes the orchestrator loop. The `decide()` function examines the filter config and cache state to determine the next actions.

#### Priority Order (decide)

1. `fetch-scope` — user has a scope but scoped ID set not yet fetched. Large scope date ranges are split into parallel segments for faster completion.
2. `fetch-label` — user selected a label not yet in cache
3. `fetch-label` (initial build) — labels not yet fully indexed. Always fetches all time (no date restriction). Message IDs accumulated in memory per label, written to IndexedDB once on completion. Includes the synthetic NONE label (`has:nouserlabels`). Results pushed progressively (suppressed during reset).
4. `refresh-label` — cache stale (>10 min), fetch new messages per-label since lastFetchTimestamp. Updates cached scoped ID sets with new message IDs instead of clearing them.
5. Idle — everything cached and fresh, sleep until signaled

Each iteration: `decide()` → execute actions (up to concurrency limit) → loop back. Priority changes take effect on the next iteration.

#### Co-Label Computation

Co-labels are computed by intersecting label indexes rather than reading individual messages. For a selected label, `queryLabel` builds the set of matching message IDs, then for each other label counts `|selectedIdx ∩ otherIdx|`. No per-message IndexedDB store is needed.

### Panel Open / Reconnect

When the side panel opens (or reconnects after a service worker restart), the sidepanel establishes a port connection and the service worker initializes the cache orchestrator.

1. Sidepanel connects to the service worker, sends `initWindow { windowId }` and `selectionChanged { labelId, scopeTimestamp }` with saved values from settings
2. Service worker finds the active Gmail tab, navigates Gmail, calls `cacheManager.setFilterConfig()`, sends `resultsReady { accountPath }` to sidepanel
3. Service worker calls `cacheManager.start(accountPath)` (idempotent — no-op if already running for same account)
4. Cache manager fetches labels from Gmail API and emits a progress callback (on warm reconnect, labels are already in memory)
5. Service worker reads `cacheManager.getLabels()` and sends `labelsReady` to sidepanel
6. Sidepanel stores labels but skips rendering if a label is selected (avoids flash of all labels before co-label filtering)
7. Cache manager pushes `filterResults` to service worker via callback → service worker relays to sidepanel → sidepanel renders the filtered view

**Warm reconnect** (orchestrator already running for this account): the service worker sends both `labelsReady` and `filterResults` to the sidepanel immediately from cached data — no API calls or build needed.

Labels are never requested by the sidepanel — the service worker pushes them proactively. No `fetchLabels` request/response.

See [startup-reconnect.mmd](startup-reconnect.mmd) for the full sequence diagram. See [storage-layout](storage-layout) for the complete list of storage keys and in-memory state.

### Display Settings Change

Shared display settings are stored in `chrome.storage.local` — no port messages needed. The service worker loads them on startup and reacts to changes via `chrome.storage.onChanged`.

1. User toggles a setting in the sidepanel display menu
2. Sidepanel writes to `chrome.storage.local`
3. Service worker's `onSettingChanged` listener fires and applies the change:
   - **showStarred / showImportant** — updates cache manager system label settings, wakes orchestrator to fetch newly enabled labels
   - **includeChildren** — updates `cacheManager.setFilterConfig()` with the new value, re-navigates all Gmail tabs with active labels
   - **concurrency** — updates cache manager parallel fetch limit
   - **pinMode** — updates auto-hide behavior
   - **returnToInbox** — updates disconnect behavior

The BGA turn emails setting has no `onSettingChanged` handler. Switching it on asks for the boardgamearena.com permission before the sidepanel writes it, and the service worker reads it each time it needs it — see [BGA Turn Cleanup](#bga-turn-cleanup).

The service worker infers per-window tab state from `selectionChanged` (search tab active) and `filtersOff` (left search tab).

### Zero-Count Label Hiding

1. `getLabelCounts` omits labels where both own and inclusive counts are zero when scope is active
2. Sidepanel receives `filterResults` with `counts` map and `partial` flag
3. In `renderFilteredLabels`, when no label is selected, scope is not "any", and `partial` is false: hides labels absent from `counts` (zero-count, omitted by cache manager)
4. `addParentChain` preserves tree structure — a parent with own=0 stays visible if a child has count>0
5. When scope is "any", no filtering — all labels shown regardless of count
6. When `partial` is true, no filtering — all labels shown (data is incomplete)

### Synthetic NONE Label

The cache manager includes a synthetic label with ID `NONE` that represents messages with no user-created labels. It is fetched using the Gmail search query `has:nouserlabels` and indexed like any other label. It appears in the sidepanel as "No user labels" among the system labels.

### Search Tab Close (Return to Inbox)

1. User switches to Summary tab with return-to-inbox enabled
2. Sidepanel sends `filtersOff` to service worker
3. Service worker navigates Gmail to `#inbox`
4. No cache query or response — label selection state is preserved

### User Navigation Detection

1. Gmail tab URL changes (hash change)
2. Service worker compares new hash against `lastExtensionNavHash`
3. If hash does NOT match the extension's last navigation and is a list view, service worker sends `userNavigated` to sidepanel
4. Sidepanel clears active label selection

### Mute Topic

The side panel takes no part in this flow: the content script on the Gmail page talks to the service worker directly.

1. The content script watches the Gmail page and, once an open conversation shows a `groups.io/mt/` link, sends `inspectGroupsIoTopic` with the thread ID from the subject heading
2. The service worker reads the thread through the Gmail API; when it answers with a topic, the content script puts the Mute topic button beside Gmail's Archive/Spam/Delete group
3. On a click, the content script sends `muteGroupsIoTopic`; the service worker starts the groups.io permission request before anything else, then re-reads the thread
4. `topic-mute.ts` removes INBOX from the conversation and from inbox messages with the topic's List-Id and stripped subject, and drops them from `labelIdx:INBOX`
5. `groupsio-confirm.ts` opens the mute link in a background tab. With the permission granted it answers Yes, and closes the tab only when the Muted Topics page that follows lists the topic. Without the permission, or on any page it does not recognize, the tab stays open and its ID comes back in the outcome
6. Once the archive has gone through, the content script presses Gmail's own Archive so the open page shows the change, and reports the outcome in a toast

### Delete Same Subject

1. Once an open conversation shows a message from `calendar-notification@google.com`, the content script sends `inspectSameSubject`, and puts the button on the toolbar when the answer holds a subject
2. On a click it sends `trashSameSubject`; `subject-delete.ts` re-reads the thread, searches all mail for the sender and subject, and compares the headers of the results, since the search also finds longer subjects
3. The conversation and the matches get the TRASH label and leave every `labelIdx:*` that held them, and the service worker sends `labelIndexChanged` to open side panels
4. The content script presses Gmail's own Delete so the open page shows the change, and shows a toast with Undo
5. Undo sends `restoreSameSubject` with the message IDs, the ones that were in the inbox, and the index entries that were dropped; once they are back, the service worker sends `labelIndexChanged` again

### BGA Turn Cleanup

1. When a tab reaches `boardgamearena.com/gameinprogress`, by a page load or by the site's in-page navigation, and the setting is on, the service worker injects `watchGamesInProgress` into it
2. The injected function reads the page every second. A table in `#section-waiting`, or one with the "your turn" arrow, means waiting; at least one table and none of those means clear; anything else is unknown
3. After three clear readings in a row it sends `bgaNothingWaiting`, and sends it again only after the page has shown something else in between, so a turn played while the page stays open counts
4. The service worker gets a new token without opening Google's sign-in, finds the label by name, moves its messages to Trash, drops them from every `labelIdx:*` that held them, and sends `labelIndexChanged`
5. A failure, a lapsed sign-in included, puts "!" on the extension's icon with the reason in its tooltip, until a later cleanup succeeds or the setting is switched off

`scripts/package.ts` moves the boardgamearena.com origin from `host_permissions` to `optional_host_permissions` in the store ZIP.
