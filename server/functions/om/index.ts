// RainCatch · Open-Meteo 공용 캐시 프록시 (Supabase Edge Function: om) — HS 12-06 결정 ①
// 같은 5 km 칸·같은 요청이면 30분(대기질 60분, 지명 검색 하루) 동안 한 번만 Open-Meteo를 부른다.
// → 사용자가 늘어도 Open-Meteo 호출 수가 동네 수만큼만 늘어남(월 100만 회 Standard 한도 안에 오래 머묾).
// 배포: deploy_edge_function 이름 "om", 파일 index.ts + norm.js, Verify JWT OFF(공개 날씨, 아래 호출 제한)
// 비밀값: OPEN_METEO_KEY (상용 구독 키, 없으면 무료 API — 비상업 전용!)
// 표: wx_cache (sql/06_golfwx.sql, golfwx와 같이 씀) · hit_rate (sql/01)
// 호출: GET …/functions/v1/om?u=<원래 Open-Meteo 주소를 encodeURIComponent>
import { createClient } from "npm:@supabase/supabase-js@2";
import { normalize } from "./norm.js";

const ORIGINS = ["https://hsleedds.github.io", "https://raw.githack.com", "https://appassets.androidplatform.net"]; // 마지막: 안드로이드 앱(WebView)
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PER_IP_HOUR = 1200, PER_DAY = 300000;

const originOk = (o: string | null) => !o || ORIGINS.includes(o) || LOCAL.test(o) || /^https:\/\/([a-z0-9-]+\.)?raincatch\.[a-z.]+$/.test(o);
function cors(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin",
  };
  if (origin && originOk(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
const sb = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function rateOk(db: any, req: Request): Promise<boolean> {
  try {
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "na";
    const now = new Date(Date.now() + 9 * 3600e3).toISOString();
    const a = await db.rpc("hit_rate", { p_key: `om:${ip}:${now.slice(0, 13)}`, p_max: PER_IP_HOUR });
    if (a.error) return true;
    if (a.data === false) return false;
    const b = await db.rpc("hit_rate", { p_key: `om:all:${now.slice(0, 10)}`, p_max: PER_DAY });
    return b.error ? true : b.data !== false;
  } catch { return true; }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin"), h = cors(origin);
  if (!originOk(origin)) return new Response('{"error":"origin_not_allowed"}', { status: 403, headers: { ...h, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "GET") return new Response('{"error":"method_not_allowed"}', { status: 405, headers: h });
  const n = normalize(new URL(req.url).searchParams.get("u") || "", Deno.env.get("OPEN_METEO_KEY") || "");
  if (!n) return new Response('{"error":"bad_url"}', { status: 400, headers: { ...h, "Content-Type": "application/json" } });
  const db = sb();
  const out = (body: string, st: number, hit: string, maxAge: number) =>
    new Response(body, { status: st, headers: { ...h, "Content-Type": "application/json", "X-Cache": hit, "Cache-Control": st === 200 ? `public, max-age=${maxAge}` : "no-store" } });

  try {
    const { data } = await db.from("wx_cache").select("body,fetched_at").eq("k", n.key).maybeSingle();
    if (data && Date.now() - Date.parse(data.fetched_at) < n.ttlMin * 60e3) {
      const left = Math.max(60, Math.round((n.ttlMin * 60e3 - (Date.now() - Date.parse(data.fetched_at))) / 1000));
      return out(JSON.stringify(data.body), 200, "HIT", left);
    }
  } catch { /* 캐시 실패는 무시 */ }

  if (!(await rateOk(db, req))) return new Response('{"error":"rate_limited"}', { status: 429, headers: { ...h, "Retry-After": "60" } });
  let r: Response;
  try { r = await fetch(n.upstream, { signal: AbortSignal.timeout(12000) }); }
  catch { return out('{"error":"upstream_timeout"}', 504, "MISS", 0); }
  const text = await r.text();
  if (!r.ok) return out(text.replace(/apikey=[^&"]+/g, "apikey=***"), r.status, "MISS", 0);
  try {
    const body = JSON.parse(text);
    if (!body?.error) await db.from("wx_cache").upsert({ k: n.key, body, fetched_at: new Date().toISOString() });
  } catch { /* 저장 실패는 무시 */ }
  return out(text, 200, "MISS", n.ttlMin * 60);
});
