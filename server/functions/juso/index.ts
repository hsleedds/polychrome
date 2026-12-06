// RainCatch · 도로명·지번 주소 검색 (Supabase Edge Function: juso) — HS 12-07, 앱 깃발 juso(기본 꺼짐)
// 정부 도로명주소 API(business.juso.go.kr, 무료, 승인키 필요)를 서버에서 불러 키를 화면 코드에 두지 않는다.
// 배포: 아직 안 함(HS 확인 먼저). 배포할 때 이름 "juso", 파일 index.ts + shape.js + utmk.js, Verify JWT OFF(아래 호출 제한).
// 비밀값: JUSO_KEY (검색 API 승인키) · JUSO_COORD_KEY (좌표제공 API 승인키 — 따로 신청, 없으면 JUSO_KEY로 시도)
// 호출: GET …/functions/v1/juso?q=세종대로 110  →  {results:[{road, jibun, zip, bd, lat, lon}]}
// 개인정보: 검색어·위치를 저장하지 않는다(캐시 표 없음, 로그에 남기지 않음). 호출 제한 키에는 시각만, 검색어 없음.
// 좌표는 UTM-K(EPSG:5179) → WGS84 변환(utmk.js).
import { createClient } from "npm:@supabase/supabase-js@2";
import { cleanKeyword, shapeSearch, shapeCoord } from "./shape.js";

const SEARCH = "https://business.juso.go.kr/addrlink/addrLinkApi.do";
const COORD = "https://business.juso.go.kr/addrlink/addrCoordApi.do";
const ORIGINS = ["https://hsleedds.github.io", "https://raw.githack.com", "https://appassets.androidplatform.net"]; // om과 같음
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PER_IP_HOUR = 120, PER_DAY = 20000, MAX = 5;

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

async function rateOk(req: Request): Promise<boolean> {
  try {
    const db = sb();
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "na";
    const now = new Date(Date.now() + 9 * 3600e3).toISOString();
    const a = await db.rpc("hit_rate", { p_key: `juso:${ip}:${now.slice(0, 13)}`, p_max: PER_IP_HOUR });
    if (a.error) return true;
    if (a.data === false) return false;
    const b = await db.rpc("hit_rate", { p_key: `juso:all:${now.slice(0, 10)}`, p_max: PER_DAY });
    return b.error ? true : b.data !== false;
  } catch { return true; }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin"), h = cors(origin);
  const json = (o: unknown, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { ...h, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (!originOk(origin)) return json({ error: "origin_not_allowed" }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const key = Deno.env.get("JUSO_KEY") || "", ckey = Deno.env.get("JUSO_COORD_KEY") || key;
  if (!key) return json({ error: "not_configured" }, 503);
  const q = cleanKeyword(new URL(req.url).searchParams.get("q"));
  if (!q) return json({ results: [] });
  if (!(await rateOk(req))) return json({ error: "rate_limited" }, 429);

  const su = `${SEARCH}?${new URLSearchParams({ confmKey: key, currentPage: "1", countPerPage: String(MAX), keyword: q, resultType: "json" })}`;
  let s;
  try { s = shapeSearch(await (await fetch(su, { signal: AbortSignal.timeout(8000) })).json(), MAX); }
  catch { return json({ error: "upstream" }, 502); }
  if (s.error) return json({ error: "juso", detail: s.error.slice(0, 80) }, 502);

  const results = await Promise.all(s.list.map(async (x) => {
    try {
      const cu = `${COORD}?${new URLSearchParams({ confmKey: ckey, ...x.key, resultType: "json" } as Record<string, string>)}`;
      const p = shapeCoord(await (await fetch(cu, { signal: AbortSignal.timeout(8000) })).json());
      return p ? { road: x.road, jibun: x.jibun, zip: x.zip, bd: x.bd, ...p } : null;
    } catch { return null; }
  }));
  return json({ results: results.filter(Boolean) });
});
