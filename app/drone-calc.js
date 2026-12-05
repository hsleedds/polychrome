/* RainCatch — 드론 화면(#/shoot/drone) 순수 계산 (Node 테스트: test/drone.test.mjs)
 * SPEC 4.7 · 11(A 방식): 기관 값을 출처와 함께 그대로. 「비행하기 좋음」 같은 판정은 만들지 않는다.
 * 바람 칸 색칠은 사용자가 정한 「내 기준」을 넘는지 표시할 뿐이다(우리 판정 아님). */

export const ALT_MIN = 0, ALT_MAX = 150, ALT_DEFAULT = 100;
export const LIMIT_MIN = 1, LIMIT_MAX = 40, LIMIT_DEFAULT = 10;
export const HOURS = 24;
/** Open-Meteo 시간별 변수 (바람 m/s: wind_speed_unit=ms) */
export const OM_HOURLY = [
  "temperature_2m", "precipitation_probability", "precipitation", "visibility", "cloud_cover_low",
  "wind_speed_10m", "wind_gusts_10m", "wind_direction_10m",
  "wind_speed_80m", "wind_direction_80m", "wind_speed_120m", "wind_direction_120m", "wind_speed_180m", "wind_direction_180m",
];
export const LEVELS = [10, 80, 120, 180];
export const RULE_TOPICS = ["registration", "pilot", "foreigner", "altitude", "permission", "night", "people", "parks", "airports", "sensors"];
export const RULE_COUNTRIES = ["KR", "JP", "NO", "IS", "FI", "CA", "US"];

const fin = (v) => typeof v === "number" && Number.isFinite(v);

export function clampAlt(v) {
  const n = Math.round(+v);
  return Number.isFinite(n) ? Math.min(ALT_MAX, Math.max(ALT_MIN, n)) : ALT_DEFAULT;
}
export function clampLimit(v) {
  const n = Math.round(+v * 10) / 10;
  return Number.isFinite(n) && n > 0 ? Math.min(LIMIT_MAX, Math.max(LIMIT_MIN, n)) : LIMIT_DEFAULT;
}

/** Open-Meteo 예보 주소. tz 가 없으면 auto */
export function omDroneUrl(lat, lon, tz) {
  return `https://api.open-meteo.com/v1/forecast?latitude=${(+lat).toFixed(4)}&longitude=${(+lon).toFixed(4)}`
    + `&hourly=${OM_HOURLY.join(",")}&wind_speed_unit=ms&timezone=${encodeURIComponent(tz || "auto")}&forecast_days=3`;
}

/** 지역 시각 문자열 nowLocal("YYYY-MM-DDTHH:MM") 이 속한 시각의 인덱스 (없으면 0) */
export function startIndex(times, nowLocal) {
  if (!Array.isArray(times) || !times.length) return -1;
  const key = String(nowLocal || "").slice(0, 13);
  const i = times.findIndex((t) => String(t).slice(0, 13) >= key);
  return i < 0 ? -1 : i;
}

const at = (h, k, i) => { const a = h?.[k]; const v = Array.isArray(a) ? a[i] : null; return fin(v) ? v : null; };

/** 시간별 표 행으로 정리 — 값은 그대로(반올림만), 없는 값은 null */
export function shapeHourly(hourly, nowLocal, hours = HOURS) {
  const times = hourly?.time;
  const i0 = startIndex(times, nowLocal);
  if (i0 < 0) return [];
  const rows = [];
  for (let i = i0; i < Math.min(times.length, i0 + hours); i++) {
    const wind = {};
    for (const lv of LEVELS) {
      wind[lv] = { speed: at(hourly, `wind_speed_${lv}m`, i), dir: at(hourly, `wind_direction_${lv}m`, i) };
    }
    rows.push({
      time: String(times[i]),
      wind,
      gust: at(hourly, "wind_gusts_10m", i),
      pp: at(hourly, "precipitation_probability", i),
      pr: at(hourly, "precipitation", i),
      vis: at(hourly, "visibility", i),
      temp: at(hourly, "temperature_2m", i),
      lowCloud: at(hourly, "cloud_cover_low", i),
    });
  }
  return rows;
}

/** 사용자 기준을 넘는가 (값이 없으면 false) */
export const overLimit = (v, limit) => fin(v) && fin(limit) && v > limit;

/** 행에서 기준과 비교할 바람 값들 (10 m 풍속·돌풍, 상층 풍속) */
export function rowWinds(row) {
  return [row.wind?.[10]?.speed, row.gust, ...LEVELS.slice(1).map((lv) => row.wind?.[lv]?.speed)].filter(fin);
}
/** 행 전체가 내 기준을 넘는 바람이 있는가 */
export const rowOver = (row, limit) => rowWinds(row).some((v) => overLimit(v, limit));

