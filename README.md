# ORBIT

Personal command center: priority map, task queue, recurring routines, focus timer, and Canvas assignment sync.

- `index.html` — the whole app (static, no build step). Hosted on Vercel.
- `worker/` — the Cloudflare Worker `orbit` that proxies read-only Canvas API requests (Canvas blocks direct browser calls with CORS).

Deploy the Worker with `cd worker && npx wrangler deploy`, or paste the file into the Cloudflare dashboard editor.
