---
layout: default
title: Gmail
nav_order: 2
has_children: true
---

# Another Assistant for Gmail

A side panel extension for [Gmail](https://mail.google.com) that provides quick label-based filtering and navigation. Browse your labels in a multi-column layout, narrow by time scope, and jump to filtered views with one click.

### Label browser

All your Gmail labels laid out in a multi-column grid. User labels appear alongside system labels (Inbox, Sent, Starred, Important), grouped by parent. Click a label to navigate the Gmail tab to that label's view; click again to deselect.

![Label browser](../../screenshots/filter.png)

### Dynamic filtering

A background cache builds progressively on first use, indexing the labels that appear on each message. Once the cache is warm, selecting a label instantly narrows the label grid to only those that appear together with it — the co-label counts update live so you can see which labels overlap. Subsequent selections are instant.

![Co-labels](../../screenshots/co-labels.png)

### Time scope

Narrow results to messages received within a time range (1 week to 5 years, or any time). Scope combines with label selection — pick a label and a time range to jump straight to the filtered Gmail view.

![Time scope](../../screenshots/2wk.png)

### Include sub-labels

When you select a parent label, its children are included by default — so selecting `Work` shows messages from `Work/Team`, `Work/Clients`, etc. Toggle this off in display settings to match only the selected label.

![Sub-label filter](../../screenshots/main.png)

### Features

- **Label grid**: user labels and system labels in a configurable multi-column layout
- **Click-to-filter**: one click navigates the Gmail tab to the label view
- **Time scope**: any / 1w / 2w / 1mo / 2mo / 6mo / 1y / 3y / 5y
- **Include sub-labels**: parent-label selection includes descendants (configurable)
- **System labels**: Inbox, Sent, Starred, Important shown alongside user labels (Starred/Important hidden by default, toggle in settings)
- **Live counts**: message counts next to each label, updated as the cache builds (can be hidden)
- **Co-label intersections**: when a label is selected, counts show how many of its messages also carry each other label
- **Background cache**: progressive build on first use, incremental refresh afterwards; cached in IndexedDB
- **Cache reset**: one-click refresh button rebuilds the cache from scratch
- **Multi-account**: detects Gmail account path (`/mail/u/0/`, `/mail/u/1/`, …) and maintains a separate cache per account
- **Return to inbox**: optionally navigates Gmail back to Inbox when the side panel closes
- **Summary tab**: curated views of labelled messages — **Deals** (messages with both `ads/deal` and `pending`, with auto-extracted max discount and expiry date columns, sorted by expiry) and **Reminders** (messages with the `remind` label, grouped by subject; single-message rows open that message, grouped rows open a Gmail search of the group)
- **Mute topic**: a button in Gmail's toolbar above a groups.io conversation archives the topic's mail in the inbox and mutes the topic on groups.io, answering groups.io's question in a background tab; groups.io access is asked for at the first click. It works only in the Gmail account the extension signed in with; a tab of another account shows no button
- **Delete same subject**: a button in Gmail's toolbar above a Google Calendar notification moves the conversation, and every other notification with the same subject apart from the event's date, to Trash, archived ones included; Undo puts them back. The Undo is lost once another message from either toolbar button replaces it, such as when you delete a second event, and the mail then has to be restored from Trash by hand. The button has the same one-account limit as Mute topic
- **BGA turn emails**: when Board Game Arena's [Games in progress](https://boardgamearena.com/gameinprogress) page shows no table waiting for you, all mail labelled `notifications/bga/turn` moves to Trash. The label is one you create and fill with a Gmail filter. The setting is off in the Chrome Web Store version, and turning it on in display settings asks for access to boardgamearena.com; an unpacked build has it on. Nothing is deleted while the page lists no tables at all, since that looks the same as a page that failed to load them. A "!" on the extension's icon means a cleanup failed, with the reason in its tooltip. A cleanup never opens Google's sign-in; when yours has lapsed it fails, and opening the side panel on Gmail asks you to sign in again

### Standard features

- **Auto-hide**: never / when leaving Gmail
- **Per-context zoom**: zoom level saved independently per context
- **Keyboard shortcut**: configurable via `chrome://extensions/shortcuts`
- **Multi-window**: independent state per Chrome window (each side panel tracks its own selection)
- **Built-in help page**: click **?** for a detailed guide
