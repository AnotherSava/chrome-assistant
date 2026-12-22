// groups.io pages for the confirm tests. QUESTION_BODY is the Mute Topic card and notice templates
// from a logged-in copy of a real mute page (2026-12-21), with the topic id and csrf token replaced.
// mutedTopicsBody is the Muted Topics page groups.io redirects to after Yes (https://groups.io/topics?m=1),
// from a copy saved on 2026-12-22 after Yes on an already muted topic, which showed the danger notice
// "The topic has already been muted."; ids replaced. LOGIN_BODY keeps only what the code looks at: nothing.

const NOTICE_TEMPLATES = `
  <div class="noticetemplate template"><div class="alert alert-success alert-dismissible" role="alert"><button type="button" class="btn-close"></button><span class="flashmsg"></span></div></div>
  <div class="alerttemplate template"><div class="alert alert-danger alert-dismissible" role="alert"><button type="button" class="btn-close"></button><span class="flashmsg"></span></div></div>`;

export const TOPIC_ID = "100000001";
export const MUTE_LINK = `https://groups.io/mt/${TOPIC_ID}/1234567`;

export const QUESTION_BODY = `
  <div id="alertdiv"></div>${NOTICE_TEMPLATES}
  <div class="card">
    <div class="card-header"><h3 class="card-title">Mute Topic</h3></div>
    <div class="card-body">
      Mute the <b>1830 brown zone price</b> topic in the <b>18xx</b> group?
      <p></p><br>
      <form method="POST" action="/mt/${TOPIC_ID}">
        <input type="hidden" name="csrf" value="1111111111111111111">
        <button class="btn btn-warning btn-sm" name="doit" value="yes">Yes</button>
        <button class="btn btn-primary btn-sm" name="doit" value="no">No</button>
      </form>
    </div>
  </div>`;

export const MUTED_TOPICS_URL = "https://groups.io/topics?m=1";

/** The Muted Topics page: a notice in #alertdiv (none when `notice` is null), then one row per muted topic. */
export function mutedTopicsBody(notice: { text: string; kind: "success" | "danger" } | null, topicIds: string[]): string {
  const alert = notice ? `<div class="${notice.kind === "success" ? "noticetemplate" : "alerttemplate"}"><div class="alert alert-${notice.kind} alert-dismissible" role="alert"><button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button><span class="flashmsg">${notice.text}</span></div></div>` : "";
  const rows = topicIds.map((id) => `<tr><td><span class="subject"><a class="showvisited" href="https://groups.io/g/18xx/topic/${id}?p=%2C%2C%2C20%2C0%2C0%2C0%3A%3Acreated%2Cm%2C%2C20%2C2%2C0%2C0%2Cm%253D1&amp;m=1&amp;allview=1">[18xx] Topic ${id} <span class="badge">6<span class="visually-hidden"> messages</span></span></a></span><div class="truncate-two-lines">First message.</div><span class="byline">By A Member</span></td></tr>`).join("");
  return `<div id="alertdiv">${alert}</div>${NOTICE_TEMPLATES}<ol class="breadcrumb"><li class="breadcrumb-item active"><i class="fa fa-comments" aria-hidden="true"></i> Muted Topics</li></ol><table class="table table-sm table-fixed"><tbody>${rows}</tbody></table>`;
}

export const LOGIN_BODY = `<form role="form" id="loginform" method="POST" action="/login"><input name="email"><input name="password"><button name="loginbutton" type="submit">Log In</button></form>`;
