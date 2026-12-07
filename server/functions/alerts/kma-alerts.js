// ⚠ 복사본 — 원본: server/functions/_shared/kma-alerts.js (고친 뒤 node tools/sync-shared.mjs)
// 기상청 기상특보 · 태풍 · 예보구역 순수 로직 — Deno·Node 공용, 네트워크·Deno API 없음.
// 원본은 이 파일 하나(server/functions/_shared/kma-alerts.js). 함수 폴더(alerts)에는 tools/sync-shared.mjs 가 복사한다.
// 테스트: test/alerts.test.mjs (응답 예시는 test/fixtures/kma-alerts/ — 문서의 필드 이름으로 만든 것, 실제 응답과 대조 「확인 필요」)
//
// 원칙(SPEC §11 A): 기관 값은 출처와 함께 그대로. 여기서는 「어느 특보가 이 지점에 해당하는지」 이름으로 짝만 짓고,
// 우리 판정(위험도·경고)은 만들지 않는다. 짝을 확실히 못 지으면 match:'province'(같은 시·도 일부)로 솔직하게 돌려준다.
//
// 서비스(공공데이터포털, 같은 serviceKey = Secret KMA_KEY):
//  ① 기상청_기상특보 조회서비스  https://apis.data.go.kr/1360000/WthrWrnInfoService/
//     getPwnStatus — 특보 발효 현황. 확인 필요: 필드 tmFc(발표 YYYYMMDDHHmm) · tmEf(발효 시각) · tmSeq · t6(발효 현황 글) · t7(예비특보 글) · other
//       t6 글 모양(확인 필요): "o 건조경보 : 강원도(강릉시평지, 동해시평지)\r\no 강풍주의보 : 울릉도.독도, 경상북도(포항, 경주)"
//  ② 기상청_태풍정보 조회서비스  https://apis.data.go.kr/1360000/TyphoonInfoService/
//     getTyphoonInfo(fromTmFc, toTmFc YYYYMMDD) — 태풍 정보(발표마다 한 줄). 확인 필요: typSeq · typName · typEn · tmFc · typTm · typLat · typLon ·
//       typPs(hPa) · typWs(m/s) · typ15(강풍 반경 km) · typDir · typSp · rem/other
//     getTyphoonFcst(tmFc, typSeq) — 예상 진로(시각마다 한 줄). 확인 필요: 같은 typLat/typLon/typTm 이름이거나 fcLat/fcLon/fcTm 일 수 있음 →
//       아래 pick() 이 여러 이름을 차례로 본다. 70% 확률 반경은 rad/radPr/typRad 중 하나(확인 필요).
//  ③ 기상청_예보구역정보 조회서비스  https://apis.data.go.kr/1360000/FcstZoneInfoService/getFcstZoneCd
//     확인 필요: regId · regSp(구역 종류) · regName · regEn · tmSt · tmEd. 좌표는 주지 않음 → 이름으로 맞춤.

export const WRN_BASE = "https://apis.data.go.kr/1360000/WthrWrnInfoService/";
export const TYP_BASE = "https://apis.data.go.kr/1360000/TyphoonInfoService/";
export const ZONE_BASE = "https://apis.data.go.kr/1360000/FcstZoneInfoService/";

const enc = encodeURIComponent;
const common = (key, rows = 100, page = 1) => `serviceKey=${enc(key)}&pageNo=${page}&numOfRows=${rows}&dataType=JSON`;

/** KST 날짜 YYYYMMDD (msAgo 만큼 앞) */
export function kstYmd(now = new Date(), msAgo = 0) {
  return new Date(now.getTime() + 9 * 3600e3 - msAgo).toISOString().slice(0, 10).replace(/-/g, "");
}
export const pwnStatusUrl = (key) => `${WRN_BASE}getPwnStatus?${common(key, 10)}`;
export const typInfoUrl = (key, from, to) => `${TYP_BASE}getTyphoonInfo?${common(key, 200)}&fromTmFc=${from}&toTmFc=${to}`;
export const typFcstUrl = (key, tmFc, typSeq) => `${TYP_BASE}getTyphoonFcst?${common(key, 100)}&tmFc=${tmFc}&typSeq=${enc(typSeq)}`;
export const fcstZoneUrl = (key, page = 1) => `${ZONE_BASE}getFcstZoneCd?${common(key, 1000, page)}`;

