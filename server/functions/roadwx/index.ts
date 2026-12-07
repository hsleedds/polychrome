// 라운드캐스트 공용 · 도로 날씨 (Supabase Edge Function: roadwx) — 기상청 CCTV 기반 도로날씨정보
// 모든 앱 공용(RainCatch 출사·드론 「가는 길 도로 상태」, 골프 앱 「골프장 가는 길」, 여행 앱 「이동길」). 계약: docs/SHARED-WEATHER.md
// 배포: deploy_edge_function 이름 "roadwx", 파일 index.ts + roadwx-core.js + geo.js + dgk.js + stations.js, Verify JWT OFF(공개 날씨, 아래 호출 제한)
//   roadwx-core.js·geo.js·dgk.js 는 server/functions/_shared/ 의 복사본(node tools/sync-shared.mjs),
//   stations.js 는 data/road-cctv.json 에서 만든 것(node tools/build-road-cctv.mjs).
// 비밀값: KMA_HUB_KEY(기상청 API허브 authKey — 있으면 이 길 우선: 한 번에 전체 CCTV + 위경도)
//         KMA_KEY(공공데이터포털 「기상청_CCTV 기반 도로날씨정보 조회서비스」 활용신청 필요 — CCTV 하나씩, 목록 stations.js 필요)
// 표: fn_cache(sql/05, 10분) · hit_rate(sql/01). 위치는 저장하지 않음(캐시 키 = CCTV 번호·전체 묶음뿐).
// 호출:
//   GET …/functions/v1/roadwx?lat=37.55&lon=127.00[&radius_km=20]          가까운 CCTV 도로날씨(반경 기본 20, 최대 50 km, 최대 12곳)
//   GET …/functions/v1/roadwx?from=37.55,127.00&to=37.75,128.90           가는 길(직선 3 km 안, 출발→도착 순, 최대 30곳 — 눈·안개 등은 모두)
//   GET …/functions/v1/roadwx?link=2370012300                              표준노드링크 하나(공공데이터포털 길, 경로 확인 필요)
//   좌표는 앱이 0.05°(약 5 km) 칸으로 뭉개서 보낸다(app/privacy.js). 서버도 한 번 더 칸으로 맞춘다.
// 응답: {ok, mode, source:'kma-cctv-roadwx', source_ko, via:'hub'|'datagokr', points:[…], hazards:[id…], note}
//   승인 전: {ok:false, points:null, error:'not_approved'} (200 — 앱은 조용히 숨김)
import { createClient } from "npm:@supabase/supabase-js@2";
import { parseQuery, selectStations, shapePoint, buildResult, failResult, parseHubCctv, parseDgkItems, TTL_MIN, DGK_CALLS_MAX } from "./roadwx-core.js";
import { readDgk, hubStatus, kstParts } from "./dgk.js";
import { ROAD_CCTV } from "./stations.js";

// 라운드캐스트 모든 앱(HS 12-08): GitHub Pages · 미리보기 · 안드로이드 WebView · roundcast.kr
const ORIGINS = ["https://hsleedds.github.io", "https://raw.githack.com", "https://appassets.androidplatform.net", "https://roundcast.kr", "https://www.roundcast.kr"];
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PER_IP_HOUR = 300, PER_DAY = 20000; // 캐시 MISS 일 때만 셈
const NAME = "roadwx";
const HUB = "https://apihub.kma.go.kr/api/typ01/url/cctv_ana_info.php";
const DGK = "https://apis.data.go.kr/1360000/RoadWthrInfoService";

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
  } catch { /* 캐시 실패는 무시 */ }
  return null;
}
async function cachePut(db: any, k: string, body: unknown) {
  try { await db.from("fn_cache").upsert({ k, body, fetched_at: new Date().toISOString() }); } catch { /* 무시 */ }
}

/** A) API허브: 전체 CCTV 최근 30분 → [{id,name,lat,lon,time,wh,fog,rn,sn}] (10분 캐시 한 칸) */
async function hubAll(db: any, key: string, req: Request): Promise<{ rows?: any[]; error?: string }> {
  const ck = `${NAME}:hub:all`;
  const hit = await cacheGet(db, ck, TTL_MIN);
  if (hit) return { rows: hit as any[] };
  if (!(await rateOk(db, req))) return { error: "rate_limited" };
  const a = kstParts(Date.now() - 30 * 60e3), b = kstParts();
  const u = `${HUB}?tm1=${a.ymd}${a.hh}${a.mi}&tm2=${b.ymd}${b.hh}${b.mi}&eqp=0&disp=0&help=1&authKey=${encodeURIComponent(key)}`;
  let r: Response;
  try { r = await fetch(u, { signal: AbortSignal.timeout(15000) }); } catch { return { error: "upstream_timeout" }; }
  const text = await r.text();
  const st = hubStatus(text, r.status);
  if (st !== "ok") return { error: st };
  const rows = parseHubCctv(text);
  if (rows.length) await cachePut(db, ck, rows);
  return { rows };
}

