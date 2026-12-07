// ⚠ 복사본 — 원본: server/functions/_shared/obsnow-core.js (고친 뒤 node tools/sync-shared.mjs)
// obsnow 순수 로직 (Deno·Node 공용). 원본 — server/functions/obsnow/obsnow-core.js 는 복사본(node tools/sync-shared.mjs).
// 테스트: test/obsnow.test.mjs
//
// 「지금 실제 날씨」 = 가까운 기상청 ASOS(종관) 관측소의 가장 최근 정시 관측값. 값은 그대로 + 출처(판정 없음, SPEC §11 A).
// 두 가지 길:
//   A) 공공데이터포털 「기상청_지상(종관, ASOS) 시간자료 조회서비스」(KMA_KEY) — AsosHourlyInfoService/getWthrDataList
//      ⚠ 이 서비스는 보통 전날(D-1)까지만 준다(observe 함수에서 확인한 내용). → 오늘 자료를 먼저 청하고, 없으면 전날 마지막 시각.
//        그래서 「지금」이 아니라 길게는 하루 넘게 늦을 수 있다 → lag_note·age_min 으로 알리고, 앱은 3시간 넘으면 줄을 숨긴다.
//      칸: tm, stnId, stnNm, ta, rn, ws, wd, hm, vs(10 m 단위로 알려짐), dc10Tca(전운량 0~10), dsnw(적설 cm), hr3Fhsc(3시간 신적설) — 문서(15057210)
//   B) 기상청 API허브(KMA_HUB_KEY) — typ01/url/kma_sfctm2.php?tm=YYYYMMDDHHMI&stn=0 : 모든 지점의 그 시각 값(실시간, 보통 정시 뒤 수십 분 안)
//      칸 순서(확인 필요 — 머리줄이 있으면 머리줄로 읽음):
//      YYMMDDHHMI STN WD WS GST_WD GST_WS GST_TM PA PS PT PR TA TD HM PV RN RN_DAY RN_JUN RN_INT SD_HR3 SD_DAY SD_TOT WC WP WW CA_TOT CA_MID CH_MIN CT CT_TOP CT_MID CT_LOW VS …
//      결측: 대부분 -9 / -9.0, 기온·이슬점 -99.0 (확인 필요)
import { nearest, parseLat, parseLon, cell } from "./geo.js";
import { kstIso, num, kstParts } from "./dgk.js";
import { ASOS_STATIONS } from "./asos-stations.js";

export const SOURCE = "kma-asos";
export const SOURCE_KO = "기상청 지상관측(ASOS)";
export const TTL_MIN = 10, N_MAX = 3, RADIUS_KM = 80;

