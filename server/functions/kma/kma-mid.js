// ⚠ 복사본 — 원본: server/functions/_shared/kma-mid.js (고친 뒤 node tools/sync-shared.mjs)
// 기상청 중기예보(기상청_중기예보 조회서비스) 순수 로직 — Deno·Node 공용, 네트워크·Deno API 없음.
// 원본은 이 파일 하나(server/functions/_shared/kma-mid.js). 함수 폴더(kma, collect)에는 tools/sync-shared.mjs 가
// 같은 내용을 kma-mid.js 로 복사한다(배포는 함수 폴더 단위라서). 고친 뒤: node tools/sync-shared.mjs
// 테스트: test/kma-mid.test.mjs (복사본이 원본과 같은지도 확인)
//
// 서비스: https://apis.data.go.kr/1360000/MidFcstInfoService/
//   getMidLandFcst(regId=육상 예보구역) — 강수확률 rnSt{N}Am/Pm(오전·오후, 4~7일) · rnSt{N}(8~10일 하루),
//                                         하늘 wf{N}Am/Pm · wf{N}
//   getMidTa(regId=기온 도시)          — taMin{N} / taMax{N} (N=4~10, 예전에는 3~10)
//   tmFc = 발표 시각 YYYYMMDDHHmm (매일 06시·18시, 최근 24시간 것만 조회됨)
//   발표일(tmFc 날짜) + N일 = 대상 날짜. 18시 발표도 같은 날짜 기준(N은 발표일로부터).
// 예전 응답(3~10일)과 2024년 이후 응답(4~10일)을 모두 받는다: 있는 필드만 읽는다.

export const MID_BASE = "https://apis.data.go.kr/1360000/MidFcstInfoService/";

/** 육상 중기예보 구역 (getMidLandFcst regId) */
export const LAND_REGIONS = Object.freeze([
  { regId: "11B00000", name: "서울·인천·경기" },
  { regId: "11D10000", name: "강원영서" },
  { regId: "11D20000", name: "강원영동" },
  { regId: "11C20000", name: "대전·세종·충남" },
  { regId: "11C10000", name: "충북" },
  { regId: "11F20000", name: "광주·전남" },
  { regId: "11F10000", name: "전북" },
  { regId: "11H10000", name: "대구·경북" },
  { regId: "11H20000", name: "부산·울산·경남" },
  { regId: "11G00000", name: "제주" },
]);

/** 중기 기온 도시 (getMidTa regId) + 그 도시가 속한 육상 구역. 좌표는 해당 도시 ASOS 관측소(대략).
 *  기본 조회는 코드가 확실한 도시만 쓴다(TA_CITIES). */
export const TA_CITIES = Object.freeze([
  { code: "11B10101", name: "서울", lat: 37.571, lon: 126.966, land: "11B00000" },
  { code: "11B20201", name: "인천", lat: 37.478, lon: 126.625, land: "11B00000" },
  { code: "11B20601", name: "수원", lat: 37.257, lon: 126.983, land: "11B00000" },
  { code: "11D10301", name: "춘천", lat: 37.903, lon: 127.736, land: "11D10000" },
  { code: "11D20501", name: "강릉", lat: 37.751, lon: 128.891, land: "11D20000" },
  { code: "11C20401", name: "대전", lat: 36.372, lon: 127.372, land: "11C20000" },
  { code: "11C10301", name: "청주", lat: 36.639, lon: 127.441, land: "11C10000" },
  { code: "11F20501", name: "광주", lat: 35.173, lon: 126.892, land: "11F20000" },
  { code: "11F10201", name: "전주", lat: 35.841, lon: 127.117, land: "11F10000" },
  { code: "11H10701", name: "대구", lat: 35.878, lon: 128.653, land: "11H10000" },
  { code: "11H20201", name: "부산", lat: 35.105, lon: 129.032, land: "11H20000" },
  { code: "11H20101", name: "울산", lat: 35.582, lon: 129.335, land: "11H20000" },
  { code: "11G00201", name: "제주", lat: 33.514, lon: 126.530, land: "11G00000" },
]);
/** 코드 「확인 필요」 도시 — 공공데이터포털 중기예보 참고문서의 구역 코드표와 대조한 뒤 nearestMid(…, {unverified:true}) 로 켠다.
 *  (켜기 전에는 가장 가까운 확실한 도시로 대신함: 예) 속초 → 강릉, 목포 → 광주, 울릉도 → 강릉(육상 구역도 강원영동으로 됨)) */
