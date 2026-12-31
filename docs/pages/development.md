---
layout: default
title: Development
nav_order: 99
has_children: true
---

# Development

## Setup

### Prerequisites

- Node.js 24 (pinned in `.nvmrc`; npm refuses other majors through `engine-strict`)
- Chrome 134+

### Install

```
npm install
npm run build
```

### Load from source

1. Open Chrome and navigate to `chrome://extensions`
2. Enable "Developer mode" (toggle in the top-right corner)
3. Click "Load unpacked" and select `packages/site-gmail/`
4. The Another Assistant for Gmail icon appears in the Chrome toolbar

The extension's ID is pinned to the Chrome Web Store-published ID (`hmkfblmfbeakcddfocbnochpmbaiaakl`) via the `"key"` field in `packages/site-gmail/manifest.json`. Every unpacked install on every machine produces this same ID, matching the OAuth client registered in Google Cloud Console — so OAuth works for both unpacked dev builds and CWS-installed end users with no per-machine setup.

## Commands

- `npm run build` — production build for all sites
- `npm run build:gmail` — build the Gmail extension only
- `npm run dev` / `npm run dev:gmail` — watch mode
- `npm run lint` — TypeScript type checking (`tsc --noEmit`)
- `npm run test` — run all unit tests
- `npm run package` — build and create a Chrome Web Store ZIP

## Architecture

Monorepo for a family of Chrome extensions that share a common side panel framework. Each site (Gmail, future extensions) is built as an independent extension with its own manifest, permissions, and Chrome Web Store listing.

**Why separate extensions, not one super-extension:**

- Users install only the sites they need — no bloat
- Each extension requests only its own host permissions
- Updates are scoped — a change to one site doesn't push an update to users of another
- Chrome Web Store listings are focused and discoverable

## Project structure

```
vite.config.ts                    root Vite/vitest config (test env, @core alias, coverage)
vite.config.base.ts               shared build config (output naming, @core alias, icon copy plugin)
scripts/
  package.ts                      CLI: build + create Chrome Web Store ZIP (drops the manifest's "key", makes the boardgamearena.com permission optional)
packages/
  core/
    src/
      settings.ts                 chrome.storage.local persistence (loadSettings / saveSetting / onSettingChanged)
      icons.ts                    shared SVG icon constants, escapeHtml
      error-display.ts            shared error UI helper (buildErrorHtml with optional hint link, errorText for a caught value)
      types.ts                    shared TypeScript types (PinMode, GmailLabel)
      sidepanel.css               shared side panel styles (dark theme, top bar, labels, help, zoom)
    tests/                        unit tests for core modules
  site-gmail/
    manifest.json                 Gmail extension manifest (v3, side panel, OAuth2, "key" for pinned ID, Gmail toolbar content script, optional groups.io host permission, boardgamearena.com host permission)
    sidepanel.html                Side panel HTML entry point
    vite.config.ts                Gmail-specific Vite config (fails the build if the content script's bundle imports or exports anything)
    src/
      background.ts               Service worker: port-based messaging, cache orchestration, Gmail navigation, settings reactivity
      gmail-toolbar.ts            Content script on Gmail: entry point importing the toolbar buttons
      gmail-page.ts               Shared by the toolbar buttons: open conversation, toolbar placement, toast, messaging
      gmail-mute-button.ts        Mute topic button and its outcome toast
      gmail-delete-button.ts      Delete same subject button and its toast with Undo
      subject-delete-service.ts   Service worker's end of the Delete same subject button's messages
      subject-delete.ts           Find a calendar notification's same-subject mail and trash it
      trash.ts                    Move messages to Trash and out of the cached label indexes, and restore them
      bga-turn-cleanup.ts         Trash BGA turn emails once the Games in progress page shows no table waiting
      bga-origin.ts               boardgamearena.com origin, shared by the setting and scripts/package.ts
      action-icon.ts              Toolbar icon's tooltip and "!" failure badge
      topic-mute-service.ts       Service worker's end of the Mute topic button's messages
      topic-mute.ts               Gmail half of a topic mute: find the groups.io topic, archive its inbox mail
      groupsio-confirm.ts         groups.io half of a topic mute: answer the Mute Topic question in a background tab
      sidepanel.ts                Side panel shell: connection, tab switching, zoom, pin mode, display settings, cache reset, help
      search-tab.ts               Search tab: label tree, rendering, filtering, selection, scope, co-label counts
      summary-tab.ts              Summary tab shell: Deals/Reminders sub-tab bar, per-sub-tab counts, Undo button
      summary-deals.ts            Deals sub-view: ads/deal + pending messages with extracted discount and expiry, archive/delete
      summary-reminders.ts        Reminders sub-view: remind-labelled messages grouped by subject, archive/delete
      undo-stack.ts               Shared LIFO undo stack for Summary actions
      expiry.ts                   Expiry-date extractor for deal messages
      discount.ts                 Max-discount extractor for deal messages
      gmail-api.ts                Gmail API client: OAuth2, label fetch, message search, scope-based parallel fetch, thread read and label changes
      cache-db.ts                 IndexedDB storage: label indexes, fetch state, label coverage tracking, Summary records
      cache-manager.ts            Cache orchestrator: single-loop with configurable concurrency, push-based results, all-time per-label fetch, co-label counts via index intersection
      help.ts                     Gmail-specific help page renderer
    tests/                        unit tests for Gmail modules
assets/
  extension/gmail/                Gmail extension icons
```

### Path aliases

`@core` resolves to `packages/core/` and is configured in both `vite.config.base.ts` (for builds) and `vite.config.ts` (for tests). Site packages import shared code via `@core/settings.js`, `@core/icons.js`, etc.

## OAuth setup

The Gmail extension uses `chrome.identity.getAuthToken()` against an OAuth 2.0 Chrome Extension client registered in Google Cloud Console. The client is bound to a single **Item ID**, which must match the extension ID Chrome assigns at runtime.

**For contributors using the committed OAuth client:** No setup required. The `"key"` field pins your unpacked ID to the published CWS ID, which matches the registered Item ID.

**For forks using their own OAuth client:**

1. Remove the `"key"` field from `manifest.json` so your unpacked install gets a unique ID.
2. Read that ID from `chrome://extensions`.
3. In Google Cloud Console, create a Chrome Extension OAuth client with that string as the **Item ID**.
4. Replace `manifest.json`'s `oauth2.client_id` with your new client_id.

**Troubleshooting `bad client id`:** If OAuth fails with `OAuth2 request failed: Service responded with error: 'bad client id: …'`, the extension's runtime ID (`chrome://extensions`) doesn't match the **Item ID** in the OAuth client at <https://console.cloud.google.com/auth/clients>. Update either side to reconcile. After Cloud Console edits, wait 5–60 min for propagation, then from the service worker's devtools console run `chrome.identity.clearAllCachedAuthTokens(() => {})` and fully quit/reopen Chrome.

## Architecture reference

### Gmail

- [Data flow](gmail/data-flow) — message protocols, flows for filter change, display settings change, cache rebuild, user navigation, Mute topic, Delete same subject, BGA turn cleanup
- [Storage layout](gmail/storage-layout) — chrome.storage.local, chrome.storage.session, IndexedDB, service worker in-memory state — where each piece of state lives and who reads/writes it

## Testing

Tests use vitest and run in the Node environment, with `fake-indexeddb` standing in for IndexedDB; the side panel, Summary sub-view, toolbar button, groups.io confirm and BGA turn cleanup tests opt into happy-dom per file.

```
npm test                        # Run all tests
npx vitest run --coverage       # Run with coverage report
```
