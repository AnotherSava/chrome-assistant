---
layout: default
title: Privacy policy
parent: Gmail
nav_order: 1
---

# Privacy Policy

**Another Assistant for Gmail** is a browser extension that provides label-based filtering and navigation for [Gmail](https://mail.google.com). This policy explains how the extension handles your data.

## Data collection

Another Assistant for Gmail does **not** collect any personal data or send it to its developer. There are no analytics, telemetry, or tracking of any kind. The extension's outbound network traffic goes to Google's OAuth and Gmail API endpoints (see [OAuth2 scope](#oauth2-scope) below) and, only when you click **Mute topic**, to groups.io (see [Third-party services](#third-party-services) below). It sends nothing to Board Game Arena.

## Local data storage

To function, the extension stores data locally on your device. This data never leaves your browser — it is not sent to any server, including ours.

- **Message and label index** (IndexedDB): message IDs and the labels attached to each message, fetched from the Gmail API. Used to compute co-label counts and answer queries instantly without re-fetching. Scoped per Gmail account.
- **Summary records** (IndexedDB): for messages shown on the Summary tab, the message and thread IDs, subject and date; for a Deals message also the sender name and the expiry date and maximum discount extracted from its body. The body itself is read only to extract those two values and is not stored.
- **Preferences and selection** (`chrome.storage.local`): column count, scope selection, include-children toggle, show-counts toggle, show Starred / Important toggles, return-to-inbox toggle, parallel fetch count, zoom level, pin mode, active Summary sub-tab, the BGA turn emails toggle, and the label selected on the Search tab (its Gmail label ID and name), so the selection is restored when the side panel reopens.

Clicking the refresh (↻) button in the side panel toolbar clears the message and label index and the Summary records, and keeps your preferences and selection, the BGA turn emails toggle included. Removing the extension from Chrome clears everything.

## How the extension works

- The Search tab uses the Gmail API to fetch your label list and the message IDs in each label for building the local cache. It reads no message content.
- The Summary tab reads more of the messages carrying the labels it summarizes: the Subject and From headers and the date of Reminders messages, and the full content of Deals messages, whose body text is scanned for an expiry date and a maximum discount.
- The Summary tab's archive and delete buttons change labels on the messages you act on: archive removes the `pending` (Deals) or `remind` (Reminders) label, and delete reads the message's labels and moves it to Gmail's Trash, from which Gmail recovers it for 30 days. Undo reverses either change. The extension never deletes a message permanently.
- The **Mute topic** button appears in Gmail's toolbar above an open conversation whose messages carry a groups.io "Mute This Topic" link. A content script on mail.google.com looks for that link and the conversation's thread ID on the Gmail page. Only when the link is there does the extension read that conversation in full through the Gmail API, to find the link and the messages' Subject and List-Id headers.
- Clicking **Mute topic** reads the Subject and List-Id headers of inbox messages whose subject matches the topic's, then archives the conversation and every inbox message from the same groups.io list with the same subject, by removing the Inbox label. It leaves every other label alone, unread state included, and deletes nothing. It then presses Gmail's own Archive button so the open page shows the change, and mutes the topic on groups.io (see [Third-party services](#third-party-services)).
- The **Delete same subject** button appears above an open conversation that has a message from Google Calendar's notification address. The content script looks for that sender on the Gmail page, and only then does the extension read the conversation's Subject and From headers and labels through the Gmail API.
- Clicking **Delete same subject** searches all your mail for that sender's messages with the same subject, reads the Subject and From headers and labels of the results, and moves the conversation and every message whose subject matches apart from the event's date to Gmail's Trash. It then presses Gmail's own Delete button so the open page shows the change. Undo takes the messages back out of Trash.
- With **Delete BGA turn emails when no game is waiting** switched on, the extension checks Board Game Arena's Games in progress page every second, for as long as you have it open, for a table waiting for you. Each time the page comes to show none, when you open it or after you have played a turn, the extension lists the messages labelled `notifications/bga/turn`, reads their Subject and From headers and labels, and moves them to Gmail's Trash. It stores nothing from the Board Game Arena page.
- All processing happens locally in your browser — label indexes, co-label counts and extracted Summary values are computed on your device and never sent anywhere.

## Permissions

| Permission | Purpose |
|---|---|
| `activeTab` | Detect the current Gmail tab to synchronize side panel navigation |
| `alarms` | Schedule periodic cache refresh and keep the service worker alive during background fetching |
| `identity` | Obtain an OAuth2 token for Gmail API access |
| `scripting` | Click Gmail's own Refresh button after an archive or delete, so the Gmail tab shows the change without a full page reload; on groups.io, read the Mute Topic question, answer Yes, and read the Muted Topics page that follows; on Board Game Arena's Games in progress page, check whether a table is waiting for you |
| `sidePanel` | Display the label browser in a Chrome side panel |
| `storage` | Persist extension state across service worker restarts |
| `tabs` | Detect navigation between Gmail tabs and update side panel content; open, check and close the groups.io tab a mute uses; notice when a tab opens Board Game Arena's Games in progress page |
| `host_permissions` (mail.google.com) | Navigate the Gmail tab to filtered views when a label is selected |
| Content script (mail.google.com) | Add the **Mute topic** and **Delete same subject** buttons to Gmail's conversation toolbar and show what a click did |
| `optional_host_permissions` (groups.io) | Asked for at the first **Mute topic** click; lets the extension answer groups.io's Mute Topic question in its tab. If you decline, the question stays open in a groups.io tab for you to answer |
| `optional_host_permissions` (boardgamearena.com) | Asked for when you switch on **Delete BGA turn emails when no game is waiting**; lets the extension read the Games in progress page. A build loaded unpacked holds this access from the start |

## OAuth2 scope

The extension requests `gmail.modify`, which grants reading messages and changing their labels. The archive and delete actions on the Summary tab, the toolbar buttons and the BGA turn email cleanup need it: a read-only scope cannot change labels or move a message to Trash. The scope does not allow permanent deletion.

In practice, the extension calls these Gmail API endpoints: `labels.list` for the label list, `messages.list` for message IDs (including inbox messages matching a topic's subject for **Mute topic**, calendar notifications matching a subject for **Delete same subject**, and the messages labelled `notifications/bga/turn` for the BGA turn email cleanup), `messages.get` for the Summary tab's headers and Deals bodies, for the labels of a message you delete there, and for the Subject and List-Id headers **Mute topic** compares and the Subject and From headers **Delete same subject** compares and the BGA turn email cleanup fetches with the labels it needs, `threads.get` for the conversation **Mute topic** reads in full and **Delete same subject** reads the headers of, and `messages.batchModify` for archive, delete and their undo, and for the BGA turn email cleanup. The scope would also permit composing and sending mail; the extension makes no such call, and it never reads attachments.

## Third-party services

The extension talks to one third-party service, [groups.io](https://groups.io), and only when you click **Mute topic**. It opens the topic's "Mute This Topic" link from the message footer in a background tab, which is the page that link opens when you click it yourself. It answers Yes to groups.io's question there, then reads groups.io's Muted Topics page that follows to check that the topic is listed, and closes the tab. Any other page, a login page included, stays open in its tab for you. These are ordinary page loads in your browser under your own groups.io login, and the extension sends groups.io nothing beyond what the link and its Yes button send.

All fonts and assets are bundled with the extension.

## Changes

If this policy changes, the updated version will be posted at this URL.

## Contact

For questions or concerns, please open an issue on the [GitHub repository](https://github.com/AnotherSava/chrome-assistant).
