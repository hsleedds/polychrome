// 라운드캐스트 공용 날씨 서버 · 기상특보 + 태풍 (Supabase Edge Function: alerts) — HS 12-08 「추가된 모든 것들도 활용해」
// 모든 앱(RainCatch · Roundcast · Control · 캐디 · 코치 · 여행 앱) 공용. 계약: docs/SHARED-WEATHER.md
// 배포: deploy_edge_function 이름 "alerts", 파일 index.ts + kma-alerts.js + kma-mid.js + kma-zones-data.js, Verify JWT OFF(공개 정보, 아래 호출 제한)
//   (kma-*.js 는 server/functions/_shared 의 복사본 — 원본만 고치고 node tools/sync-shared.mjs)
// 비밀값: KMA_KEY(공공데이터포털 일반 인증키 — 기상특보·태풍정보·예보구역정보 활용신청 필요), ADMIN_TOKEN(?job=verify·zones)
// 표: fn_cache (sql/05) · hit_rate (sql/01)
//
// 호출: GET …/functions/v1/alerts?lat=37.55&lon=127.00   (좌표는 폰에서 0.05° 칸으로 뭉갠 값 — 서버도 한 번 더 뭉갬, 저장 안 함)
//   → {ok, place:{prov,name}|null, alerts:[…]|null, status:{issuedAt,effectiveAt}|null, typhoons:[…]|null, error?, sources, fetchedAt, attribution}
//   좌표 없이 부르면 전국 태풍 목록과 특보 현황 원문 목록만.
//   GET …/alerts?job=verify  (헤더 x-admin-token) → 중기 기온 도시 코드 대조 결과
//   GET …/alerts?job=zones   (헤더 x-admin-token) → 예보구역 목록(tools/fetch-kma-zones.mjs 가 씀)
// 원칙: 기상청 값을 출처와 함께 그대로. 우리 판정·우리 경보 없음. 태풍 거리는 「기상청 예상 진로가 이 지점에서 가장 가까운 거리」 계산값일 뿐.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  dataGoItems, pwnStatusUrl, typInfoUrl, typFcstUrl, fcstZoneUrl, kstYmd, parsePwnStatus, alertsForPlace, nearestZone,
  activeTyphoons, parseTrack, closestApproach, parseZones, verifyMidCodes,
} from "./kma-alerts.js";
import { TA_CITIES, TA_CITIES_UNVERIFIED } from "./kma-mid.js";
import { ZONES } from "./kma-zones-data.js";

// 모든 라운드캐스트 앱 주소(HS 12-08: 이 서버는 공용). 새 앱 주소가 생기면 여기에.
const ORIGINS = [
  "https://hsleedds.github.io", "https://raw.githack.com", "https://appassets.androidplatform.net",
  "https://roundcast.kr", "https://www.roundcast.kr",
];
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PER_IP_HOUR = 600, PER_DAY = 100000;
const TTL_MIN = 10;          // 특보·태풍 캐시
const ZONES_TTL_MIN = 1440;  // 예보구역 목록 캐시(하루)

const originOk = (o: string | null) => !o || ORIGINS.includes(o) || LOCAL.test(o) || /^https:\/\/([a-z0-9-]+\.)?(raincatch|roundcast)\.[a-z.]+$/.test(o);
function cors(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-admin-token",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin",
  };
  if (origin && originOk(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
const json = (o: unknown, st: number, h: Record<string, string>, maxAge = 0) =>
  new Response(JSON.stringify(o), { status: st, headers: { ...h, "Content-Type": "application/json", "Cache-Control": st === 200 && maxAge ? `public, max-age=${maxAge}` : "no-store" } });
const sb = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function rateOk(db: any, req: Request): Promise<boolean> {
  try {
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "na";
    const now = new Date(Date.now() + 9 * 3600e3).toISOString();
    const a = await db.rpc("hit_rate", { p_key: `alerts:${ip}:${now.slice(0, 13)}`, p_max: PER_IP_HOUR });
    if (a.error) return true;
    if (a.data === false) return false;
    const b = await db.rpc("hit_rate", { p_key: `alerts:all:${now.slice(0, 10)}`, p_max: PER_DAY });
    return b.error ? true : b.data !== false;
  } catch { return true; }
}
async function safeEq(a: string, b: string) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y); let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}
async function adminOk(req: Request) {
  const want = Deno.env.get("ADMIN_TOKEN"), got = req.headers.get("x-admin-token") || "";
  return !!want && want.length >= 16 && !!got && (await safeEq(got.slice(0, 256), want));
}

async function getText(url: string, ms = 8000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  return await r.text();
}
async function cached<T>(db: any, k: string, ttlMin: number, make: () => Promise<T | null>): Promise<{ v: T | null; at: string | null }> {
  try {
    const { data } = await db.from("fn_cache").select("body,fetched_at").eq("k", k).maybeSingle();
    if (data && Date.now() - Date.parse(data.fetched_at) < ttlMin * 60e3) return { v: data.body as T, at: data.fetched_at };
  } catch { /* 캐시 실패는 무시 */ }
  const v = await make();
  const at = new Date().toISOString();
  if (v != null) { try { await db.from("fn_cache").upsert({ k, body: v, fetched_at: at }); } catch { /* ignore */ } }
  return { v, at };
}