/** 공공데이터포털 응답 본문(문자열) → {items, total} | {error}
 *  error: not_approved(활용신청 전·키 오류 — 포털은 XML/텍스트 오류를 돌려줌) · no_data(03) · kma_<코드> · non_json */
export function dataGoItems(text) {
  const s = String(text ?? "");
  let j;
  try { j = JSON.parse(s); } catch {
    if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE ?KEY|UNREGISTERED|NOT_REGISTERED|SERVICE_ACCESS_DENIED|ACCESS DENIED|Unauthorized|등록되지 않은|LIMITED_NUMBER/i.test(s)) return { error: "not_approved" };
    return { error: "non_json" };
  }
  const code = j?.response?.header?.resultCode;
  if (code !== "00") {
    if (code === "03") return { items: [], total: 0 }; // 자료 없음 = 빈 목록(특보·태풍 없음)
    if (code === "20" || code === "30" || code === "31" || code === "32") return { error: "not_approved" };
    return { error: "kma_" + (code || "err") };
  }
  const it = j.response.body?.items?.item;
  const items = Array.isArray(it) ? it : it && typeof it === "object" ? [it] : [];
  return { items, total: +(j.response.body?.totalCount ?? items.length) || items.length };
}

/* ================= 지점 → 시·군·구 (예보구역 대신 쓰는 이름 짝) ================= */

/** 시·도 짧은 이름(앱 regions-kr 과 같음) → 특보 글에 나오는 이름들 */
export const PROVS = Object.freeze({
  서울: ["서울특별시", "서울"], 부산: ["부산광역시", "부산"], 대구: ["대구광역시", "대구"], 인천: ["인천광역시", "인천"],
  광주: ["광주광역시", "광주"], 대전: ["대전광역시", "대전"], 울산: ["울산광역시", "울산"], 세종: ["세종특별자치시", "세종"],
  경기: ["경기도", "경기"], 강원: ["강원특별자치도", "강원도", "강원"], 충북: ["충청북도", "충북"], 충남: ["충청남도", "충남"],
  전북: ["전북특별자치도", "전북자치도", "전라북도", "전북"], 전남: ["전라남도", "전남"], 경북: ["경상북도", "경북"], 경남: ["경상남도", "경남"],
  제주: ["제주특별자치도", "제주도", "제주"],
});
/** 이름 → 시·도 짧은 이름 (정확히 같을 때만) */
export function provOf(label) {
  const s = String(label || "").replace(/\s+/g, "");
  for (const [k, names] of Object.entries(PROVS)) if (names.includes(s)) return k;
  return null;
}
/** 시·도 밖에 따로 적히는 특보구역(확인 필요: 이름 표기 「울릉도.독도」·「울릉도·독도」 둘 다 받음) */
export const SPECIAL_AREAS = Object.freeze([
  { re: /울릉|독도/, prov: "경북", names: ["울릉군"] },
  { re: /서해5도|서해 5도/, prov: "인천", names: ["옹진군"] },
  { re: /흑산|홍도/, prov: "전남", names: ["신안군"] },
  { re: /거문도|초도/, prov: "전남", names: ["여수시"] },
  { re: /추자도/, prov: "제주", names: ["제주시"] },
]);
/** 서울 구 → 특보구역 권역 (확인 필요: 2026-06-01 특보구역 세분화 뒤 이름·묶음이 바뀌었을 수 있음 — tools/fetch-kma-zones.mjs 로 확인) */
export const SEOUL_GWON = Object.freeze({
  동남권: ["강남구", "서초구", "송파구", "강동구"],
  동북권: ["성동구", "광진구", "동대문구", "중랑구", "성북구", "강북구", "도봉구", "노원구"],
  서남권: ["양천구", "강서구", "구로구", "금천구", "영등포구", "동작구", "관악구"],
  서북권: ["은평구", "서대문구", "마포구", "종로구", "중구", "용산구"],
});

