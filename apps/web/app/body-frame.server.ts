import { type Locale, translator } from "@web/app/i18n";

export interface BodyFrameOptions {
  readonly locale: Locale;
  /** Already sanitized. This function never sees raw message HTML. */
  readonly html: string;
  /** Where `postMessage` is allowed to send the measured height. */
  readonly parentOrigin: string;
  readonly allowRemoteImages: boolean;
  readonly blockedRemoteImages: number;
}

export function bodyFrameResponse(options: BodyFrameOptions): Response {
  const nonce = crypto.randomUUID();

  const csp = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `script-src 'nonce-${nonce}'`,
    `img-src ${options.allowRemoteImages ? `data: ${options.parentOrigin}` : "data:"}`,
    "frame-ancestors 'self'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");

  return new Response(document(options, nonce), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "private, no-store",
    },
  });
}

function document(options: BodyFrameOptions, nonce: string): string {
  const t = translator(options.locale);
  const note =
    options.blockedRemoteImages > 0 && !options.allowRemoteImages
      ? `<p class="blocked">${t("body.blocked", { count: options.blockedRemoteImages })} <a href="?images=1" target="_self">${t("body.loadImages")}</a></p>`
      : "";

  return `<!doctype html>
<html lang="${options.locale}"><head><meta charset="utf-8">
<style>
  :root { color-scheme: light; }
  body { margin: 0; padding: 16px; overflow-x: auto;
         font: 15px/1.55 ui-sans-serif, system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
         color: #1c1b19; background: #fff; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; }
  a { color: #a8542a; }
  .blocked { margin: 0 0 14px; padding: 7px 10px; border-radius: 6px;
             background: #f6ece5; color: #6d6a64; font-size: 13px; }
</style></head>
<body>${note}${options.html}${heightReporter(nonce, options.parentOrigin)}</body></html>`;
}

function heightReporter(nonce: string, parentOrigin: string): string {
  return `<script nonce="${nonce}">
(function () {
  var last = -1;
  function report() {
    var height = Math.ceil(document.documentElement.scrollHeight);
    if (height === last) return;
    last = height;
    parent.postMessage({ mailworkerBodyHeight: height }, ${JSON.stringify(parentOrigin)});
  }
  report();
  addEventListener("load", report);
  new ResizeObserver(report).observe(document.body);
})();
</script>`;
}