/** ?lat&lon[&n] → {lat, lon, n} | {error} */
export function parseQuery(sp) {
  const g = (k) => (sp && typeof sp.get === "function" ? sp.get(k) : sp?.[k]) ?? null;
  const lat = parseLat(g("lat")), lon = parseLon(g("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { error: "bad_latlon" };
  let n = Math.round(Number(g("n") ?? 1));
  if (!Number.isFinite(n) || n < 1) n = 1;
  return { lat: cell(lat), lon: cell(lon), n: Math.min(N_MAX, n) };
}

/** 가까운 관측소 (반경 80 km 안, 없으면 빈 목록 — 해외·먼 바다) */
export function nearStations(q, list = ASOS_STATIONS) {
  return nearest(list, q.lat, q.lon, { radiusKm: RADIUS_KM, max: q.n });
}

/** 공공데이터포털 ASOS 시간자료 항목 → 관측 한 칸 */
export function rowFromDgk(it) {
  const time = kstIso(it?.tm);
  const stn = Number(it?.stnId);
  if (!time || !stn) return null;
  const vs = num(it.vs);
  return {
    stn, time,
    t: num(it.ta), rn: num(it.rn), ws: num(it.ws), wd: num(it.wd), rh: num(it.hm),
    vis_m: vs == null ? null : vs * 10, // vs 10 m 단위로 알려짐(확인 필요)
    cloud: num(it.dc10Tca), snow_cm: num(it.dsnw), new_snow_3h_cm: num(it.hr3Fhsc),
  };
}
/** 항목들 중 값이 하나라도 있는 가장 최근 */
export function latestDgk(items) {
  let best = null;
  for (const it of items || []) {
    const r = rowFromDgk(it);
    if (!r) continue;
    if (r.t == null && r.ws == null && r.rh == null) continue;
    if (!best || best.time < r.time) best = r;
  }
  return best;
}

/** 공공데이터포털 요청 날짜 범위: 오늘 00시~지금 전 시각 → 안 되면 전날 하루 */
export function dgkRanges(nowMs = Date.now()) {
  const now = kstParts(nowMs), y = kstParts(nowMs - 86400e3);
  const prevHh = String(Math.max(0, Number(now.hh) - 1)).padStart(2, "0");
  const out = [];
  if (Number(now.hh) >= 1) out.push({ startDt: now.ymd, startHh: "00", endDt: now.ymd, endHh: prevHh });
  out.push({ startDt: y.ymd, startHh: "00", endDt: y.ymd, endHh: "23" });
  return out;
}

const DEF_COLS = ["YYMMDDHHMI", "STN", "WD", "WS", "GST", "GST", "GST", "PA", "PS", "PT", "PR", "TA", "TD", "HM", "PV", "RN", "RN", "RN", "RN", "SD", "SD", "SD", "WC", "WP", "WW", "CA", "CA", "CH", "CT", "CT", "CT", "CT", "VS"];
/** API허브 kma_sfctm2.php 글자 → Map(stn → 관측 한 칸) */
export function parseSfctm2(text) {
  let cols = null;
  const out = new Map();
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      const h = line.replace(/^#+/, "").trim().split(/\s+/);
      if (!cols && h[0] && /^YYMMDDHHMI$|^TM$/i.test(h[0]) && h.includes("STN")) cols = h.map((x) => x.toUpperCase());
      continue;
    }
    const f = line.split(/\s+/);
    if (f.length < 20) continue;
    const C = cols || DEF_COLS;
    const at = (name, k = 0) => { let seen = -1; for (let i = 0; i < C.length; i++) if (C[i] === name && ++seen === k) return f[i]; return undefined; };
    const time = kstIso(f[0]), stn = Number(at("STN"));
    if (!time || !stn) continue;
    const vs = num(at("VS"), [-9, -99]);
    out.set(stn, {
      stn, time,
      t: num(at("TA"), [-99, -99.9]), rn: num(at("RN"), [-9, -99]),
      ws: num(at("WS"), [-9, -99]), wd: num(at("WD"), [-9, -99]), rh: num(at("HM"), [-9, -99]),
      vis_m: vs == null ? null : vs * 10, // 10 m 단위(확인 필요)
      cloud: num(at("CA"), [-9, -99]), snow_cm: num(at("SD", 2), [-9, -99]), new_snow_3h_cm: num(at("SD"), [-9, -99]),
    });
  }
  return out;
}
/** API허브 요청 시각: 이번 정시 → 안 되면 한 시간 전 */
export function hubTimes(nowMs = Date.now()) {
  const a = kstParts(nowMs), b = kstParts(nowMs - 3600e3);
  return [`${a.ymd}${a.hh}00`, `${b.ymd}${b.hh}00`];
}

/** 늦음 안내 */
export function lagNote(via, ageMin) {
  const base = via === "hub"
    ? "정시 관측값 — 보통 정시 뒤 수십 분 안에 올라옴."
    : "공공데이터포털 ASOS 시간자료는 보통 전날까지만 제공 — 실시간이 아닐 수 있음.";
  if (ageMin == null) return base;
  const h = Math.floor(ageMin / 60), m = ageMin % 60;
  return `${base} 이 값은 ${h ? h + "시간 " : ""}${m}분 전 관측.`;
}

/** 최종 응답 */
export function buildResult(q, picks, { via, nowMs = Date.now() } = {}) {
  const stations = picks.filter((p) => p.obs).map(({ st, obs }) => {
    const t = Date.parse(obs.time);
    return {
      stn: st.stn, name_ko: st.name_ko, name_en: st.name_en, lat: st.lat, lon: st.lon, dist_km: st.dist_km,
      time: obs.time, age_min: Number.isFinite(t) ? Math.round((nowMs - t) / 6e4) : null,
      t: obs.t, rn: obs.rn, ws: obs.ws, wd: obs.wd, rh: obs.rh, vis_m: obs.vis_m, cloud: obs.cloud,
      snow_cm: obs.snow_cm, new_snow_3h_cm: obs.new_snow_3h_cm,
    };
  });
  const age = stations[0]?.age_min ?? null;
  return {
    ok: true, source: SOURCE, source_ko: SOURCE_KO, via, center: { lat: q.lat, lon: q.lon },
    fetched_at: new Date(nowMs).toISOString(), stations, lag_note: lagNote(via, age),
    units: { t: "°C", rn: "mm/1h", ws: "m/s", wd: "deg", rh: "%", vis_m: "m", cloud: "0-10", snow_cm: "cm" },
  };
}
export function failResult(error, extra = {}) {
  return { ok: false, source: SOURCE, source_ko: SOURCE_KO, stations: null, error, ...extra };
}
