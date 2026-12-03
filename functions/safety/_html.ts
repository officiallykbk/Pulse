import { SECURITY_HEADERS } from '../_lib/http';

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function safetyHtml(title: string, body: string, status = 200): Response {
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  });
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);

  return new Response(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="color-scheme" content="dark">
  <title>${escapeHtml(title)} · Pulse Safety</title>
  <style>
    :root{font-family:system-ui,-apple-system,sans-serif;color:#fff;background:#050505;color-scheme:dark}
    *{box-sizing:border-box}body{margin:0;background:#050505;color:#fff}main{width:min(100% - 32px,640px);margin:0 auto;padding:32px 0 64px}
    a{color:#57e38d}.brand{display:flex;align-items:center;gap:10px;margin-bottom:28px;color:#fff;text-decoration:none}.mark{display:grid;place-items:center;width:38px;height:38px;border-radius:12px;background:#e50914;font-weight:900}
    h1{font-size:clamp(1.65rem,7vw,2.35rem);line-height:1.08;margin:0 0 10px}h2{font-size:1.05rem;margin:28px 0 8px}p,li{color:#b8b8b8;line-height:1.6}.card{border:1px solid #242424;background:#121212;border-radius:18px;padding:18px;margin:16px 0}
    label,legend{display:block;font-weight:650;font-size:.9rem;margin:16px 0 7px}input,select,textarea{width:100%;border:1px solid #333;background:#090909;color:#fff;border-radius:11px;padding:12px;font:inherit}textarea{min-height:120px;resize:vertical}
    fieldset{border:0;padding:0;margin:0}.check{display:flex;gap:10px;align-items:flex-start;font-weight:400}.check input{width:auto;margin-top:5px}.hint{font-size:.78rem;color:#858585}.alert{border-color:#704118;background:#23170c}.error{border-color:#6f2025;background:#250d0f;color:#ff9ca3}.success{border-color:#176b3d;background:#0b2518}.reference{font:700 1rem ui-monospace,SFMono-Regular,monospace;letter-spacing:.04em;color:#fff}
    button,.button{display:inline-flex;justify-content:center;width:100%;border:0;border-radius:999px;background:#e50914;color:#fff;padding:13px 18px;font:700 .95rem system-ui;cursor:pointer;text-decoration:none}.secondary{background:#222;margin-top:10px}.links{display:grid;gap:8px}.small{font-size:.78rem}.footer{margin-top:32px;border-top:1px solid #222;padding-top:18px;font-size:.75rem;color:#777}
  </style>
</head>
<body><main>
  <a class="brand" href="/"><span class="mark">P</span><strong>Pulse Safety</strong></a>
  ${body}
  <p class="footer">Pulse cannot provide emergency assistance. If someone is in immediate danger, contact the appropriate local emergency service or a trusted person who can help now.</p>
</main></body>
</html>`, { status, headers });
}
