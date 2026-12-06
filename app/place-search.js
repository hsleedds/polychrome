/* 장소 검색 — 드론 화면 「어디서 날리나요」 등에서 씀. (HS 12-07: 카카오·MapTiler 유료 → 무료 방식으로)
 * 순서: ① 우리 자료 — 한국 시·군·구 목록(즉시) + data/landmarks.json
 *       ② 한국 OSM 색인(app/places-index.js, 정적 조각·jsDelivr, 0원)
 *       ③ 도로명·지번 주소(정부 도로명주소 API, 서버 함수 juso — 깃발 juso 켜졌고 검색어가 주소처럼 보일 때만)
 *       ④ Open-Meteo 지오코딩(세계 도시·마을, viaOm → 서버 공용 캐시) — 한국에서 같은 이름·주소를 못 찾았을 때만
 * 지도 링크 붙여넣기는 app/map-link.js(화면에서 먼저 확인). 검색어·위치는 서버에 저장하지 않는다.
 * Nominatim은 개발용 정책(1초 1회)이라 손님 경로에서 뺌 — 깃발 nominatim_dev(기본 꺼짐)일 때만.
 * 카카오 서버 함수 places 는 저장소에만 남기고 쓰지 않는다. */
import { searchRegions } from "./data/regions-kr.js";
import { geocode, tfetch, flag } from "./data.js";
import { SB_URL, SB_KEY } from "./config.js";
import { searchOsm, fold } from "./places-index.js";

/* 하루 검색 상한 — HS 12-06 「건당 비용이 드는 기능은 무료 무제한 금지」.
 * 정적 OSM 색인·우리 자료는 검색마다 드는 돈이 없으므로 상한 없음.
 * Open-Meteo 지명 검색만 (서버 캐시를 거쳐도 상용 요금이 호출 수에 걸리므로) 기기당 하루 100회, 같은 글자 재검색·관리자는 안 셈. */
export const SEARCH_DAILY_MAX = 100;
const QKEY = "pc:placeq:v1";
const today = () => new Date().toISOString().slice(0, 10);
export function searchQuota(now = new Date()) {
  let o = null; try { o = JSON.parse(localStorage.getItem(QKEY) || "null"); } catch { /* */ }
  const d = now.toISOString().slice(0, 10);
  const used = o && o.d === d ? +o.n || 0 : 0;
  return { used, left: Math.max(0, SEARCH_DAILY_MAX - used), max: SEARCH_DAILY_MAX };
}
function spendQuota() {
  const q = searchQuota();
  try { localStorage.setItem(QKEY, JSON.stringify({ d: today(), n: q.used + 1 })); } catch { /* */ }
}

