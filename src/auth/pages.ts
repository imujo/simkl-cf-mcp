import type { ConsentDescription } from "@cloudflare/workers-oauth-provider";

/** Everything a client sent (its name, scopes) is chosen by whoever registered it. */
export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const STYLE = `
  :root { color-scheme: light dark; --fg: #1c1c1e; --muted: #6b6b70; --bg: #fafafa; --card: #fff;
    --line: #e2e2e6; --accent: #0e5dab; --warn: #8a5a00; --warn-bg: #fff4d6; }
  @media (prefers-color-scheme: dark) { :root { --fg: #f2f2f4; --muted: #a0a0a8; --bg: #141416;
    --card: #1e1e21; --line: #34343a; --accent: #6aa8ec; --warn: #ffd27a; --warn-bg: #3a2e12; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px 16px;
    font: 16px/1.5 system-ui, -apple-system, sans-serif; color: var(--fg); background: var(--bg); }
  main { width: 100%; max-width: 440px; background: var(--card); border: 1px solid var(--line);
    border-radius: 12px; padding: 28px 24px; }
  h1 { font-size: 20px; line-height: 1.3; margin: 0 0 12px; text-wrap: balance; }
  p { margin: 0 0 12px; }
  .muted { color: var(--muted); font-size: 14px; }
  .warn { color: var(--warn); background: var(--warn-bg); border-radius: 8px; padding: 10px 12px;
    font-size: 14px; }
  label { display: flex; gap: 10px; align-items: flex-start; margin: 16px 0; cursor: pointer; }
  input[type=checkbox] { margin-top: 4px; width: 16px; height: 16px; }
  .actions { display: flex; gap: 8px; margin-top: 20px; }
  button { flex: 1; font: inherit; font-weight: 600; padding: 10px 14px; border-radius: 8px;
    border: 1px solid var(--line); background: transparent; color: var(--fg); cursor: pointer; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  @media (prefers-color-scheme: dark) { button.primary { color: #0b1a2b; } }
  a { color: var(--accent); }
  code { font-size: 14px; word-break: break-all; }
`;

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

export function consentPage(details: ConsentDescription, handle: string, origin: string): string {
  const name = escapeHtml(details.clientName);
  const publisher = details.clientDomain
    ? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>.`
    : "This app registered itself, so its name is not verified.";
  const loopback = details.redirectIsLoopback
    ? `<p class="warn">Access goes to an app on your own computer. Continue only if you just started connecting from it.</p>`
    : "";
  return page(
    `Connect ${details.clientName} to Simkl`,
    `<h1>Let ${name} use your Simkl account?</h1>
<p>${publisher} Access will be sent to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
${loopback}
<p class="muted">It can read your library, history and ratings through ${escapeHtml(new URL(origin).host)}. You sign in on Simkl next.</p>
<form method="post" action="/authorize">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <label><input type="checkbox" name="write" value="1" checked>
    <span>Also allow changes: rate titles, mark them watched, and edit your lists.</span></label>
  <div class="actions">
    <button type="submit" name="decision" value="deny">Cancel</button>
    <button type="submit" name="decision" value="approve" class="primary">Continue to Simkl</button>
  </div>
</form>`,
  );
}

export function errorPage(message: string): string {
  return page(
    "Could not connect",
    `<h1>Could not connect</h1>
<p>${escapeHtml(message)}</p>
<p class="muted">Start connecting again from your app.</p>`,
  );
}

export function landingPage(origin: string): string {
  return page(
    "Simkl MCP",
    `<h1>Simkl MCP</h1>
<p>A remote MCP server that lets an assistant such as Claude read your
<a href="https://simkl.com">Simkl</a> library, ratings and history, and update them.</p>
<p>Add it as a custom connector with this address:</p>
<p><code>${escapeHtml(origin)}/mcp</code></p>
<p class="muted">Movie, TV and anime data from <a href="https://simkl.com">Simkl</a>. Not affiliated with Simkl.</p>`,
  );
}

export function html(body: string, init: { status?: number; headers?: Headers } = {}): Response {
  const headers = init.headers ?? new Headers();
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
  );
  return new Response(body, { status: init.status ?? 200, headers });
}
