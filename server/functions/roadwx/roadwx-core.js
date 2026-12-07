// ⚠ 복사본 — 원본: server/functions/_shared/roadwx-core.js (고친 뒤 node tools/sync-shared.mjs)
// roadwx 순수 로직 (Deno·Node 공용). 원본 — server/functions/roadwx/roadwx-core.js 는 복사본(node tools/sync-shared.mjs).
// 테스트: test/roadwx.test.mjs
//
// 자료: 기상청 「CCTV 기반 도로날씨정보」 — 고속도로 CCTV 영상을 분석한 날씨(맑음·안개·비·눈과 세기).
//   ⚠ 노면 상태(건조·젖음·결빙)는 이 서비스에 없다(기상청 API허브 문서 기준). 「결빙」 글자가 weatherNm 에 오는지는 확인 필요 —
//     오면 kind:'ice'로 읽고, 안 오면 surface:null 그대로. 우리가 기온으로 결빙을 짐작하지 않는다(판정 없음, SPEC §11 A).
//   ⚠ 야간에는 영상 판독 정확도가 낮다(기상청 안내) → 응답 note 에 적는다.
// 두 가지 길:
//   A) 기상청 API허브(비밀값 KMA_HUB_KEY) — typ01/url/cctv_ana_info.php : 한 번에 모든 CCTV + 위경도 (권장)
//      칸: TM, EQP_ID, STN_NM, LAT, LON, HT, WH_CD, FOG_CD, RN_CD, SN_CD  (API허브 문서)
//   B) 공공데이터포털(비밀값 KMA_KEY) — RoadWthrInfoService/getCctvStnRoadWthr?eqmtId= : CCTV 하나씩, 위경도 없음
//      → CCTV 목록(data/road-cctv.json → roadwx/stations.js)이 있어야 함. 응답 칸: baseDate, baseTime, weatherNm (문서)
//      표준노드링크: getStdNodeLinkRoadWw?stdLinkId= → baseDate, baseTime, weatherNm, cctvId, cctvNm (API허브 문서의 같은 이름 — 공공데이터포털 경로는 확인 필요)
import { nearest, alongSegment, parsePair, parseLat, parseLon, cell, distKm } from "./geo.js";
import { kstIso, num } from "./dgk.js";

export const SOURCE = "kma-cctv-roadwx";
export const SOURCE_KO = "기상청 CCTV 도로날씨";
export const RADIUS_DEFAULT = 20, RADIUS_MAX = 50, ROUTE_BUFFER_KM = 3, ROUTE_MAX_KM = 700; // 한국 안 가장 긴 길(제주–강원 북부)도 들어가게
export const POINT_MAX = 12, ROUTE_POINT_MAX = 30, DGK_CALLS_MAX = 12; // 공공데이터포털 길(B)은 지점마다 1번 호출 → 한 요청에 최대 12곳
export const TTL_MIN = 10;

/** WH_CD(종합)·FOG_CD·RN_CD·SN_CD: 00 맑음, 11~13 안개 약·중·강, 21~23 비, 31~33 눈 (API허브 문서) */
export function codeInfo(code) {
  const c = String(code ?? "").trim().padStart(2, "0");
  if (c === "00") return { kind: "clear", level: 0, code: c };
  const m = c.match(/^([123])([123])$/);
  if (!m) return null;
  return { kind: { 1: "fog", 2: "rain", 3: "snow" }[m[1]], level: +m[2], code: c };
}

/** weatherNm 글자(예: 맑음·안개·비·눈, 「약한 눈」 등) → {kind, level|null}. 정확한 글자 목록은 확인 필요 */
export function nameInfo(name) {
  const s = String(name ?? "").replace(/\s+/g, "");
  if (!s) return null;
  const level = /강|많|폭/.test(s) ? 3 : /중|보통/.test(s) ? 2 : /약|적|조금/.test(s) ? 1 : null;
  if (/결빙|빙판|얼음|블랙아이스/.test(s)) return { kind: "ice", level };
  if (/눈|진눈깨비|적설|snow/i.test(s)) return { kind: "snow", level };
  if (/비|강우|rain/i.test(s)) return { kind: "rain", level };
  if (/안개|fog/i.test(s)) return { kind: "fog", level };
  if (/맑|양호|없음|clear/i.test(s)) return { kind: "clear", level: 0 };
  return { kind: "other", level: null };
}

/** 위험하게 보이는 순서(표시 순서용, 판정 아님): 결빙 > 눈 > 안개 > 비 */
const RANK = { ice: 4, snow: 3, fog: 2, rain: 1 };
export const isHazard = (kind) => !!RANK[kind];

