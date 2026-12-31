# Chrome Assistant

A family of Chrome extensions sharing a common side panel framework. Each site is built as an independent extension. <br>Currently supports Gmail. [BGA Assistant](https://anothersava.github.io/bga-assistant/) (for [Board Game Arena](https://boardgamearena.com)) is a separate project for now, pending integration into this monorepo.

## [Gmail](https://anothersava.github.io/chrome-assistant/pages/gmail)
A side panel extension for Gmail that provides quick label-based filtering and navigation. Browse your labels in a multi-column layout, narrow by time scope, and jump to filtered views with one click. Dynamic label filtering (only shows labels that appear on matching messages) is powered by a progressive background cache. A Summary tab collects deals and reminders from your labels. Two buttons in Gmail's toolbar act on the open conversation: Mute topic archives a groups.io topic's mail and mutes the topic on groups.io, and Delete same subject moves a Google Calendar notification, and every other one with the same subject apart from the event's date, to Trash. An optional setting moves Board Game Arena turn emails, which you label with a Gmail filter, to Trash once no game is waiting for you.

![Another Assistant for Gmail](docs/screenshots/main.png)

Install from [Chrome Web Store](https://chromewebstore.google.com/detail/another-assistant-for-gma/hmkfblmfbeakcddfocbnochpmbaiaakl) (unlisted).

> **Private beta.** Installing the extension is open to anyone with the link above, but Gmail sign-in is gated to allowlisted test users while the app is unverified by Google. Email `oleg.savelev@gmail.com` or open a [GitHub issue](https://github.com/AnotherSava/chrome-assistant/issues) to be added (up to 100 users total).

See full project documentation at **[anothersava.github.io/chrome-assistant](https://anothersava.github.io/chrome-assistant/)**:

- [Gmail](https://anothersava.github.io/chrome-assistant/pages/gmail)
  - [Privacy policy](https://anothersava.github.io/chrome-assistant/pages/gmail/privacy)
- [Developer guide](https://anothersava.github.io/chrome-assistant/pages/development)
  - [Gmail data flow](https://anothersava.github.io/chrome-assistant/pages/gmail/data-flow)
  - [Gmail storage layout](https://anothersava.github.io/chrome-assistant/pages/gmail/storage-layout)
