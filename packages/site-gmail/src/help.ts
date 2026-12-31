import { ICON_ZOOM_OUT, ICON_ZOOM_IN, ICON_EYE, ICON_PANEL, ICON_PANEL_1 } from "@core/icons.js";

export function renderHelp(): string {
  return `
<div class="help">
  <div class="help-hero">
    <div class="help-hero-title">Another Assistant for Gmail</div>
    <div class="help-hero-sub">A Chrome extension for <a href="https://mail.google.com" target="_blank">Gmail</a>, part of <a href="https://anothersava.github.io/chrome-assistant/" target="_blank">Another Chrome Assistant</a> project</div>
  </div>

  <p>A side panel assistant for Gmail that provides quick label-based filtering and navigation. Browse your labels, narrow by time scope, and jump to filtered views with one click.</p>

  <div class="help-section" style="background:#2a2418;border:1px solid #5a4a1f;border-radius:4px;padding:10px">
    <div style="color:#ffd27a"><b>Private beta.</b> Gmail sign-in is gated to allowlisted test users while the app is unverified by Google. If sign-in fails with an "access blocked" error, email <a href="mailto:oleg.savelev@gmail.com" style="color:#ffd27a">oleg.savelev@gmail.com</a> or open a <a href="https://github.com/AnotherSava/chrome-assistant/issues" target="_blank" style="color:#ffd27a">GitHub issue</a> to be added.</div>
  </div>

  <div class="help-section">
    <div class="help-section-title">How to use</div>
    <ol class="help-steps">
      <li>Open <a href="https://mail.google.com" target="_blank">Gmail</a> in a tab.</li>
      <li>Click the extension icon to open the side panel.</li>
      <li>Filter your Gmail view:
        <ul class="help-sublist">
          <li><b>Labels</b> \u2014 click to filter, click again to deselect</li>
          <li><b>Scope from</b> \u2014 limit results to a time range</li>
        </ul>
      </li>
    </ol>
  </div>

  <div class="help-section">
    <div class="help-section-title">Tabs</div>
    <div class="help-sections-grid">
      <div class="help-grid-item"><span class="help-grid-label">Search</span><span> Browse Gmail labels in a multi-column layout. Click a label to search the Gmail page. Combine with the Scope dropdown for precise searching. Labels are dynamically filtered to show only those that appear on matching messages — a background cache builds progressively so subsequent searching is instant.</span></div>
      <div class="help-grid-item"><span class="help-grid-label">Summary</span><span> Curated views of labelled messages, organised into sub-tabs: <b>Deals</b> (messages with both <code>ads/deal</code> and <code>pending</code>) and <b>Reminders</b> (messages with the <code>remind</code> label, grouped by subject — click a row to open all matching messages in Gmail).</span></div>
    </div>
  </div>

  <div class="help-section">
    <div class="help-section-title">On the Gmail page</div>
    <div class="help-sections-grid">
      <div class="help-grid-item"><span class="help-grid-label">Mute topic</span><span> A button in Gmail's toolbar above a groups.io conversation. It archives the topic's mail in your inbox and mutes the topic on groups.io, answering groups.io's question in a background tab. groups.io access is asked for at the first click. It works only in the Gmail account the extension signed in with; a tab of another account shows no button.</span></div>
      <div class="help-grid-item"><span class="help-grid-label">Delete same subject</span><span> A button in Gmail's toolbar above a Google Calendar notification. It moves the conversation, and every other notification with the same subject apart from the event's date, to Trash, archived ones included. Undo in the message that follows puts them back, until another message from either toolbar button replaces it. It has the same one-account limit as Mute topic.</span></div>
      <div class="help-grid-item"><span class="help-grid-label">BGA turn emails</span><span> When Board Game Arena's Games in progress page shows no table waiting for you, moves all mail labelled notifications/bga/turn, a label you create and fill with a Gmail filter, to Trash. Switch it on or off in display settings; it starts off in the Chrome Web Store version, and switching it on asks for access to boardgamearena.com. A "!" on the extension's icon means it failed; point at the icon to see why. If your Google sign-in has lapsed, opening this panel on Gmail asks for it again.</span></div>
    </div>
  </div>

  <div class="help-section">
    <div class="help-section-title">Top bar</div>
    <div class="help-sections-grid">
      <div class="help-grid-item"><span class="help-grid-label"><span class="help-btn">${ICON_ZOOM_OUT}</span> <span class="help-btn">${ICON_ZOOM_IN}</span></span><span> Zoom out / in (also <b>Ctrl</b>+<b>\u2212</b> / <b>Ctrl</b>+<b>=</b>)<br>Zoom level is saved independently</span></div>
      <div class="help-grid-item"><span class="help-grid-label"><span class="help-btn">${ICON_EYE}</span></span><span> Display settings (label columns and what the list shows, return to Inbox, BGA turn emails, API concurrency)</span></div>
      <div class="help-grid-item"><span class="help-grid-label"><span class="help-btn">${ICON_PANEL}</span><span style="color:#888;margin:0 1px">/</span><span class="help-btn">${ICON_PANEL_1}</span></span><span> Auto-hide side panel: never / when leaving Gmail</span></div>
      <div class="help-grid-item"><span class="help-grid-label"><span class="help-btn help-btn-text">?</span></span><span> This help page</span></div>
    </div>
  </div>

  <div class="help-section">
    <div class="help-section-title">Keyboard shortcut</div>
    <p style="color:#ccc;margin:0">Set a keyboard shortcut to toggle the side panel via the auto-hide dropdown or <a href="#" class="help-shortcuts-link">Chrome's extension shortcuts page</a>.</p>
  </div>
</div>`;
}
