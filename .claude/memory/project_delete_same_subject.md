---
name: project-delete-same-subject
description: Gmail toolbar button "Delete same subject" - the user's choices on scope (all mail), match rule (event title without the date) and sender (Google Calendar only, as a first test)
metadata:
  type: project
---

The "Delete same subject" button moves the open conversation and its same-subject mail to Trash, with Undo in the toast. The user settled its scope on 2026-12-29:

- It searches all mail, archived included, not only the inbox.
- It works only for Google Calendar's notification address (`SENDER` in `subject-delete.ts`), and shows only on that sender's mail. The user set this limit "for now", to test on their periodic calendar notifications first.
- It compares the subject up to the ` @ date` part. The user first asked for an exact subject match and chose the event title once shown that every occurrence of a periodic event has its own date in the subject.

The user ran it in real Gmail on 2026-12-29 and said it works. That was the build before the review's fixes of the same day, which added the refresh of an open Reminders list.

**Why:** the date trimming fits Google Calendar's subjects only, so it is no general rule for "same subject".

**How to apply:** keep the sender limit until the user asks to widen it. For another sender, compare the whole subject, as the user first described. The other toolbar button is [[project-groupsio-topic-mute]].
