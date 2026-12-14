/* 한국 OSM 장소 색인 읽기 (HS 12-07: 카카오·MapTiler 유료 → OpenStreetMap 색인, 0원)
 * 색인은 GitHub Actions(places-index)가 매달 OSM 한국 자료를 잘라 정적 조각으로 만들어 places-data 가지에 올린다.
 * 폰은 jsDelivr(무료 CDN)에서 meta.json + 검색어 첫 글자의 조각 하나만 받는다. 서버·키·건당 비용 없음.
 * 조각 나누기 규칙은 tools/places/build_index.py 와 똑같아야 한다(test/fixtures/places-keys.json 으로 둘 다 검사).
 * 표시 의무(ODbL): 결과 옆에 「지도 © OpenStreetMap 기여자」. 우리 자료(data/landmarks.json 등)와 섞어 저장하지 않는다. */
export const INDEX_BASE = "https://cdn.jsdelivr.net/gh/hsleedds/polychrome@places-data/kr/";
export const OSM_COPYRIGHT = "https://www.openstreetmap.org/copyright";
const META_KEY = "pc:osmidx:meta", SHARD_PREFIX = "pc:osmidx:s:", LRU_KEY = "pc:osmidx:lru";
const META_FRESH_MS = 24 * 3600e3, RETRY_MS = 10 * 60e3, KEEP_SHARDS = 6;

/* 종류 코드 → 화면 묶음(i18n pl.k.<묶음>) */
export const KIND_GROUP = {
  ci: "town", tn: "town", vi: "town", hm: "town", sb: "town", qt: "town", nb: "town",
  is: "island", il: "island", pk: "peak", vo: "peak", rg: "peak", sd: "peak", ps: "pass",
  be: "beach", cp: "nature", cl: "nature", by: "nature", hs: "nature", rk: "nature", va: "nature",
  wf: "water", dm: "water", vp: "view", at: "view", mu: "view", tp: "view", zo: "view",
  cs: "camp", pi: "camp", hi: "heritage", pa: "park", nr: "park", ga: "park", go: "golf", ma: "park",
  tb: "temple", pw: "worship", lh: "tower", tw: "tower", ot: "tower", br: "bridge", pr: "bridge",
  ap: "airport", hp: "airport", st: "station", np: "np",
};