export const TA_CITIES_UNVERIFIED = Object.freeze([
  { code: "11B20305", name: "파주", lat: 37.886, lon: 126.766, land: "11B00000" },
  { code: "11A00101", name: "백령도", lat: 37.974, lon: 124.712, land: "11B00000" },
  { code: "11D10401", name: "원주", lat: 37.337, lon: 127.947, land: "11D10000" },
  { code: "11D10101", name: "철원", lat: 38.148, lon: 127.304, land: "11D10000" },
  { code: "11D20401", name: "속초", lat: 38.251, lon: 128.565, land: "11D20000" },
  { code: "11D20201", name: "대관령", lat: 37.677, lon: 128.718, land: "11D20000" },
  { code: "11D20301", name: "태백", lat: 37.170, lon: 128.989, land: "11D20000" },
  { code: "11C20404", name: "세종", lat: 36.485, lon: 127.244, land: "11C20000" },
  { code: "11C20101", name: "서산", lat: 36.777, lon: 126.494, land: "11C20000" },
  { code: "11C10101", name: "충주", lat: 36.970, lon: 127.953, land: "11C10000" },
  { code: "21F20801", name: "목포", lat: 34.817, lon: 126.382, land: "11F20000" },
  { code: "11F20401", name: "여수", lat: 34.739, lon: 127.741, land: "11F20000" },
  { code: "21F10501", name: "군산", lat: 36.005, lon: 126.761, land: "11F10000" },
  { code: "11H10501", name: "안동", lat: 36.573, lon: 128.707, land: "11H10000" },
  { code: "11H10201", name: "포항", lat: 36.032, lon: 129.380, land: "11H10000" },
  { code: "11E00101", name: "울릉도", lat: 37.481, lon: 130.899, land: "11H10000" },
  { code: "11H20301", name: "창원", lat: 35.170, lon: 128.573, land: "11H20000" },
  { code: "11H20701", name: "진주", lat: 35.164, lon: 128.040, land: "11H20000" },
  { code: "11H20401", name: "통영", lat: 34.845, lon: 128.436, land: "11H20000" },
  { code: "11G00401", name: "서귀포", lat: 33.246, lon: 126.565, land: "11G00000" },
]);

/** 한국(중기예보 범위) 안인지 — kma 함수와 같은 상자 */
export const inKorea = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat >= 32 && lat <= 39.5 && lon >= 124 && lon <= 132;

