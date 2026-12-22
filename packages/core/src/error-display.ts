import { escapeHtml } from "./icons.js";

export interface ErrorHint {
  text: string;
  linkText?: string;
  linkUrl?: string;
}

/** The text to show for a caught value, which need not be an Error. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function buildErrorHtml(errorText: string, hint: ErrorHint | null | undefined): string {
  let html = `<div class="status error">${escapeHtml(errorText)}`;
  if (hint) {
    html += `<span class="hint">${escapeHtml(hint.text)}`;
    if (hint.linkUrl && hint.linkText) {
      html += ` <a href="${escapeHtml(hint.linkUrl)}" target="_blank" rel="noopener">${escapeHtml(hint.linkText)}</a>`;
    }
    html += `</span>`;
  }
  html += `</div>`;
  return html;
}
