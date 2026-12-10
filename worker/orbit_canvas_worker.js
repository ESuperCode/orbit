// ORBIT Canvas bridge — deployed as the Cloudflare Worker "orbit".
// Set no secrets: the user's Canvas token is forwarded only in the Authorization header.
// GET /api/v1/*     → read-only proxy to Eastside Prep's Canvas API.
// POST /ai/estimate → Workers AI estimates how long assignments take and how hard they are (needs the "AI" binding).
//                      Callers must send a valid Canvas token, so only real EPS accounts can use the AI quota.
// Canvas rejects API requests without a User-Agent header (403 "not provided a valid user agent"), so both Canvas calls send one.
const CANVAS_ORIGIN = "https://eastsideprep.instructure.com";
const ALLOWED_PATH = /^\/api\/v1\//;
const MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct-fast"];
const MAX_ITEMS = 12;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Accept, Content-Type",
  // Without this the browser hides Link from ORBIT, so pagination stops after the first 100 items.
  "Access-Control-Expose-Headers": "Link, X-Rate-Limit-Remaining",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
};
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const SYSTEM = `You estimate how long school assignments take a typical student at Eastside Prep (a rigorous grades 6–12 school) to complete, working focused, from start to submission.
Use everything given: title, course, instructions, submission type, points, and the assignment group (e.g. Homework, Tests, Projects).
Guidelines: reading responses and short worksheets are often 15–45 min; problem sets 30–90; labs and lab reports 60–180; essays 120–360 depending on length; projects and presentations can be several hours, so estimate the remaining work as one total. Quizzes and tests taken in class need only review time (20–90). Discussion posts 15–40. If the instructions mention a page count, word count, number of problems, or a time limit, use it.
Also rate DIFFICULTY from 1.0 to 10.0 (one decimal): how mentally demanding the work is for that student, separate from how long it takes. Consider concept complexity, how much independent thinking or synthesis it needs, how open-ended it is, and how unforgiving the grading is.
Anchors: 1–2 = rote or completion-only (log a reading, fill a form); 3–4 = routine practice of familiar skills; 5–6 = typical homework that needs real understanding; 7–8 = demanding (multi-step problem sets, analytical essays, lab analysis, major quizzes); 9–10 = the hardest work of the term (unit tests, research papers, big projects, AP-level exams). A long but easy task can be low difficulty; a short proof can be high.
Return minutes as a whole number between 5 and 1200, difficulty, a confidence (low/medium/high), and a reason of at most 12 words that names the main driver of both ratings.`;

const SCHEMA = {
  type: "object",
  properties: {
    estimates: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          minutes: { type: "integer" },
          difficulty: { type: "number" },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
          reason: { type: "string" }
        },
        required: ["id", "minutes", "difficulty", "confidence", "reason"]
      }
    }
  },
  required: ["estimates"]
};

function cleanItem(raw) {
  const s = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  return {
    id: s(raw.id, 40),
    title: s(raw.title, 200),
    course: s(raw.course, 120),
    group: s(raw.group, 80),
    points: Number.isFinite(+raw.points) ? +raw.points : null,
    submission: s(raw.submission, 120),
    instructions: s(raw.instructions, 1800)
  };
}

function parseEstimates(result) {
  let r = result?.response ?? result;
  if (typeof r === "string") {
    const m = r.match(/\{[\s\S]*\}/);
    if (!m) return [];
    try { r = JSON.parse(m[0]); } catch { return []; }
  }
  return Array.isArray(r?.estimates) ? r.estimates : [];
}

async function canvasTokenIsValid(authorization) {
  try {
    const r = await fetch(CANVAS_ORIGIN + "/api/v1/users/self", { headers: { Authorization: authorization, Accept: "application/json", "User-Agent": "ORBIT/1.0 (+https://github.com/ESuperCode/orbit)" } });
    return r.ok;
  } catch { return false; }
}

async function estimate(request, env) {
  if (!env.AI) return json({ errors: [{ message: "AI is not enabled on this Worker. Add a Workers AI binding named AI." }] }, 501);
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return json({ errors: [{ message: "Missing Canvas bearer token." }] }, 401);
  if (!(await canvasTokenIsValid(authorization))) return json({ errors: [{ message: "Canvas rejected this token." }] }, 403);
  let body;
  try { body = await request.json(); } catch { return json({ errors: [{ message: "Body must be JSON." }] }, 400); }
  const items = (Array.isArray(body?.items) ? body.items : []).slice(0, MAX_ITEMS).map(cleanItem).filter(i => i.id && i.title);
  if (!items.length) return json({ estimates: [] });
  const messages = [
    { role: "system", content: SYSTEM },
    { role: "user", content: "Estimate time and rate difficulty for each assignment. Reply with JSON only.\n" + JSON.stringify(items) }
  ];
  let lastError = null;
  for (const model of MODELS) {
    try {
      const result = await env.AI.run(model, { messages, max_tokens: 1200, temperature: 0.2, response_format: { type: "json_schema", json_schema: SCHEMA } });
      const ids = new Set(items.map(i => i.id));
      const estimates = parseEstimates(result)
        .filter(e => ids.has(String(e.id)))
        .map(e => ({
          id: String(e.id),
          minutes: Math.max(5, Math.min(1200, Math.round(Number(e.minutes) || 0))),
          difficulty: Number.isFinite(+e.difficulty) ? Math.max(1, Math.min(10, Math.round(+e.difficulty * 10) / 10)) : null,
          confidence: ["low", "medium", "high"].includes(e.confidence) ? e.confidence : "low",
          reason: String(e.reason || "").slice(0, 120)
        }))
        .filter(e => e.minutes >= 5);
      if (estimates.length) return json({ model, estimates });
      lastError = "The model returned no usable estimates.";
    } catch (err) {
      lastError = String(err?.message || err);
    }
  }
  return json({ errors: [{ message: "AI estimate failed: " + lastError }] }, 502);
}

export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (incoming.pathname === "/ai/estimate") {
      if (request.method !== "POST") return json({ errors: [{ message: "Use POST." }] }, 405);
      return estimate(request, env);
    }
    if (request.method !== "GET") return json({ errors: [{ message: "Only read-only GET requests are allowed." }] }, 405);
    if (!ALLOWED_PATH.test(incoming.pathname)) return json({ errors: [{ message: "Only Canvas API v1 paths are allowed." }] }, 404);
    const authorization = request.headers.get("Authorization");
    if (!authorization || !authorization.startsWith("Bearer ")) return json({ errors: [{ message: "Missing Canvas bearer token." }] }, 401);
    const target = new URL(incoming.pathname + incoming.search, CANVAS_ORIGIN);
    let upstream;
    try {
      upstream = await fetch(target.toString(), {
        method: "GET",
        headers: { Authorization: authorization, Accept: request.headers.get("Accept") || "application/json", "User-Agent": "ORBIT/1.0 (+https://github.com/ESuperCode/orbit)" }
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