/* ---------- 순수 함수 ---------- */
const DOUBLE = { 1: 0, 4: 3, 8: 7, 10: 9, 13: 12 }; // ㄲ ㄸ ㅃ ㅆ ㅉ → ㄱ ㄷ ㅂ ㅅ ㅈ
const isSyl = (c) => c >= "가" && c <= "힣";
/** 비교용: NFC → 로마자 악센트 떼기 → 소문자 (한글 음절은 그대로) */
export function fold(s) {
  let out = "";
  for (const ch of String(s || "").normalize("NFC")) out += isSyl(ch) ? ch : ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
  return out.toLowerCase();
}
const p2 = (n) => String(n).padStart(2, "0");
/** 단어 → [0단계, 1단계, (2단계)] 조각 열쇠 */
export function keyLevels(token) {
  const w = fold(token).trim();
  if (!w) return [];
  const ch = w[0];
  if (isSyl(ch)) {
    const i = ch.codePointAt(0) - 0xac00;
    let cho = Math.floor(i / 588); const jung = Math.floor((i % 588) / 28);
    cho = DOUBLE[cho] ?? cho;
    return [`ko/c${p2(cho)}`, `ko/c${p2(cho)}-${p2(jung)}`, `ko/s${ch.codePointAt(0).toString(16).padStart(4, "0")}`];
  }
  if (ch >= "a" && ch <= "z") {
    const n = w.length > 1 && /^[a-z0-9]$/.test(w[1]) ? w[1] : "_";
    return [`en/${ch}`, `en/${ch}${n}`];
  }
  return ["x/x"];
}
/** 검색어 → 받을 조각 열쇠 하나(없으면 null). 가장 잘게 쪼갠 것부터 meta.shards 에서 찾는다. */
export function shardKeyFor(q, shards) {
  const first = String(q || "").trim().split(/\s+/)[0];
  for (const k of keyLevels(first).reverse()) if (shards && Object.prototype.hasOwnProperty.call(shards, k)) return k;
  return null;
}
const squash = (s) => fold(s).replace(/[\s·,/\-()'"]+/g, "");
const words = (s) => fold(s).split(/[\s·,/\-]+/).filter(Boolean);
/* 골프장 이름(HS 12-14): 「남서울CC」「남서울 골프장」「남서울컨트리클럽」이 서로 찾히도록 골프 꼬리말을 떼고 비교 */
const GOLF_WORDS = ["컨트리클럽", "골프앤리조트", "골프앤드리조트", "골프리조트", "골프클럽", "골프코스", "골프링크스", "골프장", "컨트리", "골프", "클럽", "리조트",
  "countryclub", "golfandresort", "golfresort", "golfclub", "golfcourse", "golflinks", "golf", "country", "club", "resort"];
const GOLF_HINT = /골프|컨트리|cc$|gc$|golf|countryclub/;
/** 납작하게 만든 이름에서 골프 꼬리말을 뺀 알맹이 (예: 「남서울c.c」→「남서울」) */
export function golfCore(sq) {
  let s = String(sq || "").replace(/[.&＆]/g, "");
  for (const w of GOLF_WORDS) s = s.split(w).join("");
  return s.replace(/(cc|gc)$/, "");
}
/** 검색어에 골프장 뜻 말이 있는지 */
export const golfQuery = (q) => GOLF_HINT.test(squash(q).replace(/[.]/g, ""));
const tierOf = (s, nq, nm) => (s === nq ? 0 : s.startsWith(nq) ? 1 : nm && words(nm).some((w) => squash(w).startsWith(nq)) ? 2 : s.includes(nq) ? 3 : -1);
/** 일치 단계: 0 같음 · 1 앞부분 · 2 단어 앞부분 · 3 포함 · -1 없음 */
const ADMIN_KINDS = new Set(["ci"]);
const ADMIN_TAIL = /(특별자치시|특별자치도|광역시|특별시|시|도)$/;
export function matchTier(row, q) {
  const nq = squash(q);
  if (!nq) return -1;
  const golf = row[4] === "go", qc = golf ? golfCore(nq) : "";
  let best = -1;
  for (const nm of [row[0], row[1]]) {
    if (!nm) continue;
    const s = squash(nm);
    let t = tierOf(s, nq, nm);
    // 골프 꼬리말을 뗀 일치: 검색어에 골프 말이 없으면 「같음」까지는 아님(「제주」→ 제주시가 제주CC보다 위, 12-15)
    if (golf && qc) { let g = tierOf(golfCore(s), qc, null); if (g === 0 && !golfQuery(q)) g = 1; if (g >= 0 && (t < 0 || g < t)) t = g; }
    // 도시: 「부산」=「부산광역시」, 「제주」=「제주특별자치도」처럼 행정 꼬리말만 다르면 같은 이름(12-15)
    if (t !== 0 && ADMIN_KINDS.has(row[4]) && s.replace(ADMIN_TAIL, "") === nq) t = 0;
    if (t >= 0 && (best < 0 || t < best)) best = t;
  }
  return best;
}
export function distKm(a, b, c, d) {
  const R = 6371, r = Math.PI / 180, x = Math.sin(((c - a) * r) / 2), y = Math.sin(((d - b) * r) / 2);
  return 2 * R * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y));
}
/** 순위: 일치 단계 먼저(같음 > 앞부분 > 단어 앞 > 포함), 같은 단계 안에서는 중요도와 기준점(지도·도시)까지 거리 */
export function rankPlaces(rows, q, ref = null, limit = 8) {
  const out = [], gq = golfQuery(q);
  for (const row of rows || []) {
    const tier = matchTier(row, q);
    if (tier < 0) continue;
    const d = ref && Number.isFinite(ref.lat) && Number.isFinite(ref.lon) ? distKm(ref.lat, ref.lon, row[2], row[3]) : null;
    const score = -(row[6] || 0) * 5 + (d == null ? 0 : Math.min(30, Math.log2(1 + d) * 3)) - (gq && row[4] === "go" ? 40 : 0);
    out.push({ row, tier, score, d });
  }
  return out.sort((a, b) => a.tier - b.tier || a.score - b.score).slice(0, limit);
}

