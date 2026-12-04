// 화산·지진 (SPEC 4.8) 순수 계산 — 거리, 목록 거르기, 경고 띠 규칙, 오래된 자료 표시. DOM·네트워크 없음.
// 지진은 예보가 불가능 → 「발생 정보」만 다룬다. 「안전」 판단 문구를 만들지 않는다.

export const H_MS = 36e5;
export const DAY_MS = 24 * H_MS;
/** 띠 규칙: 국내(KR 도시 300 km 안) M4+, 등록한 아무 도시 1000 km 안 M6+ (최근 24시간) */
export const BAND_RULES = Object.freeze([
  { id: "kr", minMag: 4, radiusKm: 300, krOnly: true },
  { id: "any", minMag: 6, radiusKm: 1000, krOnly: false },
]);
export const WORLD_MIN_MAG = 5;
/** 자료 신선도: 지진 목록은 30분, 화산 단계(실시간 읽기)는 24시간 넘으면 「오래된 자료」 */
export const QUAKE_STALE_MIN = 30;
export const VOLC_STALE_MIN = 24 * 60;
/** 링크만 두는 화산: 사람이 마지막 확인한 뒤 180일 넘으면 「확인 필요」 */
export const CHECK_STALE_DAYS = 180;

/** 두 점 사이 거리(km, 구면) */
export function distKm(aLat, aLon, bLat, bLon) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const num = (x) => (x == null || x === "" || !isFinite(+x) ? null : +x);

