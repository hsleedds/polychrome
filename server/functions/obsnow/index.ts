// 라운드캐스트 공용 · 지금 실제 날씨 (Supabase Edge Function: obsnow) — 가까운 기상청 ASOS 관측소의 가장 최근 정시 관측
// 모든 앱 공용(RainCatch 날씨 화면 「지금 관측」, 골프 앱, 여행 앱). 계약: docs/SHARED-WEATHER.md
// 배포: deploy_edge_function 이름 "obsnow", 파일 index.ts + obsnow-core.js + geo.js + dgk.js + asos-stations.js, Verify JWT OFF
//   obsnow-core.js·geo.js·dgk.js·asos-stations.js 는 server/functions/_shared/ 의 복사본(node tools/sync-shared.mjs)
// 비밀값: KMA_HUB_KEY(기상청 API허브 — 있으면 실시간 kma_sfctm2 우선)
//         KMA_KEY(공공데이터포털 「기상청_지상(종관, ASOS) 시간자료 조회서비스」 — ⚠ 보통 전날까지만 제공, 실시간 아님)
// 표: fn_cache(sql/05, 10분) · hit_rate(sql/01). 위치는 저장하지 않음(캐시 키 = 관측소 번호·시각).
// 호출: GET …/functions/v1/obsnow?lat=37.55&lon=127.00[&n=1]   (n = 가까운 관측소 수 1~3, 반경 80 km)
// 응답: {ok, source:'kma-asos', source_ko, via:'hub'|'datagokr', stations:[{stn,name_ko,name_en,dist_km,time,age_min,t,rn,ws,wd,rh,vis_m,cloud,snow_cm,new_snow_3h_cm}], lag_note, units}
//   승인 전: {ok:false, stations:null, error:'not_approved'} (200 — 앱은 조용히 숨김)
import { createClient } from "npm:@supabase/supabase-js@2";
import { parseQuery, nearStations, latestDgk, dgkRanges, parseSfctm2, hubTimes, buildResult, failResult, TTL_MIN } from "./obsnow-core.js";
import { readDgk, hubStatus } from "./dgk.js";

const ORIGINS = ["https://hsleedds.github.io", "https://raw.githack.com", "https://appassets.androidplatform.net", "https://roundcast.kr", "https://www.roundcast.kr"];
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PER_IP_HOUR = 300, PER_DAY = 20000; // 캐시 MISS 일 때만 셈
const NAME = "obsnow";
const ASOS = "https://apis.data.go.kr/1360000/AsosHourlyInfoService/getWthrDataList";
const SFC = "https://apihub.kma.go.kr/api/typ01/url/kma_sfctm2.php";

