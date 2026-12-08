# ORBIT

Personal command center: a 3D priority map (due date × difficulty, height = time), task queue, streaks, recurring routines, focus timer, and Canvas assignment sync.

**Streaks** count the days since you last broke a habit. Doing nothing keeps them going; log a slip only when it happens. Includes goals, milestone celebrations, shields (earned every 7 clean days, each absorbs one slip), an urge helper with guided breathing, notes and pattern hints for slips, an 18-week history heatmap, archive/undo, and an optional daily check-in reminder.

- `index.html` — the whole app (static, no build step). Hosted on Vercel.
- `worker/` — the Cloudflare Worker `orbit` that proxies read-only Canvas API requests (Canvas blocks direct browser calls with CORS).

Deploy the Worker with `cd worker && npx wrangler deploy`, or paste the file into the Cloudflare dashboard editor.