/* ---------- 받기·캐시 ---------- */
let fetchImpl = (u) => fetch(u);
let meta = null, metaP = null, failedAt = 0;
const mem = new Map();
const ls = () => (typeof localStorage !== "undefined" ? localStorage : null);
const lsGet = (k) => { try { return JSON.parse(ls()?.getItem(k) || "null"); } catch { return null; } };
const lsSet = (k, v) => { try { ls()?.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const lsDel = (k) => { try { ls()?.removeItem(k); } catch { /* */ } };
/** 시험용: 받기 함수 바꾸기·상태 지우기 */
export function _setFetch(fn) { fetchImpl = fn || ((u) => fetch(u)); meta = null; metaP = null; failedAt = 0; mem.clear(); }

async function getJson(u) {
  const r = await fetchImpl(u);
  if (!r || !r.ok) throw new Error("osmidx " + (r ? r.status : "?"));
  return r.json();
}
/** meta.json — 하루 동안 기기에 보관. 아직 색인이 없거나(첫 실행 전) 받기 실패면 null → 다른 검색으로 넘어감 */
export async function loadMeta(now = Date.now()) {
  if (meta && now - meta._t < META_FRESH_MS) return meta;
  const saved = lsGet(META_KEY);
  if (saved?.m?.shards && now - saved.t < META_FRESH_MS) { meta = { ...saved.m, _t: saved.t }; return meta; }
  if (failedAt && now - failedAt < RETRY_MS) return saved?.m?.shards ? saved.m : null;
  if (!metaP) metaP = getJson(INDEX_BASE + "meta.json").then((m) => {
    if (!m || typeof m !== "object" || !m.shards) throw new Error("osmidx meta");
    meta = { ...m, _t: now }; failedAt = 0; lsSet(META_KEY, { t: now, m });
    return meta;
  }).catch(() => { failedAt = now; return saved?.m?.shards ? saved.m : null; }).finally(() => { metaP = null; });
  return metaP;
}
async function loadShard(key, v) {
  const mk = v + ":" + key;
  if (mem.has(mk)) return mem.get(mk);
  const sk = SHARD_PREFIX + key, s = lsGet(sk);
  if (s && s.v === v && Array.isArray(s.rows)) { mem.set(mk, s.rows); return s.rows; }
  const rows = await getJson(INDEX_BASE + key + ".json");
  if (!Array.isArray(rows)) throw new Error("osmidx shard");
  mem.set(mk, rows);
  // 기기 보관은 최근 조각 몇 개만(localStorage 용량)
  let lru = (lsGet(LRU_KEY) || []).filter((k) => k !== key);
  lru.unshift(key);
  for (const old of lru.slice(KEEP_SHARDS)) lsDel(SHARD_PREFIX + old);
  lru = lru.slice(0, KEEP_SHARDS);
  if (lsSet(sk, { v, rows })) lsSet(LRU_KEY, lru);
  return rows;
}

/** 색인 검색 → 공통 모양 [{id,name,sub,lat,lon,country,tz,kind,src:"osm",tier,ele,k}]. 어떤 실패도 [] (조용히 다음 검색으로) */
export async function searchOsm(q, { lang = "ko", ref = null, limit = 8, label = (g) => g } = {}) {
  const v = String(q || "").trim();
  if (v.length < 1) return [];
  try {
    const m = await loadMeta();
    if (!m) return [];
    const key = shardKeyFor(v, m.shards);
    if (!key) return [];
    const rows = await loadShard(key, String(m.v));
    return rankPlaces(rows, v, ref, limit).map(({ row, tier }) => {
      const [ko, en, lat, lon, k, ele] = row;
      const g = KIND_GROUP[k] || "view";
      return {
        id: `o-${lat},${lon}`, name: lang === "ko" ? ko : en || ko, nko: ko, nen: en || ko, sub: label(g) + (ele != null ? ` · ${ele} m` : ""),
        lat, lon, country: "KR", tz: "Asia/Seoul", kind: "osm", src: "osm", tier, ele, k,
      };
    });
  } catch { return []; }
}