/** API허브 cctv_ana_info.php 글자(CSV 또는 칸 맞춤) → CCTV별 가장 최근 한 줄 [{id,name,lat,lon,ht,time,wh,fog,rn,sn}] */
export function parseHubCctv(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const DEF = ["TM", "EQP_ID", "STN_NM", "LAT", "LON", "HT", "WH_CD", "FOG_CD", "RN_CD", "SN_CD"];
  let cols = DEF;
  const by = new Map();
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      const h = line.replace(/^#+/, "").split(/[,\s]+/).filter(Boolean).map((x) => x.toUpperCase());
      if (h.includes("EQP_ID") && h.includes("LAT")) cols = h; // 머리줄이 있으면 그 순서로
      continue;
    }
    const f = line.includes(",") ? line.split(",").map((x) => x.trim()) : line.split(/\s+/);
    if (f.length < 7) continue;
    const g = (k) => { const i = cols.indexOf(k); return i >= 0 ? f[i] : undefined; };
    const id = String(g("EQP_ID") ?? "").trim();
    const time = kstIso(g("TM"));
    const lat = parseLat(g("LAT")), lon = parseLon(g("LON"));
    if (!id || !time || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const row = { id, name: String(g("STN_NM") ?? "").trim() || id, lat, lon, ht: num(g("HT"), [-9, -99, -999]), time, wh: g("WH_CD") ?? null, fog: g("FOG_CD") ?? null, rn: g("RN_CD") ?? null, sn: g("SN_CD") ?? null };
    const old = by.get(id);
    if (!old || old.time < row.time) by.set(id, row);
  }
  return [...by.values()];
}

/** 공공데이터포털 getCctvStnRoadWthr / getStdNodeLinkRoadWw 항목들 → 가장 최근 하나 {time, text, code, cctvId, cctvNm} | null */
export function parseDgkItems(items) {
  let best = null;
  for (const it of items || []) {
    if (!it) continue;
    const time = kstIso(it.baseDate, it.baseTime);
    if (!time) continue;
    // 코드 칸 이름은 확인 필요 — 문서에는 weatherNm 만 있다. 혹시 오면 읽는다.
    const code = it.whCd ?? it.wthrCd ?? it.weatherCd ?? it.WH_CD ?? null;
    const row = { time, text: it.weatherNm != null ? String(it.weatherNm).trim() : null, code: code != null ? String(code) : null, cctvId: it.cctvId ?? null, cctvNm: it.cctvNm ?? null };
    if (!best || best.time < row.time) best = row;
  }
  return best;
}

/** 화면·다른 앱에 주는 지점 한 칸 */
export function shapePoint(st, obs, nowMs = Date.now()) {
  // 종합 코드(WH_CD)가 맑음이어도 개별 코드에 눈이 있으면 눈을 앞에(가장 센 것)
  let info = null;
  if (obs.wh != null || obs.sn != null || obs.fog != null || obs.rn != null) {
    const cand = [obs.wh, obs.sn, obs.fog, obs.rn].map(codeInfo).filter(Boolean);
    info = cand.filter((c) => isHazard(c.kind)).sort((a, b) => RANK[b.kind] - RANK[a.kind] || b.level - a.level)[0] || cand[0] || null;
  } else if (obs.code != null) info = codeInfo(obs.code);
  const byName = obs.text ? nameInfo(obs.text) : null;
  if (byName && (!info || (isHazard(byName.kind) && (!isHazard(info.kind) || RANK[byName.kind] > RANK[info.kind])))) info = { ...byName, code: info?.code ?? null };
  const kind = info?.kind ?? null;
  const t = Date.parse(obs.time);
  return {
    id: st.id, name: st.name || obs.cctvNm || st.id, road: st.road ?? null,
    lat: st.lat, lon: st.lon,
    ...(st.dist_km != null ? { dist_km: st.dist_km } : {}),
    ...(st.off_km != null ? { off_km: st.off_km, along_km: st.along_km } : {}),
    time: obs.time, age_min: Number.isFinite(t) ? Math.round((nowMs - t) / 6e4) : null,
    wx: { kind, level: info?.level ?? null, code: info?.code ?? null, text: obs.text ?? null },
    surface: kind === "ice" ? "ice" : null, // 노면 상태 칸 — 이 서비스에는 없음(결빙 글자가 올 때만)
    hazard: isHazard(kind) ? kind : null,
  };
}

/** 가는 길: 위험 지점은 모두 남기고, 나머지는 길 전체에 고르게 max 까지 */
export function pickRoute(points, max = ROUTE_POINT_MAX) {
  if (points.length <= max) return points;
  const haz = points.filter((p) => p.hazard), rest = points.filter((p) => !p.hazard);
  const room = Math.max(0, max - haz.length), keep = [];
  for (let i = 0; i < room; i++) keep.push(rest[Math.floor((i * rest.length) / room)]);
  return [...haz, ...keep].sort((a, b) => (a.along_km ?? 0) - (b.along_km ?? 0));
}