/** Nominatim jsonv2 결과 → 공통 모양 (순수 함수, 테스트용) */
export function shapeNominatim(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map((x) => {
    const lat = parseFloat(x.lat), lon = parseFloat(x.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const parts = String(x.display_name || "").split(",").map((s) => s.trim()).filter(Boolean);
    const name = x.name || parts[0] || "";
    const sub = parts.filter((p) => p !== name && !/^\d{5}$/.test(p)).slice(0, 3).join(", ");
    const cc = String(x.address?.country_code || "").toUpperCase();
    return { id: "n-" + (x.osm_type || "") + (x.osm_id || `${lat},${lon}`), name, sub, lat, lon, country: cc, kind: "poi", src: "nominatim" };
  }).filter((x) => x && x.name);
}

/** 같은 자리(약 300 m 안)·같은 이름은 하나만 남김 — 앞쪽 우선 */
export function dedupePlaces(list) {
  const out = [];
  for (const p of list) {
    if (out.some((o) => Math.abs(o.lat - p.lat) < 0.003 && Math.abs(o.lon - p.lon) < 0.003)) continue;
    if (out.some((o) => o.name === p.name && Math.abs(o.lat - p.lat) < 0.05 && Math.abs(o.lon - p.lon) < 0.05)) continue;
    out.push(p);
  }
  return out;
}

/* ---------- ① 우리 자료 ---------- */
/** 즉시 결과(한국 시·군·구) */
export function localPlaces(q, lang) {
  return searchRegions(q, 6).map((r) => ({ id: r.id, name: lang !== "ko" ? r.name_en : r.name_ko, sub: lang !== "ko" ? "Korea" : "대한민국", lat: r.lat, lon: r.lon, country: "KR", tz: r.tz, kind: "region", src: "own", short: r.short_ko }));
}
let lmP = null;
function loadLandmarks() {
  if (!lmP) lmP = fetch("data/landmarks.json").then((r) => (r.ok ? r.json() : null)).then((j) => (Array.isArray(j?.landmarks) ? j.landmarks : []))
    .catch(() => { lmP = null; return []; });
  return lmP;
}
/** data/landmarks.json 이름·별칭 검색 (순수 함수) */
export function matchLandmarks(lib, q, lang, label = () => (lang === "ko" ? "랜드마크" : "Landmark")) {
  const n = fold(q).replace(/\s+/g, "");
  if (!n) return [];
  return (lib || []).filter((x) => [x.name?.ko, x.name?.en, ...(x.aliases || [])].some((s) => s && fold(s).replace(/\s+/g, "").includes(n)))
    .map((x) => ({ id: "lm-" + x.id, name: lang === "ko" ? x.name.ko : x.name.en || x.name.ko, sub: label("landmark"), lat: x.lat, lon: x.lon, country: "KR", tz: x.tz || "Asia/Seoul", kind: "landmark", src: "own", alias: x.aliases || [], nko: x.name?.ko, nen: x.name?.en }));
}

/* ---------- ③ Open-Meteo 지명 · (개발용) Nominatim ---------- */
const geoMem = new Map(), poiMem = new Map();
async function cities(q, lang, unlimited) {
  const k = lang + ":" + q;
  if (geoMem.has(k)) return { list: geoMem.get(k), limited: false };
  if (!unlimited && searchQuota().left <= 0) return { list: [], limited: true };
  if (!unlimited) spendQuota();
  const g = await geocode(q, lang).catch(() => []);
  const list = g.map((x) => ({ id: x.id, name: lang !== "ko" ? x.name_en : x.name_ko, sub: lang !== "ko" ? x.sub_en : x.sub_ko, lat: x.lat, lon: x.lon, country: x.country, tz: x.tz, kind: "city", src: "openmeteo" }));
  geoMem.set(k, list);
  return { list, limited: false };
}
async function nominatimDev(q, lang) {
  const k = lang + ":" + q;
  if (poiMem.has(k)) return poiMem.get(k);
  const u = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&addressdetails=1&limit=8&accept-language=${lang === "ko" ? "ko,en" : lang + ",en"}`;
  let v = [];
  try { const r = await tfetch(u, { headers: { Accept: "application/json" } }, 9000); if (r.ok) v = shapeNominatim(await r.json()); } catch { /* 없음 */ }
  poiMem.set(k, v);
  return v;
}

/* ---------- ③ 주소 (juso) ---------- */
/** 주소처럼 보이나: 한글 + 「…로/길 숫자」 또는 「…동/리/가 숫자(-숫자)」 */
export function looksLikeAddress(q) {
  const s = String(q || "").trim();
  return /[가-힣]/.test(s) && /[가-힣\d](로|길)\s*\d+|[가-힣](동|리|가)\s*(산\s*)?\d+(-\d+)?(\s|$)/.test(s);
}
/** juso 함수 응답 → 공통 모양 (순수 함수) */
export function shapeJuso(j, label = (g) => g) {
  return (Array.isArray(j?.results) ? j.results : []).filter((x) => Number.isFinite(x?.lat) && Number.isFinite(x?.lon) && x.road)
    .map((x) => ({ id: `a-${x.lat},${x.lon}`, name: x.bd || x.road, sub: (x.bd ? x.road : x.jibun || "") || label("address"), lat: x.lat, lon: x.lon, country: "KR", tz: "Asia/Seoul", kind: "address", src: "juso" }));
}
const jusoMem = new Map();
async function addresses(q, label) {
  if (jusoMem.has(q)) return jusoMem.get(q);
  let v = [];
  try {
    const r = await tfetch(`${SB_URL}/functions/v1/juso?q=${encodeURIComponent(q)}`, { headers: { apikey: SB_KEY } }, 9000);
    if (r.ok) v = shapeJuso(await r.json(), label);
  } catch { /* 없음 */ }
  jusoMem.set(q, v);
  return v;
}

/** 이름이 검색어와 똑같은 결과가 있나(띄어쓰기·대소문자 무시, 시·군·구 끝 글자 무시) */
export function hasExact(list, q) {
  const n = fold(q).replace(/\s+/g, "");
  if (!n) return false;
  const eq = (s) => { const f = fold(s || "").replace(/\s+/g, ""); return f === n || f.replace(/(시|군|구)$/, "") === n; };
  return list.some((p) => p.tier === 0 || eq(p.name) || eq(p.short) || eq(p.nko) || eq(p.nen) || (p.alias || []).some(eq));
}

/** 원격 결과: 랜드마크 → OSM 색인 → (주소처럼 보이면) 도로명주소 → (한국에서 같은 이름·주소 없으면) Open-Meteo 지명 → (개발용 깃발) Nominatim
 *  opts.ref = 기준점 {lat,lon}(지금 지도·도시) — OSM 결과 순위에 씀. opts.label(g) = 종류 묶음 이름. */
export async function remotePlaces(q, lang, { unlimited = false, ref = null, label = (g) => g, local = [] } = {}) {
  const v = String(q || "").trim();
  const [lm, osm] = await Promise.all([
    loadLandmarks().then((lib) => matchLandmarks(lib, v, lang, label)).catch(() => []),
    searchOsm(v, { lang, ref, label }).catch(() => []),
  ]);
  const addr = flag("juso") && looksLikeAddress(v) ? await addresses(v, label).catch(() => []) : [];
  let cityList = [], limited = false;
  if (!addr.length && !hasExact([...local, ...lm, ...osm], v)) ({ list: cityList, limited } = await cities(v, lang, unlimited));
  const poi = flag("nominatim_dev") ? await nominatimDev(v, lang).catch(() => []) : [];
  return { list: [...lm, ...osm, ...addr, ...cityList, ...poi], limited };
}

/** 결과에 쓰인 바깥 출처 이름(우리 자료는 빼고) */
export function placeSources(list) {
  const S = { osm: "OpenStreetMap", juso: "행정안전부 도로명주소", openmeteo: "Open-Meteo Geocoding (GeoNames)", nominatim: "OSM Nominatim" };
  return [...new Set((list || []).map((p) => S[p.src]).filter(Boolean))].join(" · ");
}
export const usesOsm = (list) => (list || []).some((p) => p.src === "osm" || p.src === "nominatim");
