// A Gmail conversation page, cut down from a copy saved on 2026-12-21: the conversation toolbar as
// Gmail rendered it (jslog attributes dropped), the subject heading with its thread id, and one
// message. The ids and the footer link are made up; the subject and group are the real topic's, as
// on the question page in groupsio-pages.ts.

import { MUTE_LINK } from "./groupsio-pages.js";

const TOOLBAR = `<div class="iH bzn bzo" gh="mtb"><div class="G-tF"><div class="G-Ni J-J5-Ji"><div class="T-I J-J5-Ji lS T-I-ax7 mA" act="19" role="button" tabindex="0" data-tooltip="Back to Inbox" aria-label="Back to Inbox"><div class="Bn">Back</div></div></div><div class="G-Ni G-aE J-J5-Ji"><div class="T-I J-J5-Ji lR T-I-ax7 T-I-Js-Gs T-I-Js-IF mA" act="7" role="button" tabindex="0" data-tooltip="Archive" aria-label="Archive"><div class="Bn">Archive</div></div><div class="T-I J-J5-Ji nN T-I-ax7 T-I-Js-Gs T-I-Js-IF mA" act="9" role="button" tabindex="0" data-tooltip="Spam" aria-label="Spam"><div class="Bn">Spam</div></div><div class="T-I J-J5-Ji nX T-I-ax7 T-I-Js-Gs mA" act="10" role="button" tabindex="0" data-tooltip="Delete" aria-label="Delete"><div class="Bn">Delete</div></div></div><div class="G-Ni G-aE J-J5-Ji"><div class="T-I J-J5-Ji bvt T-I-ax7 L3" act="2" role="button" tabindex="0" data-tooltip="Mark as unread" aria-label="Mark as unread"><div class="Bn">Mark as unread</div></div><div class="T-I J-J5-Ji uUQygd T-I-ax7 L3" act="290" role="button" tabindex="0" data-tooltip="Snooze" aria-label="Snooze"><div class="Bn">Snooze</div></div></div><div class="G-Ni J-J5-Ji"><div class="T-I J-J5-Ji nf T-I-ax7 L3" role="button" tabindex="0" aria-label="More email options"><div class="Bn">More</div></div></div></div></div>`;

function heading(threadId: string): string {
  return `<h2 class="hP" tabindex="-1" data-thread-perm-id="thread-f:1|msg-f:2" data-legacy-thread-id="${threadId}">Re: [18xx] 1830 brown zone price</h2>`;
}

export const GROUPS_IO_MESSAGE = `<div class="adn ads" data-legacy-message-id="1a00000000000002"><div class="a3s">Second.<div>Groups.io Links: <a href="https://groups.io/g/18xx/message/5120" target="_blank">View/Reply Online (#5120)</a> | <a href="${MUTE_LINK}" target="_blank" data-saferedirecturl="https://www.google.com/url?q=${MUTE_LINK}">Mute This Topic</a> | <a href="https://groups.io/g/18xx/post" target="_blank">New Topic</a></div></div></div>`;

export const PLAIN_MESSAGE = `<div class="adn ads" data-legacy-message-id="1a00000000000009"><div class="a3s">Lunch?</div></div>`;

/** Not from the saved page: the sender markup (span.gD with an email attribute) is written from general knowledge of Gmail's page. */
export const CALENDAR_MESSAGE = `<div class="adn ads" data-legacy-message-id="1a0000000000000a"><span class="gD" email="calendar-notification@google.com" name="Google Calendar">Google Calendar</span><div class="a3s">You have an upcoming event</div></div>`;

/** The page with a conversation open: the inbox list Gmail keeps hidden underneath, then the toolbar, heading and messages. */
export function conversationPage(threadId: string, ...messages: string[]): string {
  return `<div style="display:none"><div class="Cq aqL"><div gh="tm"></div></div></div><div role="main">${TOOLBAR}${heading(threadId)}${messages.join("")}</div>`;
}
