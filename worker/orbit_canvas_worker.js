// ORBIT Canvas bridge — deployed as the Cloudflare Worker "orbit".
// Set no secrets: the user's Canvas token is forwarded only in the Authorization header.
// The Worker is deliberately restricted to GET requests and Eastside Prep's Canvas API.
const CANVAS_ORIGIN = "https://eastsideprep.instructure.com";
const ALLOWED_PATH = /^\/api\/v1\//;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Accept",
  // Without this the browser hides Link from ORBIT, so pagination stops after the first 100 items.
  "Access-Control-Expose-Headers": "Link, X-Rate-Limit-Remaining",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
};
const json = (body, status) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

export default {
  async fetch(request) {
    const incoming = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "GET") return json({ errors: [{ message: "Only read-only GET requests are allowed." }] }, 405);
    if (!ALLOWED_PATH.test(incoming.pathname)) return json({ errors: [{ message: "Only Canvas API v1 paths are allowed." }] }, 404);
    const authorization = request.headers.get("Authorization");
    if (!authorization || !authorization.startsWith("Bearer ")) return json({ errors: [{ message: "Missing Canvas bearer token." }] }, 401);
    const target = new URL(incoming.pathname + incoming.search, CANVAS_ORIGIN);
    let upstream;
    try {
      upstream = await fetch(target.toString(), {
        method: "GET",
        headers: { Authorization: authorization, Accept: request.headers.get("Accept") || "application/json" }
      });
    } catch {
      return json({ errors: [{ message: "Could not reach Canvas." }] }, 502);
    }
    const headers = new Headers(CORS);
    headers.set("Content-Type", upstream.headers.get("Content-Type") || "application/json");
    headers.set("Cache-Control", "no-store");
    const link = upstream.headers.get("Link");
    if (link) headers.set("Link", link);
    const remaining = upstream.headers.get("X-Rate-Limit-Remaining");
    if (remaining) headers.set("X-Rate-Limit-Remaining", remaining);
    return new Response(upstream.body, { status: upstream.status, headers });
  }
};