/** 요청 읽기 → {mode:'point', lat, lon, radiusKm} | {mode:'route', from, to, km} | {mode:'link', link} | {error} */
export function parseQuery(sp) {
  const g = (k) => (sp && typeof sp.get === "function" ? sp.get(k) : sp?.[k]) ?? null;
  const link = g("link");
  if (link != null) return /^\d{6,12}$/.test(link) ? { mode: "link", link } : { error: "bad_link" };
  if (g("from") != null || g("to") != null) {
    const a = parsePair(g("from")), b = parsePair(g("to"));
    if (!a || !b) return { error: "bad_route" };
    const from = { lat: cell(a.lat), lon: cell(a.lon) }, to = { lat: cell(b.lat), lon: cell(b.lon) };
    const km = distKm(from.lat, from.lon, to.lat, to.lon);
    if (km > ROUTE_MAX_KM) return { error: "route_too_long" };
    return { mode: "route", from, to, km: Math.round(km) };
  }
  const lat = parseLat(g("lat")), lon = parseLon(g("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { error: "bad_latlon" };
  let r = Number(g("radius_km") ?? RADIUS_DEFAULT);
  if (!Number.isFinite(r) || r <= 0) r = RADIUS_DEFAULT;
  return { mode: "point", lat: cell(lat), lon: cell(lon), radiusKm: Math.min(RADIUS_MAX, r) };
}

/** 고를 CCTV 목록(위치만 있는 목록 → 요청 모양에 맞게) */
export function selectStations(stations, q) {
  if (q.mode === "point") return nearest(stations, q.lat, q.lon, { radiusKm: q.radiusKm, max: POINT_MAX });
  if (q.mode === "route") {
    // 출발·도착 근처(반경 안)도 함께 — 직선에서 조금 벗어난 출발지·목적지 주변
    const along = alongSegment(stations, q.from, q.to, { bufferKm: ROUTE_BUFFER_KM, max: 10000 });
    return along;
  }
  return [];
}

export const NOTE_KO = "기상청 CCTV 영상 분석 날씨(고속도로). 노면 결빙 여부는 이 자료에 없음 — 야간에는 판독 정확도가 낮음.";

/** 최종 응답 */
export function buildResult(q, shaped, { via, nowMs = Date.now() } = {}) {
  let points = shaped;
  if (q.mode === "point") points = shaped.slice().sort((a, b) => (a.dist_km ?? 0) - (b.dist_km ?? 0));
  if (q.mode === "route") points = pickRoute(shaped.slice().sort((a, b) => (a.along_km ?? 0) - (b.along_km ?? 0)));
  const hazards = points.filter((p) => p.hazard).sort((a, b) => RANK[b.hazard] - RANK[a.hazard] || (b.wx.level ?? 0) - (a.wx.level ?? 0));
  return {
    ok: true, mode: q.mode, source: SOURCE, source_ko: SOURCE_KO, via,
    ...(q.mode === "point" ? { center: { lat: q.lat, lon: q.lon }, radius_km: q.radiusKm } : {}),
    ...(q.mode === "route" ? { from: q.from, to: q.to, route_km: q.km, buffer_km: ROUTE_BUFFER_KM } : {}),
    fetched_at: new Date(nowMs).toISOString(),
    points, hazards: hazards.map((p) => p.id), note: NOTE_KO,
  };
}

/** 미승인 등 실패 응답 (모양은 같게: points:null) */
export function failResult(q, error, extra = {}) {
  return { ok: false, mode: q?.mode ?? null, source: SOURCE, source_ko: SOURCE_KO, points: null, hazards: [], error, ...extra };
}

/** CCTV 목록 CSV(API허브 cctv_ana_info.php 결과 또는 「CCTV 및 노드링크 정보」 표를 CSV로) → [{id,name,lat,lon,road}] — tools/build-road-cctv.mjs 용 */
export function stationsFromCsv(text) {
  const rows = parseHubCctv(text);
  if (rows.length) return rows.map(({ id, name, lat, lon }) => ({ id, name, lat: +lat.toFixed(5), lon: +lon.toFixed(5), road: null })).sort((a, b) => (a.id < b.id ? -1 : 1));
  // 머리줄이 EQP_ID/LAT 가 아닌 일반 CSV: id,name,lat,lon[,road]
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const f = line.split(",").map((x) => x.trim());
    if (f.length < 4) continue;
    const lat = parseLat(f[2]), lon = parseLon(f[3]);
    if (!f[0] || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({ id: f[0], name: f[1] || f[0], lat: +lat.toFixed(5), lon: +lon.toFixed(5), road: f[4] || null });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1));
}