function distKm(a1, o1, a2, o2) {
  const D = Math.PI / 180, dA = (a2 - a1) * D, dO = (o2 - o1) * D;
  const h = Math.sin(dA / 2) ** 2 + Math.cos(a1 * D) * Math.cos(a2 * D) * Math.sin(dO / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 가장 가까운 기온 도시와 그 도시의 육상 구역. 한국 밖이면 null.
 *  opts.unverified: true 면 「확인 필요」 도시도 후보로(코드 확인 뒤에만) */
export function nearestMid(lat, lon, opts = {}) {
  lat = +lat; lon = +lon;
  if (!inKorea(lat, lon)) return null;
  const list = opts.unverified ? [...TA_CITIES, ...TA_CITIES_UNVERIFIED] : TA_CITIES;
  let best = null, bd = Infinity;
  for (const c of list) { const d = distKm(lat, lon, c.lat, c.lon); if (d < bd) { bd = d; best = c; } }
  const land = LAND_REGIONS.find((r) => r.regId === best.land);
  return { ta: { code: best.code, name: best.name, lat: best.lat, lon: best.lon }, land: { regId: land.regId, name: land.name }, distKm: Math.round(bd * 10) / 10 };
}

const pad = (n) => String(n).padStart(2, "0");
/** 가장 최근 발표 tmFc. 기상청 중기예보(육상·기온)는 이제 하루 한 번 18시 발표(5~10일) — 12-14 확인:
 *  06시 tmFc 는 언제나 NO_DATA(03), 날씨누리 안내도 「매일 18시」. marginMin: 발표 뒤 자료가 올라올 때까지 기다리는 시간(기본 30분) */
export function latestTmFc(now = new Date(), marginMin = 30) {
  const k = new Date(now.getTime() + 9 * 3600e3 - marginMin * 60e3); // KST 벽시계(UTC 필드로 읽음)
  if (k.getUTCHours() < 18) k.setUTCDate(k.getUTCDate() - 1);
  return `${k.getUTCFullYear()}${pad(k.getUTCMonth() + 1)}${pad(k.getUTCDate())}1800`;
}
/** 그 이전 발표(하루 전 18시) — 최신 발표가 아직 안 올라왔을 때 대신 쓴다 */
export function prevTmFc(tmFc) {
  const ms = Date.parse(tmFcIso(tmFc)) - 24 * 3600e3, k = new Date(ms + 9 * 3600e3);
  return `${k.getUTCFullYear()}${pad(k.getUTCMonth() + 1)}${pad(k.getUTCDate())}${pad(k.getUTCHours())}00`;
}
/** "202612070600" → "2026-12-07T06:00:00+09:00" */
export const tmFcIso = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12) || "00"}:00+09:00`;
/** 날짜 문자열 더하기 ("2026-12-07", 4) → "2026-12-11" */
export const addDaysYmd = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

/** 요청 주소. op: 'getMidLandFcst' | 'getMidTa'. key = 공공데이터포털 일반 인증키(Decoding) */
export function midUrl(op, key, regId, tmFc) {
  if (op !== "getMidLandFcst" && op !== "getMidTa") throw new Error("kma_mid_bad_op");
  return `${MID_BASE}${op}?serviceKey=${/%[0-9A-F]{2}/i.test(key) ? key : encodeURIComponent(key)}&pageNo=1&numOfRows=10&dataType=JSON&regId=${encodeURIComponent(regId)}&tmFc=${tmFc}`;
}

/** 응답 본문(문자열) → 첫 item. 실패하면 {error}:
 *  kma_mid_not_registered(활용신청 전·키 오류: 공공데이터포털은 XML/텍스트 오류를 돌려줌) · kma_mid_no_data(03) · kma_mid_<코드> · kma_mid_non_json */
export function midItem(text) {
  const s = String(text ?? "");
  let j;
  try { j = JSON.parse(s); } catch {
    if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE ?KEY|UNREGISTERED|NOT_REGISTERED|SERVICE_ACCESS_DENIED|ACCESS DENIED|Unauthorized|등록되지 않은/i.test(s)) return { error: "kma_mid_not_registered" };
    return { error: "kma_mid_non_json", detail: s.slice(0, 300) };
  }
  const oe = j?.OpenAPI_ServiceResponse?.cmmMsgHeader; // 공공데이터포털 게이트웨이 오류(JSON 모양)
  if (oe) {
    const rc = String(oe.returnReasonCode ?? "");
    if (rc === "20" || rc === "30" || rc === "31" || rc === "32" || /NOT_REGISTERED|ACCESS_DENIED/i.test(String(oe.errMsg ?? ""))) return { error: "kma_mid_not_registered", detail: s.slice(0, 300) };
    return { error: "kma_mid_gw_" + (rc || "err"), detail: s.slice(0, 300) };
  }
  const hd = j?.response?.header;
  const code = hd?.resultCode;
  if (code !== "00") {
    if (code === "03") return { error: "kma_mid_no_data", detail: s.slice(0, 200) };
    if (code === "20" || code === "30" || code === "31" || code === "32") return { error: "kma_mid_not_registered" };
    return { error: "kma_mid_" + (code || "err"), detail: s.slice(0, 300) };
  }
  let it = j.response.body?.items?.item;
  if (Array.isArray(it)) it = it[0];
  if (!it || typeof it !== "object") return { error: "kma_mid_no_data", detail: s.slice(0, 200) };
  return { item: it };
}

/** 하늘 문구 → WMO 코드 (kma 함수 wmo()와 같은 대응: 비 61, 눈 71, 비/눈 68, 소나기 80, 맑음 0, 구름조금 1, 구름많음 2, 흐림 3) */
export function wfToWmo(wf) {
  if (wf == null) return null;
  const s = String(wf).replace(/\s+/g, "");
  if (!s) return null;
  if (/소나기/.test(s)) return 80;
  if (/비\/눈|눈\/비|진눈깨비/.test(s)) return 68;
  if (/눈/.test(s)) return 71;
  if (/비/.test(s)) return 61;
  if (/흐림|흐리고/.test(s)) return 3;
  if (/구름많/.test(s)) return 2;
  if (/구름조금/.test(s)) return 1;
  if (/맑음/.test(s)) return 0;
  return null;
}

const n0 = (v) => (v == null || v === "" ? null : Number.isFinite(+v) ? +v : null);
const s0 = (v) => (v == null || String(v).trim() === "" ? null : String(v).trim());

/**
 * 두 응답의 item → 날별 행. land·ta 중 하나가 없어도 있는 쪽으로 만든다(둘 다 없으면 빈 배열).
 * 반환 [{date:'YYYY-MM-DD', lead:N, single:boolean, am:{pop,wf,code}, pm:{pop,wf,code}, tmin, tmax}] (날짜 순)
 *  - 4~7일(예전 3~7일): 오전·오후 따로(single=false)
 *  - 8~10일: 하루 한 값 → am·pm 에 같은 값, single=true (채점은 하루 칸으로만)
 */
export function parseMid(landItem, taItem, tmFc) {
  const d0 = `${tmFc.slice(0, 4)}-${tmFc.slice(4, 6)}-${tmFc.slice(6, 8)}`;
  const L = landItem || {}, T = taItem || {};
  const rows = [];
  for (let N = 3; N <= 10; N++) {
    const has = (k) => Object.prototype.hasOwnProperty.call(L, k) && L[k] !== "" && L[k] != null;
    let am = null, pm = null, single = false;
    if (has(`rnSt${N}Am`) || has(`rnSt${N}Pm`) || has(`wf${N}Am`) || has(`wf${N}Pm`)) {
      am = { pop: n0(L[`rnSt${N}Am`]), wf: s0(L[`wf${N}Am`]) };
      pm = { pop: n0(L[`rnSt${N}Pm`]), wf: s0(L[`wf${N}Pm`]) };
    } else if (has(`rnSt${N}`) || has(`wf${N}`)) {
      single = true;
      am = { pop: n0(L[`rnSt${N}`]), wf: s0(L[`wf${N}`]) };
      pm = { ...am };
    }
    const tmin = n0(T[`taMin${N}`]), tmax = n0(T[`taMax${N}`]);
    if (!am && tmin == null && tmax == null) continue;
    if (am) { am.code = wfToWmo(am.wf); pm.code = wfToWmo(pm.wf); }
    rows.push({ date: addDaysYmd(d0, N), lead: N, single, am, pm, tmin, tmax });
  }
  return rows;
}

/** 날별 행 하나의 하루 강수확률(오전·오후 중 큰 값) */
export const dayPop = (r) => {
  const a = r?.am?.pop, b = r?.pm?.pop;
  return a == null && b == null ? null : Math.max(a ?? -1, b ?? -1);
};

/** 수집기(collect job=mid) 저장 행: fc_daily 모양. 하루 한 값(8~10일)은 하루 칸(pp_day)에만 넣는다. */
export function midDailyRows(rows, tmFc, stn) {
  const issued = tmFcIso(tmFc);
  return rows.map((r) => ({
    source: "kma", model: "mid", issued_at: issued, stn, target_date: r.date, lead_d: r.lead,
    pp_am: r.single ? null : r.am?.pop ?? null,
    pp_pm: r.single ? null : r.pm?.pop ?? null,
    pp_day: dayPop(r),
    p_am: null, p_pm: null, p_day: null,
    tmin: r.tmin, tmax: r.tmax,
    extra: r.am ? (r.single ? { wf: r.am.wf } : { wf_am: r.am.wf, wf_pm: r.pm.wf }) : null,
  }));
}