const originOk = (o: string | null) => !o || ORIGINS.includes(o) || LOCAL.test(o) || /^https:\/\/([a-z0-9-]+\.)?(raincatch|roundcast)\.[a-z.]+$/.test(o);
function cors(origin: string | null): Record<string, string> {
  const h: Record<string, string> = { "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "GET, OPTIONS", "Vary": "Origin" };
  if (origin && originOk(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
const sb = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
async function rateOk(db: any, req: Request): Promise<boolean> {
  try {
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "na";
    const now = new Date(Date.now() + 9 * 3600e3).toISOString();
    const a = await db.rpc("hit_rate", { p_key: `${NAME}:${ip}:${now.slice(0, 13)}`, p_max: PER_IP_HOUR });
    if (a.error) return true;
    if (a.data === false) return false;
    const b = await db.rpc("hit_rate", { p_key: `${NAME}:all:${now.slice(0, 10)}`, p_max: PER_DAY });
    return b.error ? true : b.data !== false;
  } catch { return true; }
}
async function cacheGet(db: any, k: string, ttlMin: number) {
  try {
    const { data } = await db.from("fn_cache").select("body,fetched_at").eq("k", k).maybeSingle();
    if (data && Date.now() - Date.parse(data.fetched_at) < ttlMin * 60e3) return data.body;
  } catch { /* 무시 */ }
  return null;
}
async function cachePut(db: any, k: string, body: unknown) {
  try { await db.from("fn_cache").upsert({ k, body, fetched_at: new Date().toISOString() }); } catch { /* 무시 */ }
}

/** A) API허브: 이번 정시(없으면 한 시간 전) 전체 지점 → {byStn: {stn: obs}} */
async function hubLatest(db: any, key: string, req: Request, counted: { v: boolean }): Promise<{ byStn?: Record<string, any>; error?: string }> {
  const ck = `${NAME}:hub:latest`;
  const hit = await cacheGet(db, ck, TTL_MIN);
  if (hit) return { byStn: hit as Record<string, any> };
  if (!counted.v) { counted.v = true; if (!(await rateOk(db, req))) return { error: "rate_limited" }; }
  let lastErr = "no_data";
  for (const tm of hubTimes()) {
    let r: Response;
    try { r = await fetch(`${SFC}?tm=${tm}&stn=0&help=0&authKey=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(12000) }); }
    catch { lastErr = "upstream_timeout"; continue; }
    const text = await r.text();
    const st = hubStatus(text, r.status);
    if (st !== "ok") return { error: st };
    const m = parseSfctm2(text);
    if (m.size) { const byStn = Object.fromEntries([...m].map(([k, v]) => [String(k), v])); await cachePut(db, ck, byStn); return { byStn }; }
  }
  return { error: lastErr };
}

/** B) 공공데이터포털: 관측소 하나의 가장 최근 시각(오늘 → 안 되면 전날) */
async function dgkStation(db: any, key: string, stn: number, req: Request, counted: { v: boolean }): Promise<{ obs?: any; error?: string }> {
  const ck = `${NAME}:dgk:${stn}`;
  const hit = await cacheGet(db, ck, TTL_MIN);
  if (hit) return { obs: hit };
  if (!counted.v) { counted.v = true; if (!(await rateOk(db, req))) return { error: "rate_limited" }; }
  let lastErr = "no_data";
  for (const rg of dgkRanges()) {
    const u = `${ASOS}?serviceKey=${encodeURIComponent(key)}&pageNo=1&numOfRows=30&dataType=JSON&dataCd=ASOS&dateCd=HR` +
      `&startDt=${rg.startDt}&startHh=${rg.startHh}&endDt=${rg.endDt}&endHh=${rg.endHh}&stnIds=${stn}`;
    let r: Response;
    try { r = await fetch(u, { signal: AbortSignal.timeout(10000) }); } catch { lastErr = "upstream_timeout"; continue; }
    const d = readDgk(await r.text(), r.status);
    if (d.status === "not_approved" || d.status === "limited") return { error: d.status };
    if (d.status !== "ok") { lastErr = d.status; continue; } // 오늘 자료 없음(전날까지 제공) → 전날로
    const obs = latestDgk(d.items);
    if (obs) { await cachePut(db, ck, obs); return { obs }; }
  }
  return { error: lastErr };
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin"), h = cors(origin);
  const json = (o: unknown, st = 200) =>
    new Response(JSON.stringify(o), { status: st, headers: { ...h, "Content-Type": "application/json", "Cache-Control": st === 200 && (o as any)?.ok ? "public, max-age=300" : "no-store" } });
  if (!originOk(origin)) return json({ ok: false, error: "origin_not_allowed" }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405);

  const q: any = parseQuery(new URL(req.url).searchParams);
  if (q.error) return json(failResult(q.error), 400);
  const near = nearStations(q);
  if (!near.length) return json(failResult("no_station_near")); // 해외·먼 바다
  const HUB_KEY = Deno.env.get("KMA_HUB_KEY") || "", KEY = Deno.env.get("KMA_KEY") || "";
  if (!HUB_KEY && !KEY) return json(failResult("not_configured"));
  const db = sb(), counted = { v: false };

  if (HUB_KEY) {
    const r = await hubLatest(db, HUB_KEY, req, counted);
    if (r.byStn) return json(buildResult(q, near.map((st: any) => ({ st, obs: r.byStn![String(st.stn)] || null })), { via: "hub" }));
    if (!KEY) return json(failResult(r.error || "error"), r.error === "rate_limited" ? 429 : 200);
  }

  const picks: any[] = [];
  let firstErr = "";
  for (const st of near) {
    const r = await dgkStation(db, KEY, st.stn, req, counted);
    if (r.error) { firstErr ||= r.error; if (r.error === "not_approved" || r.error === "rate_limited") break; continue; }
    picks.push({ st, obs: r.obs });
  }
  if (!picks.length) return json(failResult(firstErr || "no_data"), firstErr === "rate_limited" ? 429 : 200);
  return json(buildResult(q, picks, { via: "datagokr" }));
});