/** USGS GeoJSON 요약 피드 → 공통 형태 [{id, source, time(ms), lat, lon, depthKm, mag, place, url, tsunami}] */
export function normUsgs(geo) {
  const fs = Array.isArray(geo?.features) ? geo.features : [];
  const out = [];
  for (const f of fs) {
    const p = f?.properties || {}, c = f?.geometry?.coordinates || [];
    const time = num(p.time), lat = num(c[1]), lon = num(c[0]);
    if (time == null || lat == null || lon == null) continue;
    out.push({ id: "usgs:" + String(f.id || p.code || time), source: "usgs", time, lat, lon, depthKm: num(c[2]), mag: num(p.mag),
      place: p.place ?? null, url: typeof p.url === "string" && /^https:\/\//.test(p.url) ? p.url : null, tsunami: p.tsunami === 1, note: null });
  }
  return out;
}

/** quakes 서버 함수 응답 → 공통 형태 */
export function normServer(j) {
  const arr = Array.isArray(j?.items) ? j.items : [];
  const out = [];
  for (const q of arr) {
    const time = typeof q?.time === "string" ? Date.parse(q.time) : num(q?.time);
    const lat = num(q?.lat), lon = num(q?.lon);
    if (!isFinite(time) || lat == null || lon == null) continue;
    const source = q.source === "kma" ? "kma" : "usgs";
    out.push({ id: q.id ? String(q.id) : `${source}:${time}:${lat.toFixed(2)},${lon.toFixed(2)}`, source, time, lat, lon,
      depthKm: num(q.depthKm), mag: num(q.mag), place: q.place ?? null,
      url: typeof q.url === "string" && /^https?:\/\//.test(q.url) ? q.url : null,
      tsunami: q.tsunami === true ? true : q.tsunami === false ? false : null, note: q.note ?? null });
  }
  return out;
}

/** 여러 목록 합치기: 같은 id는 하나만, 최신순 */
export function mergeQuakes(...lists) {
  const m = new Map();
  for (const l of lists) for (const q of l || []) if (q && !m.has(q.id)) m.set(q.id, q);
  return [...m.values()].sort((a, b) => b.time - a.time);
}

/** 가장 가까운 도시 {city, km} (도시 없으면 null) */
export function nearestCity(q, cities) {
  let best = null;
  for (const c of cities || []) {
    if (!c || !isFinite(c.lat) || !isFinite(c.lon)) continue;
    const km = distKm(q.lat, q.lon, c.lat, c.lon);
    if (!best || km < best.km) best = { city: c, km };
  }
  return best;
}

/** 날씨 도시 + 오로라 도시, 좌표가 거의 같은 곳은 하나만 */
export function savedCities(state) {
  const out = [];
  for (const c of [...(state?.cities || []), ...(state?.auroraCities || [])]) {
    if (!c || !isFinite(c.lat) || !isFinite(c.lon)) continue;
    if (out.some((x) => Math.abs(x.lat - c.lat) < 0.01 && Math.abs(x.lon - c.lon) < 0.01)) continue;
    out.push(c);
  }
  return out;
}
export const isKrCity = (c) => String(c?.country || "").toUpperCase() === "KR";

/**
 * 목록 거르기.
 * @param {object[]} items 공통 형태(최신순)
 * @param {{period:"day"|"week", mode:"near"|"world", radiusKm:number, cities:object[], now:number}} o
 * @returns {{q:object, near:{city,km}|null}[]}
 */
export function filterQuakes(items, { period = "day", mode = "near", radiusKm = 300, cities = [], now = Date.now() } = {}) {
  const since = now - (period === "week" ? 7 : 1) * DAY_MS;
  const out = [];
  for (const q of items || []) {
    if (!(q.time >= since && q.time <= now + 5 * 6e4)) continue;
    const near = nearestCity(q, cities);
    if (mode === "world") { if ((q.mag ?? -Infinity) < WORLD_MIN_MAG) continue; }
    else if (!near || near.km > radiusKm) continue;
    out.push({ q, near });
  }
  return out;
}

/**
 * 경고 띠에 올릴 지진 (최근 24시간). 규칙 BAND_RULES.
 * @returns {{q, rule, city, km}[]} 규모 큰 순
 */
export function bandEvents(items, cities, now = Date.now()) {
  const since = now - DAY_MS, out = [];
  const kr = (cities || []).filter(isKrCity);
  for (const q of items || []) {
    if (!(q.time >= since) || q.mag == null) continue;
    for (const r of BAND_RULES) {
      if (q.mag < r.minMag) continue;
      const near = nearestCity(q, r.krOnly ? kr : cities);
      if (near && near.km <= r.radiusKm) { out.push({ q, rule: r.id, city: near.city, km: near.km }); break; }
    }
  }
  return out.sort((a, b) => b.q.mag - a.q.mag || b.q.time - a.q.time);
}

/** 받아 온 시각이 maxMin분보다 오래됐으면 true (시각 모르면 true) */
export function isStale(fetchedAt, now = Date.now(), maxMin = QUAKE_STALE_MIN) {
  const t = typeof fetchedAt === "string" ? Date.parse(fetchedAt) : fetchedAt;
  if (!isFinite(t)) return true;
  return now - t > maxMin * 6e4;
}

/** 사람이 확인한 날짜(YYYY-MM-DD)가 days일보다 오래됐으면 true */
export function checkStale(ymd, now = Date.now(), days = CHECK_STALE_DAYS) {
  const t = Date.parse(String(ymd || "") + "T00:00:00Z");
  if (!isFinite(t)) return true;
  return now - t > days * DAY_MS;
}

/** USGS HANS getMonitoredVolcanoes/getElevatedVolcanoes 응답 → Map(vnum → {level, color, sentAt(ms), url, name}) */
export function usgsVolcMap(arr) {
  const m = new Map();
  for (const r of Array.isArray(arr) ? arr : []) {
    if (!r || r.vnum == null) continue;
    const sent = num(r.sent_unixtime) != null ? num(r.sent_unixtime) * 1000 : Date.parse(String(r.sent_utc || "").replace(" ", "T") + "Z");
    const rec = { level: up(r.alert_level), color: up(r.color_code), sentAt: isFinite(sent) ? sent : null,
      url: typeof r.notice_url === "string" && /^https:\/\//.test(r.notice_url) ? r.notice_url : null, name: r.volcano_name || null };
    const k = String(r.vnum), prev = m.get(k);
    if (!prev || (rec.sentAt || 0) > (prev.sentAt || 0)) m.set(k, rec);
  }
  return m;
}
const ALERTS = ["NORMAL", "ADVISORY", "WATCH", "WARNING"], COLORS = ["GREEN", "YELLOW", "ORANGE", "RED"];
function up(s) { const v = String(s || "").trim().toUpperCase(); return ALERTS.includes(v) || COLORS.includes(v) || v === "UNASSIGNED" ? v : null; }

/**
 * 화산 한 곳의 표시 상태. 판정 문구 없음 — 공식 단계·발표 시각·신선도만.
 * @param {object} v data/volcanoes.json 항목
 * @param {Map|null} live usgsVolcMap 결과
 * @param {{fetchedAt?:number, checked?:string, now?:number}} o
 * @returns {{kind:"live"|"link", level?, color?, sentAt?, url?, stale:boolean}}
 */
export function volcanoStatus(v, live, { fetchedAt = null, checked = null, now = Date.now() } = {}) {
  if (v?.live === "usgs" && live && live.get(String(v.vnum))) {
    const r = live.get(String(v.vnum));
    return { kind: "live", level: r.level, color: r.color, sentAt: r.sentAt, url: r.url, stale: isStale(fetchedAt, now, VOLC_STALE_MIN) };
  }
  return { kind: "link", stale: checkStale(checked, now) };
}

/** 색 코드 → CSS 등급(0~3, 모르면 -1) */
export function colorRank(c) { return COLORS.indexOf(String(c || "").toUpperCase()); }

/** 화산을 도시와의 거리순으로 (가장 가까운 저장 도시 km 포함) */
export function volcanoesByDistance(vs, cities) {
  return (vs || []).map((v) => ({ v, near: nearestCity(v, cities) }))
    .sort((a, b) => (a.near?.km ?? Infinity) - (b.near?.km ?? Infinity));
}