type Err = { error: string };
async function loadStatus(key: string): Promise<any | Err> {
  const d = dataGoItems(await getText(pwnStatusUrl(key)));
  if (d.error) return { error: d.error };
  // 가장 최근 발표 하나(tmFc·tmSeq 큰 것)
  const it = [...d.items].sort((a: any, b: any) => String(b.tmFc).localeCompare(String(a.tmFc)) || (+b.tmSeq || 0) - (+a.tmSeq || 0))[0];
  return it ? parsePwnStatus(it) : { issuedAt: null, effectiveAt: null, seq: null, active: [], preliminary: [], other: null };
}
async function loadTyphoons(key: string): Promise<any[] | Err> {
  const now = new Date();
  const d = dataGoItems(await getText(typInfoUrl(key, kstYmd(now, 3 * 864e5), kstYmd(now))));
  if (d.error) return { error: d.error };
  const act = activeTyphoons(d.items, now);
  const out = [];
  for (const t of act.slice(0, 4)) {
    let track: any[] = [];
    try {
      const f = dataGoItems(await getText(typFcstUrl(key, t.tmFc, t.seq)));
      if (!f.error) track = parseTrack(f.items);
    } catch { /* 진로 없이 지금 위치만 */ }
    out.push({ ...t, track });
  }
  return out;
}
async function loadZones(key: string) {
  const all: any[] = [];
  for (let page = 1; page <= 10; page++) {
    const d = dataGoItems(await getText(fcstZoneUrl(key, page), 12000));
    if (d.error) return { error: d.error };
    all.push(...parseZones(d.items));
    if (all.length >= d.total || !d.items.length) break;
  }
  return { zones: all };
}

const r2 = (v: string | null) => { const n = +(v ?? NaN); return v == null || v === "" || !Number.isFinite(n) ? NaN : +(Math.round(n / 0.05) * 0.05).toFixed(2); };

Deno.serve(async (req) => {
  const origin = req.headers.get("origin"), h = cors(origin);
  if (!originOk(origin)) return json({ ok: false, error: "origin_not_allowed" }, 403, h);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405, h);
  const url = new URL(req.url), job = url.searchParams.get("job");
  const db = sb();
  if (!(await rateOk(db, req))) return json({ ok: false, error: "rate_limited" }, 429, { ...h, "Retry-After": "60" });
  const key = Deno.env.get("KMA_KEY") || "";

  // ── 관리자: 예보구역 목록 · 중기 기온 도시 코드 대조 ──
  if (job === "zones" || job === "verify") {
    if (!(await adminOk(req))) { await new Promise((r) => setTimeout(r, 400)); return json({ ok: false, error: "unauthorized" }, 401, h); }
    if (!key) return json({ ok: false, error: "no_key" }, 500, h);
    const z = await cached<any>(db, "alerts:zones", ZONES_TTL_MIN, async () => { const r = await loadZones(key); return r.error ? null : r; });
    if (!z.v) { const r = await loadZones(key).catch((e) => ({ error: String(e?.message || e) })); return json({ ok: false, error: (r as any).error || "zones_failed" }, 502, h); }
    if (job === "zones") return json({ ok: true, zones: z.v.zones, fetchedAt: z.at }, 200, h);
    return json({ ok: true, result: verifyMidCodes(z.v.zones, { TA_CITIES, TA_CITIES_UNVERIFIED }), zonesAt: z.at }, 200, h);
  }

  const lat = r2(url.searchParams.get("lat")), lon = r2(url.searchParams.get("lon"));
  const hasPt = Number.isFinite(lat) && Number.isFinite(lon);
  if ((url.searchParams.has("lat") || url.searchParams.has("lon")) && !hasPt) return json({ ok: false, error: "bad_latlon" }, 400, h);

  const sources: Record<string, string> = {};
  let status: any = null, typh: any[] | null = null, at: string | null = null;
  if (!key) { sources.wrn = "no_key"; sources.typ = "no_key"; }
  else {
    // 실패(활용신청 전 등)는 캐시하지 않고 짧게 알려 줌 — 승인되면 바로 살아남
    const [s, t] = await Promise.allSettled([
      cached<any>(db, "alerts:status", TTL_MIN, async () => { const r = await loadStatus(key); if (r?.error) { sources.wrn = r.error; return null; } return r; }),
      cached<any>(db, "alerts:typhoon", TTL_MIN, async () => { const r = await loadTyphoons(key); if ((r as Err)?.error) { sources.typ = (r as Err).error; return null; } return r; }),
    ]);
    if (s.status === "fulfilled") { status = s.value.v; at = s.value.at; sources.wrn ??= status ? "ok" : "fail"; } else sources.wrn = "fail";
    if (t.status === "fulfilled") { typh = t.value.v; sources.typ ??= typh ? "ok" : "fail"; } else sources.typ = "fail";
  }

  const place = hasPt ? nearestZone(lat, lon, ZONES as any) : null;
  const alerts = status ? (place ? alertsForPlace(status, place) : hasPt ? [] : null) : null;
  const typhoons = typh ? typh.map((t: any) => ({
    seq: t.seq, name: t.name, nameEn: t.nameEn, issuedAt: t.issuedAt, now: t.now, track: t.track,
    closest: hasPt ? closestApproach([t.now, ...(t.track || [])].filter(Boolean), lat, lon) : null,
  })) : null;
  const body: Record<string, unknown> = {
    ok: true,
    place: place ? { prov: place.prov, name: place.name } : null,
    alerts,
    status: status ? { issuedAt: status.issuedAt, effectiveAt: status.effectiveAt, ...(hasPt ? {} : { active: status.active, preliminary: status.preliminary }), other: status.other } : null,
    typhoons,
    sources,
    fetchedAt: at || new Date().toISOString(),
    attribution: "기상청",
  };
  // 활용신청 전: alerts:null + error (앱은 조용히 숨김)
  if (sources.wrn === "not_approved" || sources.typ === "not_approved") body.error = "not_approved";
  return json(body, 200, h, 120);
});