/** B) 공공데이터포털: CCTV 하나 (10분 캐시) → {obs} | {error} */
async function dgkOne(db: any, key: string, id: string, op = "getCctvStnRoadWthr", param = "eqmtId"): Promise<{ obs?: any; error?: string; hit?: boolean }> {
  const ck = `${NAME}:dgk:${op}:${id}`;
  const hit = await cacheGet(db, ck, TTL_MIN);
  if (hit) return { obs: hit, hit: true };
  const u = `${DGK}/${op}?serviceKey=${encodeURIComponent(key)}&pageNo=1&numOfRows=10&dataType=JSON&${param}=${encodeURIComponent(id)}`;
  let r: Response;
  try { r = await fetch(u, { signal: AbortSignal.timeout(10000) }); } catch { return { error: "upstream_timeout" }; }
  const d = readDgk(await r.text(), r.status);
  if (d.status === "no_data") return { obs: null };
  if (d.status !== "ok") return { error: d.status };
  const obs = parseDgkItems(d.items);
  if (obs) await cachePut(db, ck, obs);
  return { obs };
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin"), h = cors(origin);
  const json = (o: unknown, st = 200, maxAge = 300) =>
    new Response(JSON.stringify(o), { status: st, headers: { ...h, "Content-Type": "application/json", "Cache-Control": st === 200 && (o as any)?.ok ? `public, max-age=${maxAge}` : "no-store" } });
  if (!originOk(origin)) return json({ ok: false, error: "origin_not_allowed" }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405);

  const q: any = parseQuery(new URL(req.url).searchParams);
  if (q.error) return json(failResult(null, q.error), 400);
  const HUB_KEY = Deno.env.get("KMA_HUB_KEY") || "", KEY = Deno.env.get("KMA_KEY") || "";
  const db = sb();

  // 표준노드링크 하나 — 공공데이터포털 길만
  if (q.mode === "link") {
    if (!KEY) return json(failResult(q, "not_configured"));
    if (!(await rateOk(db, req))) return json(failResult(q, "rate_limited"), 429);
    const r = await dgkOne(db, KEY, q.link, "getStdNodeLinkRoadWw", "stdLinkId");
    if (r.error) return json(failResult(q, r.error));
    return json({ ok: true, mode: "link", link: q.link, source: "kma-cctv-roadwx", source_ko: "기상청 CCTV 도로날씨", via: "datagokr", obs: r.obs });
  }

  // A) API허브
  if (HUB_KEY) {
    const r = await hubAll(db, HUB_KEY, req);
    if (r.rows) {
      const picked = selectStations(r.rows, q);
      const byId = new Map(r.rows.map((x: any) => [x.id, x]));
      return json(buildResult(q, picked.map((st: any) => shapePoint(st, byId.get(st.id))), { via: "hub" }));
    }
    if (!KEY) return json(failResult(q, r.error || "error"), r.error === "rate_limited" ? 429 : 200);
    // API허브가 안 되면 공공데이터포털로 이어서
  }

  // B) 공공데이터포털
  if (!KEY) return json(failResult(q, "not_configured"));
  if (!ROAD_CCTV.length) return json(failResult(q, "no_station_list", { hint: "data/road-cctv.json 채운 뒤 node tools/build-road-cctv.mjs" }));
  let picked = selectStations(ROAD_CCTV, q);
  if (q.mode === "route" && picked.length > DGK_CALLS_MAX) { // 호출 수 제한: 길 전체에 고르게
    const step = picked.length / DGK_CALLS_MAX; picked = Array.from({ length: DGK_CALLS_MAX }, (_, i) => picked[Math.floor(i * step)]);
  } else picked = picked.slice(0, DGK_CALLS_MAX);
  if (!picked.length) return json(buildResult(q, [], { via: "datagokr" }));
  // 캐시에 있는 것은 한 번에 읽고, 없는 것만 부른다(그때만 호출 제한을 한 번 셈)
  const keys = picked.map((st: any) => `${NAME}:dgk:getCctvStnRoadWthr:${st.id}`);
  const cached = new Map<string, any>();
  try {
    const { data } = await db.from("fn_cache").select("k,body,fetched_at").in("k", keys);
    for (const row of data || []) if (Date.now() - Date.parse(row.fetched_at) < TTL_MIN * 60e3) cached.set(row.k, row.body);
  } catch { /* 무시 */ }
  const missing = picked.filter((_: any, i: number) => !cached.has(keys[i]));
  if (missing.length && !(await rateOk(db, req))) return json(failResult(q, "rate_limited"), 429);
  const out: any[] = [];
  let firstErr = "";
  for (let i = 0; i < picked.length; i++) if (cached.has(keys[i])) out.push(shapePoint(picked[i], cached.get(keys[i])));
  for (let i = 0; i < missing.length; i += 4) {
    const part = await Promise.all(missing.slice(i, i + 4).map(async (st: any) => ({ st, r: await dgkOne(db, KEY, st.id) })));
    for (const { st, r } of part) {
      if (r.error) { firstErr ||= r.error; continue; }
      if (r.obs) out.push(shapePoint(st, r.obs));
    }
    if (firstErr === "not_approved") break; // 승인 전이면 더 부르지 않음
  }
  if (!out.length && firstErr) return json(failResult(q, firstErr));
  return json(buildResult(q, out, { via: "datagokr" }));
});