export function distKm(a1, o1, a2, o2) {
  const D = Math.PI / 180, dA = (a2 - a1) * D, dO = (o2 - o1) * D;
  const h = Math.sin(dA / 2) ** 2 + Math.cos(a1 * D) * Math.cos(a2 * D) * Math.sin(dO / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** 특보 범위(한국 주변) 상자 — 중기예보 inKorea 와 같음 */
export const inKoreaBox = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat >= 32 && lat <= 39.5 && lon >= 124 && lon <= 132;

/** 가장 가까운 시·군·구. zones = [{prov, name, lat, lon}] (data/kma-zones.json → kma-zones-data.js). 한국 밖이거나 60 km 넘게 떨어지면 null */
export function nearestZone(lat, lon, zones) {
  lat = +lat; lon = +lon;
  if (!inKoreaBox(lat, lon) || !Array.isArray(zones)) return null;
  let best = null, bd = Infinity;
  for (const z of zones) { const d = distKm(lat, lon, z.lat, z.lon); if (d < bd) { bd = d; best = z; } }
  if (!best || bd > 60) return null;
  return { prov: best.prov, name: best.name, distKm: Math.round(bd * 10) / 10, ...(best.warn ? { warn: best.warn } : {}) };
}

/* ================= 특보 현황 글 → 목록 ================= */

/** 특보 종류 이름 → 키 (화면 번역용. 원문 kind 는 그대로 함께 보냄) */
export const WARN_KINDS = Object.freeze({
  강풍: "wind", 호우: "rain", 한파: "cold", 건조: "dry", 폭풍해일: "surge", 풍랑: "wave", 태풍: "typhoon",
  대설: "snow", 황사: "dust", 폭염: "heat", 해일: "tsunami", 지진해일: "tsunami", 안개: "fog",
});
const LEVELS = { 주의보: "advisory", 경보: "warning", 예비특보: "preliminary", 예비: "preliminary" };

/** "경상북도(포항, 경주), 울릉도.독도" → [{label:'경상북도', subs:['포항','경주']}, {label:'울릉도.독도', subs:null}] (괄호 밖 쉼표로만 나눔) */
export function splitAreas(s) {
  const out = [], str = String(s || "");
  let depth = 0, cur = "";
  const push = () => {
    const t = cur.trim(); cur = "";
    if (!t) return;
    const m = t.match(/^([^()]+?)\s*\((.*)\)\s*$/);
    if (m) out.push({ label: m[1].trim(), subs: m[2].split(/[,，]/).map((x) => x.trim()).filter(Boolean) });
    else out.push({ label: t, subs: null });
  };
  for (const ch of str) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if ((ch === "," || ch === "，") && depth === 0) push(); else cur += ch;
  }
  push();
  return out;
}

/** 특보 글(t6 또는 t7) → [{kind, kindKey, level, levelKey, areas:[{label, subs}], text}]
 *  줄 모양: "o 강풍주의보 : …" (앞 기호 o·○·- 아무거나, 콜론 앞뒤 공백 상관없음). 알아보지 못한 줄은 건너뜀. */
export function parseWarnText(t, { preliminary = false } = {}) {
  const out = [];
  for (const raw of String(t || "").split(/\r?\n|<br\s*\/?>/i)) {
    const line = raw.replace(/^[\s\-o○●·•*]+/, "").trim();
    const m = line.match(/^(.+?)\s*[:：]\s*(.+)$/);
    if (!m) continue;
    let name = m[1].replace(/\s+/g, "");
    if (/없음/.test(m[2]) && !/[,(]/.test(m[2])) continue;
    let level = null;
    for (const lv of ["예비특보", "주의보", "경보"]) if (name.endsWith(lv)) { level = lv; name = name.slice(0, -lv.length); break; }
    if (!level && preliminary) level = "예비특보";
    if (!level) continue;
    // 예비특보 글: "강풍 예비특보" 또는 "(1) 강풍 예비특보 : …" — 앞 번호 지움
    name = name.replace(/^\(?\d+\)?\.?/, "");
    // 예비특보는 "때 : 구역" 두 칸(확인 필요) — 괄호 밖 마지막 콜론 뒤가 구역
    let rest = m[2], when = null;
    const c = lastTopColon(rest);
    if (c >= 0) { when = rest.slice(0, c).trim() || null; rest = rest.slice(c + 1); }
    out.push({ kind: name, kindKey: WARN_KINDS[name] || "other", level, levelKey: LEVELS[level] || "other", when, areas: splitAreas(rest), text: line });
  }
  return out;
}

function lastTopColon(s) {
  let depth = 0, at = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") depth++; else if (ch === ")") depth = Math.max(0, depth - 1);
    else if ((ch === ":" || ch === "：") && depth === 0) at = i;
  }
  return at;
}