/** 고도(m AGL)에 가장 가까운 예보 높이 (10·80·120·180) */
export function nearestLevel(altM) {
  const a = fin(+altM) ? +altM : ALT_DEFAULT;
  return LEVELS.reduce((b, lv) => (Math.abs(lv - a) < Math.abs(b - a) ? lv : b), LEVELS[0]);
}

/** 풍향(°, 바람이 불어오는 쪽) → 16방위 인덱스 */
export const dir16 = (deg) => (fin(deg) ? Math.round((((deg % 360) + 360) % 360) / 22.5) % 16 : null);

/** 숫자 표시 (null → "–") */
export function fmt(v, digits = 0) {
  if (!fin(v)) return "–";
  const p = 10 ** digits;
  return (Math.round(v * p) / p).toFixed(digits);
}
/** 시정 m → km 문자열 */
export const visKm = (m) => (fin(m) ? (m >= 10000 ? String(Math.round(m / 1000)) : (Math.round(m / 100) / 10).toFixed(1)) : "–");

/* ---------- 나라별 규정 JSON 검사 ---------- */
const isHttps = (u) => typeof u === "string" && /^https:\/\/[^\s]+$/.test(u);
/** data/drone/rules.json 스키마 검사 → 오류 문자열 배열 (빈 배열이면 통과) */
export function validateRules(j) {
  const err = [];
  if (!j || typeof j !== "object") return ["not an object"];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(j.checkedAt || "")) err.push("checkedAt");
  const cs = j.countries;
  if (!cs || typeof cs !== "object") return [...err, "countries"];
  for (const cc of RULE_COUNTRIES) if (!cs[cc]) err.push(`missing ${cc}`);
  for (const [cc, c] of Object.entries(cs)) {
    if (!c.name_ko || !c.name_en) err.push(`${cc}.name`);
    if (!Array.isArray(c.links) || !c.links.length) err.push(`${cc}.links`);
    for (const l of c.links || []) if (!isHttps(l.url) || !l.label_ko || !l.label_en) err.push(`${cc}.link ${l.url}`);
    if (!Array.isArray(c.bullets)) { err.push(`${cc}.bullets`); continue; }
    c.bullets.forEach((b, i) => {
      if (!RULE_TOPICS.includes(b.topic)) err.push(`${cc}.bullets[${i}].topic`);
      if (!b.ko || !b.en) err.push(`${cc}.bullets[${i}].text`);
      if (!isHttps(b.src)) err.push(`${cc}.bullets[${i}].src`);
      if (/비행\s*가능|safe to fly/i.test(`${b.ko} ${b.en}`)) err.push(`${cc}.bullets[${i}] verdict wording`);
    });
  }
  return err;
}

/** 나라 순서: 지금 위치 나라를 맨 앞으로 */
export function orderCountries(cur) {
  return cur && RULE_COUNTRIES.includes(cur) ? [cur, ...RULE_COUNTRIES.filter((c) => c !== cur)] : RULE_COUNTRIES.slice();
}

/* ---- 허가·신고 안내 (data/drone/guides.json, rules.json) ---- */
/** 「최신 안내 검색」 주소 — 한국어는 네이버, 그 밖은 구글. {place}는 장소 이름으로 바꿈 */
export function guideSearchUrl(q, lang, place = "") {
  const text = String(q || "").replace("{place}", place || "").replace(/\s+/g, " ").trim();
  return lang !== "ko"
    ? `https://www.google.com/search?q=${encodeURIComponent(text)}`
    : `https://search.naver.com/search.naver?query=${encodeURIComponent(text)}`;
}

/** 한국 안내 하나 → 화면용 모양 */
export function shapeGuide(g, lang) {
  if (!g) return null;
  const en = lang !== "ko", pick = (k) => g[k + (en ? "_en" : "_ko")];
  return {
    title: pick("title"), when: pick("when") || [], who: pick("who") || "", steps: pick("steps") || [],
    time: pick("time") || "", penalty: pick("penalty") || "",
    links: (g.links || []).map((l) => ({ label: en ? l.label_en : l.label_ko, url: l.url })),
    search: pick("search") || "",
  };
}

const FOREIGN_TOPICS = ["foreigner", "registration", "pilot", "permission", "altitude", "night", "airports", "parks", "sensors"];
/** 다른 나라: rules.json 요약에서 「방법」에 해당하는 항목만 골라 안내 모양으로 */
export function foreignGuide(c, lang) {
  if (!c) return null;
  const en = lang !== "ko";
  const steps = FOREIGN_TOPICS.flatMap((tp) => (c.bullets || []).filter((b) => b.topic === tp).map((b) => ({ topic: tp, text: en ? b.en : b.ko, src: b.src })));
  return {
    title: en ? c.name_en : c.name_ko, who: c.authority || "", steps,
    links: (c.links || []).map((l) => ({ label: en ? l.label_en : l.label_ko, url: l.url })),
    search: `${c.name_en} drone rules for visitors registration`,
  };
}
