---
name: project-groupsio-topic-mute
description: groups.io "Mute topic" button in Gmail's conversation toolbar (gmail-mute-button.ts, topic-mute-service.ts, topic-mute.ts, groupsio-confirm.ts); success = groups.io's Muted Topics page lists the topic; the notice after a first mute is unseen
metadata:
  type: project
---

The "Mute topic" button sits in Gmail's own toolbar above an open groups.io conversation, beside Archive/Spam/Delete, and reports in a toast. The user settled that placement: the extension has no side panel bar for it. A click archives the topic's inbox mail by removing INBOX only, never deleting and leaving UNREAD and other labels alone. It then answers groups.io's Mute Topic question in a background tab. Everything runs in the extension; there is no cloud function.

The question page and the page after Yes were read from logged-in copies the user saved on 2026-12-21 and 2026-12-22. After Yes, groups.io redirects to its Muted Topics page (`/topics?m=1`). The extension counts the mute as done when that page lists the topic, so the success check doesn't depend on notice wording. The only notice seen is "The topic has already been muted." The notice after a first mute has never been seen. Archiving through the API leaves Gmail's open page stale until its sync, so the button then presses Gmail's own Archive. On 2026-12-22 the user saw it return Gmail to the inbox after a mute started from the inbox.

**Why:** the extension must never report a mute that the page did not show.

**How to apply:** if a real mute still comes back "not muted", ask the user for a saved copy of the page and fit the code to it. Keep the user's real member id and topic ids out of every file and fixture.