/** "202612081000" → "2026-12-08T10:00:00+09:00" (모양이 아니면 null) */
export function kmaTimeIso(s) {
  const d = String(s ?? "").replace(/\D/g, "");
  if (d.length < 12) return null;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(8, 10)}:${d.slice(10, 12)}:00+09:00`;
}

/** getPwnStatus item → {issuedAt, effectiveAt, seq, active:[…], preliminary:[…], other} (확인 필요: 필드 이름) */
export function parsePwnStatus(item) {
  if (!item || typeof item !== "object") return null;
  return {
    issuedAt: kmaTimeIso(item.tmFc),
    effectiveAt: kmaTimeIso(item.tmEf),
    seq: item.tmSeq ?? null,
    active: parseWarnText(item.t6),
    preliminary: parseWarnText(item.t7, { preliminary: true }),
    other: item.other ? String(item.other).trim() || null : null,
  };
}

const bare = (n) => String(n || "").replace(/(특별자치시|특별자치도|광역시|특별시)$/, "").replace(/(시|군|구)$/, "");
/** 특보 구역 하나가 이 시·군·구에 해당하는지: 'area'(그 구역) · 'province'(같은 시·도의 다른 곳일 수 있음) · null */
export function matchArea(area, place) {
  if (!area || !place) return null;
  const lab = String(area.label || "").replace(/\s+/g, "");
  for (const sp of SPECIAL_AREAS) {
    if (sp.re.test(lab)) return sp.prov === place.prov && sp.names.includes(place.name) ? "area" : null;
  }
  const p = provOf(lab);
  if (p) {
    if (p !== place.prov) return null;
    if (!area.subs || !area.subs.length) return "area"; // 시·도 전체
    return area.subs.some((s) => subHits(s, place)) ? "area" : "province";
  }
  // 시·도 이름 없이 구역만 적힌 경우(예: "서울동남권", "부산서부")
  if (subHits(lab, place, true)) return "area";
  return null;
}
function subHits(sub, place, needProvPrefix = false) {
  const s = String(sub || "").replace(/\s+/g, "");
  if (!s) return false;
  if (place.prov === "서울") {
    for (const [g, gus] of Object.entries(SEOUL_GWON)) if (s.includes(g) && gus.includes(place.name)) return true;
    if (needProvPrefix) return false;
  }
  const b = bare(place.name);
  if (b.length < 1) return false;
  if (needProvPrefix) {
    // "부산서부" 같은 광역시 구역: 시·도 이름으로 시작하면 그 시·도의 일부 — 구 단위는 확실하지 않아 false(→ 위에서 province 처리 안 함)
    return false;
  }
  // 세종: 시 전체 하나
  if (place.prov === "세종") return /세종/.test(s);
  // 제주: 「제주도북부·남부·동부·서부·산지·추자도」(확인 필요) — 북부=제주시, 남부=서귀포시, 동부·서부·산지=둘 다
  if (place.prov === "제주") {
    if (/북부/.test(s)) return place.name === "제주시";
    if (/남부/.test(s)) return place.name === "서귀포시";
    if (/동부|서부|산지|제주도$/.test(s)) return true;
  }
  // "강릉시평지" ⊃ "강릉", "가평" = "가평" — 앞부분이 같아야 함(가운데 포함은 오탐: 예) "남해" ⊂ "동남해" 막기)
  return s.startsWith(b) || s.startsWith(place.name);
}
/** 시·도 이름 없이 그 시·도 일부만 적힌 경우(예: "부산서부", "서울동남권") → 시·도 짧은 이름 */
function provPrefix(lab) {
  for (const [k, names] of Object.entries(PROVS)) for (const n of names) if (n.length >= 2 && lab.startsWith(n) && lab !== n) return k;
  return null;
}

/** 현황(parsePwnStatus 결과) + 시·군·구 → 이 지점에 해당하는 특보들
 *  반환 [{kind, kindKey, level, levelKey, match:'area'|'province', areaText}] — match 가 province 면 「같은 시·도 일부 지역」 */
export function alertsForPlace(status, place) {
  if (!status || !place) return [];
  const out = [];
  const take = (list, prelim) => {
    for (const w of list || []) {
      let best = null, txt = null;
      for (const a of w.areas) {
        let m = matchArea(a, place);
        if (!m && !provOf(a.label) && provPrefix(String(a.label).replace(/\s+/g, "")) === place.prov) m = "province";
        if (m === "area" || (m === "province" && best !== "area")) { best = m; txt = a.subs ? `${a.label}(${a.subs.join(", ")})` : a.label; }
        if (best === "area") break;
      }
      if (best) out.push({ kind: w.kind, kindKey: w.kindKey, level: w.level, levelKey: w.levelKey, match: best, areaText: txt, preliminary: !!prelim, ...(w.when ? { when: w.when } : {}) });
    }
  };
  take(status.active, false);
  take(status.preliminary, true);
  // 해당 구역(area) 먼저, 경보 > 주의보 > 예비특보
  const rank = (x) => (x.match === "area" ? 0 : 10) + ({ warning: 0, advisory: 1, preliminary: 2 }[x.levelKey] ?? 3);
  return out.sort((a, b) => rank(a) - rank(b));
}

/* ================= 태풍 ================= */

const num = (v) => (v == null || v === "" ? null : Number.isFinite(+v) ? +v : null);
/** 여러 이름 중 처음 있는 값 (필드 이름 「확인 필요」 대비) */
const pick = (o, ...ks) => { for (const k of ks) if (o && o[k] != null && o[k] !== "") return o[k]; return null; };

/** 태풍 한 줄(정보·예보 공통) → 점 {time, lat, lon, ps, ws, r15, r70, dir, sp, loc} */
export function typPoint(x) {
  const lat = num(pick(x, "typLat", "fcLat", "lat")), lon = num(pick(x, "typLon", "fcLon", "lon"));
  if (lat == null || lon == null) return null;
  return {
    time: kmaTimeIso(pick(x, "typTm", "fcTm", "tm", "tmFc")),
    lat, lon,
    ps: num(pick(x, "typPs", "fcPs", "pres", "ps")),
    ws: num(pick(x, "typWs", "fcWs", "ws")),
    r15: num(pick(x, "typ15", "rad15", "typ15ed", "fc15")),
    r70: num(pick(x, "rad", "radPr", "typRad", "fcRad")),
    dir: pick(x, "typDir", "fcDir", "mvDir"),
    sp: num(pick(x, "typSp", "fcSp", "mvSpd")),
    loc: pick(x, "typLoc", "fcLoc", "fcLocKo"),
  };
}

/** getTyphoonInfo items → 지금 살아 있는 태풍들(태풍별 최신 발표 하나). maxAgeH 넘게 새 발표가 없거나 「소멸」이면 뺌 */
export function activeTyphoons(items, now = new Date(), maxAgeH = 24) {
  const by = new Map();
  for (const x of items || []) {
    const seq = pick(x, "typSeq", "seq");
    if (seq == null) continue;
    const k = String(seq) + "|" + String(pick(x, "typName", "typEn") || "");
    const tm = String(pick(x, "tmFc") || "");
    const prev = by.get(k);
    if (!prev || tm > String(prev.tmFc || "") || (tm === String(prev.tmFc || "") && String(pick(x, "tmSeq") || "") > String(pick(prev, "tmSeq") || ""))) by.set(k, x);
  }
  const out = [];
  for (const x of by.values()) {
    const issued = kmaTimeIso(x.tmFc);
    if (!issued || now.getTime() - Date.parse(issued) > maxAgeH * 3600e3) continue;
    const note = [x.rem, x.other, x.typRem].filter(Boolean).join(" ");
    if (/소멸|열대저압부로\s*약화/.test(note)) continue;
    out.push({
      seq: String(pick(x, "typSeq", "seq")), name: pick(x, "typName") || null, nameEn: pick(x, "typEn", "typNameEn") || null,
      tmFc: String(x.tmFc).replace(/\D/g, "").slice(0, 12), issuedAt: issued, now: typPoint(x), note: note || null,
    });
  }
  return out.sort((a, b) => a.seq.localeCompare(b.seq));
}

/** getTyphoonFcst items → 시각 순 진로 점 (같은 시각은 하나만) */
export function parseTrack(items) {
  const m = new Map();
  for (const x of items || []) { const p = typPoint(x); if (p && p.time) m.set(p.time, p); }
  return [...m.values()].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}

/** 진로(지금 위치 + 예상 점들)가 지점에 가장 가까이 오는 곳. 선분 위 가장 가까운 점을 시간도 같은 비율로 나눠 셈.
 *  hours: 지금부터 이 시간 안의 진로만(기본 120 = 5일). 반환 {km, at, lat, lon} | null */
export function closestApproach(track, lat, lon, { now = new Date(), hours = 120 } = {}) {
  lat = +lat; lon = +lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const end = now.getTime() + hours * 3600e3;
  const pts = (track || []).filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.time).map((p) => ({ ...p, ms: Date.parse(p.time) }))
    .filter((p) => Number.isFinite(p.ms)).sort((a, b) => a.ms - b.ms);
  if (!pts.length) return null;
  // 지점 둘레 평면(경도는 cos 위도로 줄임)에서 선분 투영
  const kx = 111.32 * Math.cos(lat * Math.PI / 180), ky = 110.57;
  const xy = (p) => [(p.lon - lon) * kx, (p.lat - lat) * ky];
  let best = null;
  const consider = (la, lo, ms) => {
    if (ms > end) return;
    const d = distKm(lat, lon, la, lo);
    if (!best || d < best.km) best = { km: d, ms, lat: la, lon: lo };
  };
  if (pts.length === 1) consider(pts[0].lat, pts[0].lon, pts[0].ms);
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a.ms > end) break;
    const [ax, ay] = xy(a), [bx, by] = xy(b), dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let t = L ? -(ax * dx + ay * dy) / L : 0;
    t = Math.max(0, Math.min(1, t));
    let ms = a.ms + t * (b.ms - a.ms);
    if (ms > end) { t = (end - a.ms) / Math.max(1, b.ms - a.ms); ms = end; }
    consider(a.lat + t * (b.lat - a.lat), a.lon + t * (b.lon - a.lon), ms);
    consider(a.lat, a.lon, a.ms);
  }
  if (!best) return null;
  return { km: Math.round(best.km), at: new Date(best.ms).toISOString(), lat: Math.round(best.lat * 100) / 100, lon: Math.round(best.lon * 100) / 100 };
}

/* ================= 예보구역 목록 · 중기 기온 도시 코드 확인 ================= */

/** getFcstZoneCd items → [{regId, regSp, regName, regEn}] (확인 필요: 필드 이름) */
export function parseZones(items) {
  return (items || []).map((x) => ({
    regId: String(pick(x, "regId", "regid") || ""), regSp: pick(x, "regSp", "regsp"), regName: String(pick(x, "regName", "regname") || "").trim(),
    regEn: pick(x, "regEn", "regen"), tmEd: pick(x, "tmEd", "tmed"),
  })).filter((z) => z.regId && z.regName);
}

/** 중기 기온 도시 표(TA_CITIES 등)를 예보구역 목록과 대조.
 *  반환 [{name, code, list, ok, official:[{regId, regName}]}] — ok: 같은 코드가 같은 이름으로 있음.
 *  official: 이름이 같은 구역 코드들(코드가 틀렸을 때 바로잡을 값). 끝난(tmEd 과거) 구역은 뺌. */
export function verifyMidCodes(zones, lists, now = new Date()) {
  const live = (zones || []).filter((z) => !z.tmEd || String(z.tmEd).replace(/\D/g, "") >= kstYmd(now) + "0000" || /^9{6,}/.test(String(z.tmEd)));
  const byId = new Map(live.map((z) => [z.regId, z]));
  const out = [];
  for (const [list, cities] of Object.entries(lists || {})) {
    for (const c of cities || []) {
      const z = byId.get(c.code);
      const same = (n) => String(n || "").replace(/\s+/g, "") === c.name;
      const official = live.filter((x) => same(x.regName) && /^\d{2}[A-Z]\d{5}$/.test(x.regId)).map((x) => ({ regId: x.regId, regName: x.regName, regSp: x.regSp ?? null }));
      out.push({ list, name: c.name, code: c.code, ok: !!z && same(z.regName), found: z ? z.regName : null, official });
    }
  }
  return out;
}
