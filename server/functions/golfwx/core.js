// golfwx core — 순수 함수(네트워크·Deno API 없음). Node 테스트가 이 파일을 직접 불러오고,
// index.ts 에는 tools/build-golfwx.mjs 가 이 파일을 그대로 끼워 넣는다(한 파일 배포).
// 이 파일을 고치면: node tools/build-golfwx.mjs  (테스트가 두 사본이 같은지 확인한다)
// 원칙(SPEC §11 A 방식): 기관 값을 출처와 함께 그대로 옮긴다. 우리 예측·가중 합성 없음.
//   한 칸에 기관 값이 없을 때만 다른 기관 값으로 채우고, 그 필드의 출처를 따로 적는다.

export const KST_H = 9;
export const MAX_SITES = 20;
export const PARTS = ["now", "hourly", "daily"];
export const HOURS = 72;
export const DAYS = 7;
// 출처 코드
export const SRC = {
  "kma-ncst": "기상청 초단기실황",
  "kma-ultra": "기상청 초단기예보",
  "kma-vilage": "기상청 단기예보",
  "kma": "기상청 초단기·단기예보 시간값 요약",
  "om": "Open-Meteo",
  "om-code": "Open-Meteo 날씨코드(95–99 뇌우)",
  "calc": "천문 계산(NOAA)",
};
export const ATTRIBUTION = [
  { id: "kma", name: "기상청", text: "기상청 동네예보(초단기실황·초단기예보·단기예보), 공공데이터포털", url: "https://www.data.go.kr" },
  { id: "om", name: "Open-Meteo", text: "Weather data by Open-Meteo.com (CC BY 4.0)", url: "https://open-meteo.com" },
];

/* ───────── 입력 검사 ───────── */
// 반환 {ok:true, sites, parts} | {ok:false, error}
export function validateRequest(body) {
  if (!body || typeof body !== "object") return { ok: false, error: "bad_body" };
  const sites = body.sites;
  if (!Array.isArray(sites) || sites.length === 0) return { ok: false, error: "no_sites" };
  if (sites.length > MAX_SITES) return { ok: false, error: "too_many_sites" };
  const out = [];
  for (const s of sites) {
    if (!s || typeof s !== "object") return { ok: false, error: "bad_site" };
    const id = s.id;
    if (typeof id !== "string" || !id.length || id.length > 64 || /[\u0000-\u001f]/.test(id)) return { ok: false, error: "bad_id" };
    const lat = typeof s.lat === "string" ? +s.lat : s.lat, lon = typeof s.lon === "string" ? +s.lon : s.lon;
    if (typeof lat !== "number" || !isFinite(lat) || lat < -90 || lat > 90) return { ok: false, error: "bad_lat" };
    if (typeof lon !== "number" || !isFinite(lon) || lon < -180 || lon > 180) return { ok: false, error: "bad_lon" };
    out.push({ id, lat, lon });
  }
  let parts = body.parts == null ? PARTS.slice() : body.parts;
  if (!Array.isArray(parts) || !parts.length || parts.some((p) => !PARTS.includes(p))) return { ok: false, error: "bad_parts" };
  parts = PARTS.filter((p) => parts.includes(p));
  return { ok: true, sites: out, parts };
}
// GET ?sites=id:lat:lon,id:lat:lon&parts=now,hourly
export function parseQuery(sitesParam, partsParam) {
  const raw = String(sitesParam || "").split(",").filter(Boolean);
  const sites = raw.map((x) => { const [id, lat, lon] = x.split(":"); return { id, lat: lat === "" || lat == null ? NaN : +lat, lon: lon === "" || lon == null ? NaN : +lon }; });
  const parts = partsParam ? String(partsParam).split(",").filter(Boolean) : undefined;
  return { sites, parts };
}

/* ───────── 시간 (KST 고정, UTC+9, 서머타임 없음) ───────── */
const pad = (n) => String(n).padStart(2, "0");
const shift = (ms) => new Date(ms + KST_H * 3600e3);
export function kstIso(ms) { return shift(ms).toISOString().slice(0, 19) + "+09:00"; }
export function kstHourKey(ms) { return shift(ms).toISOString().slice(0, 13); }        // "YYYY-MM-DDTHH"
export function kstYmd(ms) { return shift(ms).toISOString().slice(0, 10); }
export function hhmm(ms) { return ms == null ? null : shift(Math.round(ms / 60e3) * 60e3).toISOString().slice(11, 16); }
export function keyToMs(key) { return Date.parse(key + ":00:00+09:00"); }               // "YYYY-MM-DDTHH" → ms
export function addDaysYmd(ymd, n) { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

/* ───────── 기상청 (server/functions/kma 에서 옮김) ───────── */
export function inKorea(lat, lon) {
  if (!(lat >= 32 && lat <= 39.5 && lon >= 124 && lon <= 132)) return false;
  const g = toGrid(lat, lon); return g.nx >= 1 && g.nx <= 149 && g.ny >= 1 && g.ny <= 253;
}
// 위경도 → 기상청 5km 격자 (Lambert Conformal Conic)
export function toGrid(lat, lon) {
  const RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0, OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136;
  const D = Math.PI / 180, re = RE / GRID, s1 = SLAT1 * D, s2 = SLAT2 * D, olon = OLON * D, olat = OLAT * D;
  let sn = Math.tan(Math.PI * 0.25 + s2 * 0.5) / Math.tan(Math.PI * 0.25 + s1 * 0.5);
  sn = Math.log(Math.cos(s1) / Math.cos(s2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + s1 * 0.5); sf = Math.pow(sf, sn) * Math.cos(s1) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5); ro = re * sf / Math.pow(ro, sn);
  let ra = Math.tan(Math.PI * 0.25 + lat * D * 0.5); ra = re * sf / Math.pow(ra, sn);
  let th = lon * D - olon; if (th > Math.PI) th -= 2 * Math.PI; if (th < -Math.PI) th += 2 * Math.PI; th *= sn;
  return { nx: Math.floor(ra * Math.sin(th) + XO + 0.5), ny: Math.floor(ro - ra * Math.cos(th) + YO + 0.5) };
}
// "강수없음", "1mm 미만", "2.5mm", "30.0~50.0mm", "50.0mm 이상" → mm (범위는 가운데 값 — 기상청 범주 표기를 숫자로 옮긴 것)
export function mm(v) {
  if (v == null) return null; const s = String(v).trim();
  if (/없음/.test(s) || s === "0" || s === "-") return 0;
  if (/미만/.test(s)) return 0.5;
  const r = s.match(/([\d.]+)\s*~\s*([\d.]+)/); if (r) return (parseFloat(r[1]) + parseFloat(r[2])) / 2;
  const n = parseFloat(s); return isFinite(n) ? n : null;
}
// SKY(1 맑음,3 구름많음,4 흐림) + PTY(1 비,2 비/눈,3 눈,4 소나기,5 빗방울,6 빗방울눈날림,7 눈날림) → WMO 코드(아이콘용 표기 변환)
export function wmo(sky, pty) {
  if (pty && pty > 0) return pty === 3 || pty === 7 ? 71 : pty === 2 || pty === 6 ? 68 : pty === 4 ? 80 : pty === 5 ? 51 : 61;
  if (sky == null) return null; return sky === 1 ? 0 : sky === 3 ? 2 : 3;
}
const ymdC = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
export function baseVilage(nowMs) { // 02·05·…·23시 발표, 10분 뒤 제공(여유 15분)
  const k = shift(nowMs - 15 * 60e3);
  const hrs = [23, 20, 17, 14, 11, 8, 5, 2]; let h = hrs.find((x) => x <= k.getUTCHours());
  if (h == null) { k.setUTCDate(k.getUTCDate() - 1); h = 23; }
  return { date: ymdC(k), time: pad(h) + "00" };
}
export function baseUltra(nowMs) { // 매시 30분 발표, 45분 이후 제공
  const k = shift(nowMs - 45 * 60e3); return { date: ymdC(k), time: pad(k.getUTCHours()) + "30" };
}
export function baseNcst(nowMs) { // 매시 정시, 40분 이후 제공
  const k = shift(nowMs - 40 * 60e3); return { date: ymdC(k), time: pad(k.getUTCHours()) + "00" };
}
export const num = (x) => (x == null || x === "" ? null : (isFinite(+x) ? +x : null));
// 예보 항목 → {"YYYY-MM-DDTHH": {CAT: 값}}  (값은 문자열 그대로; PCP·RN1 은 mm() 로)
export function kmaHourMap(items) {
  const H = {};
  for (const it of items || []) {
    const d = String(it.fcstDate), t = String(it.fcstTime).padStart(4, "0");
    const k = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t.slice(0, 2)}`;
    (H[k] = H[k] || {})[it.category] = it.fcstValue;
  }
  return H;
}
// 단기예보 TMN/TMX(날별 최저·최고) → {"YYYY-MM-DD": {tmin, tmax}}
export function kmaDayMinMax(items) {
  const D = {};
  for (const it of items || []) {
    if (it.category !== "TMN" && it.category !== "TMX") continue;
    const d = String(it.fcstDate), k = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    (D[k] = D[k] || {})[it.category === "TMN" ? "tmin" : "tmax"] = num(it.fcstValue);
  }
  return D;
}
export function ncstMap(items) {
  if (!items || !items.length) return null;
  const n = {}; for (const it of items) n[it.category] = it.obsrValue;
  const d = String(items[0].baseDate), t = String(items[0].baseTime).padStart(4, "0");
  n._time = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t.slice(0, 2)}:${t.slice(2, 4)}:00+09:00`;
  return n;
}

/* ───────── Open-Meteo ───────── */
export const OM_HOURLY = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "precipitation_probability", "precipitation", "weather_code", "pressure_msl", "surface_pressure", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m"];
export const OM_CURRENT = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "precipitation", "weather_code", "pressure_msl", "surface_pressure", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m"];
export const OM_DAILY = ["weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_sum", "precipitation_probability_max", "wind_speed_10m_max", "wind_gusts_10m_max"];
// 0.05° 칸(약 5 km) — 캐시 키이자 실제 요청 좌표(코스 좌표를 그대로 보내지 않음)
export function omCell(lat, lon) {
  const r = (x) => Math.round(x * 20) / 20;
  const la = r(lat), lo = r(lon);
  return { lat: la, lon: lo, key: `${la.toFixed(2)}_${lo.toFixed(2)}` };
}
// base: 무료 "https://api.open-meteo.com/v1/forecast" 또는 상용 "https://customer-api.open-meteo.com/v1/forecast"
export function omUrl(base, cells, apikey) {
  return `${base}?latitude=${cells.map((c) => c.lat.toFixed(2)).join(",")}&longitude=${cells.map((c) => c.lon.toFixed(2)).join(",")}` +
    `&current=${OM_CURRENT.join(",")}&hourly=${OM_HOURLY.join(",")}&daily=${OM_DAILY.join(",")}` +
    `&forecast_days=8&timezone=Asia%2FSeoul&wind_speed_unit=ms` + (apikey ? `&apikey=${encodeURIComponent(apikey)}` : "");
}
export const isThunderCode = (c) => c == null ? null : c >= 95 && c <= 99;
// Open-Meteo 응답 → {"YYYY-MM-DDTHH": {t, feels, rh, pop, pr, code, p, psfc, ws, wd, gust}}
export function omHourMap(om) {
  const H = {}, h = om && om.hourly; if (!h || !h.time) return H;
  h.time.forEach((tm, i) => {
    const g = (v) => (h[v] ? num(h[v][i]) : null);
    H[String(tm).slice(0, 13)] = { t: g("temperature_2m"), feels: g("apparent_temperature"), rh: g("relative_humidity_2m"), pop: g("precipitation_probability"),
      pr: g("precipitation"), code: g("weather_code"), p: g("pressure_msl"), psfc: g("surface_pressure"), ws: g("wind_speed_10m"), wd: g("wind_direction_10m"), gust: g("wind_gusts_10m") };
  });
  return H;
}

/* ───────── 시간별 합치기 ───────── */
// 칸 하나: 주 출처(src) + 주 출처와 다른 필드의 출처(sx). 값이 없는 필드는 null, sx 에 적지 않음.
function makeRow(key, main) { return { time: kstIso(keyToMs(key)), t: null, feels: null, ws: null, gust: null, wd: null, rh: null, p: null, psfc: null, pop: null, pr: null, lt: null, code: null, src: main }; }
function put(row, sx, f, v, s) { if (v == null) return; row[f] = v; if (s !== row.src) sx[f] = s; }
// ultra/vilage: kmaHourMap 결과, om: omHourMap 결과. fromKey 부터 끝까지(가능한 모든 시간) 칸을 만든다.
export function mergeHourly({ ultra = {}, vilage = {}, om = {}, fromKey }) {
  const keys = [...new Set([...Object.keys(ultra), ...Object.keys(vilage), ...Object.keys(om)])].filter((k) => k >= fromKey).sort();
  const rows = [];
  for (const k of keys) {
    const U = ultra[k], V = vilage[k], O = om[k];
    const main = U && num(U.T1H) != null ? "kma-ultra" : V && num(V.TMP) != null ? "kma-vilage" : O ? "om" : null;
    if (!main) continue;
    const row = makeRow(k, main), sx = {};
    if (main === "kma-ultra") {
      put(row, sx, "t", num(U.T1H), main); put(row, sx, "pr", mm(U.RN1), main); put(row, sx, "ws", num(U.WSD), main);
      put(row, sx, "wd", num(U.VEC), main); put(row, sx, "rh", num(U.REH), main);
      put(row, sx, "code", wmo(num(U.SKY) ?? undefined, num(U.PTY) ?? undefined), main);
      if (num(U.LGT) != null) put(row, sx, "lt", num(U.LGT) > 0, main);
      if (V && num(V.POP) != null) put(row, sx, "pop", num(V.POP), "kma-vilage"); // 초단기예보엔 강수확률 없음
    } else if (main === "kma-vilage") {
      put(row, sx, "t", num(V.TMP), main); put(row, sx, "pop", num(V.POP), main); put(row, sx, "pr", mm(V.PCP), main);
      put(row, sx, "ws", num(V.WSD), main); put(row, sx, "wd", num(V.VEC), main); put(row, sx, "rh", num(V.REH), main);
      put(row, sx, "code", wmo(num(V.SKY) ?? undefined, num(V.PTY) ?? undefined), main);
    }
    if (O) { // 기상청에 없는 필드(체감·돌풍·기압, 6시간 뒤 낙뢰)와 비어 있는 필드만 Open-Meteo
      for (const f of ["t", "ws", "wd", "rh", "pop", "pr", "code", "feels", "gust", "p", "psfc"]) if (row[f] == null) put(row, sx, f, O[f], "om");
      if (row.lt == null) put(row, sx, "lt", isThunderCode(O.code), "om-code");
    }
    if (Object.keys(sx).length) row.sx = sx;
    rows.push(row);
  }
  return rows;
}

/* ───────── 지금 ───────── */
// ncst: ncstMap 결과(없으면 null), cur: Open-Meteo current, first: 지금 시간의 시간별 칸
export function buildNow({ ncst, cur, first }) {
  const main = ncst && num(ncst.T1H) != null ? "kma-ncst" : cur ? "om" : first ? first.src : null;
  if (!main) return null;
  const time = main === "kma-ncst" ? ncst._time : cur && cur.time ? `${cur.time}:00+09:00` : first.time;
  const row = { time, t: null, feels: null, ws: null, gust: null, wd: null, rh: null, p: null, psfc: null, pr: null, pop: null, lt: null, code: null, src: main }, sx = {};
  if (main === "kma-ncst") {
    put(row, sx, "t", num(ncst.T1H), main); put(row, sx, "pr", mm(ncst.RN1), main); put(row, sx, "ws", num(ncst.WSD), main);
    put(row, sx, "wd", num(ncst.VEC), main); put(row, sx, "rh", num(ncst.REH), main);
  }
  if (cur) {
    const c = { t: cur.temperature_2m, feels: cur.apparent_temperature, rh: cur.relative_humidity_2m, pr: cur.precipitation, code: cur.weather_code,
      p: cur.pressure_msl, psfc: cur.surface_pressure, ws: cur.wind_speed_10m, wd: cur.wind_direction_10m, gust: cur.wind_gusts_10m };
    for (const f of ["t", "pr", "ws", "wd", "rh", "feels", "gust", "p", "psfc"]) if (row[f] == null) put(row, sx, f, num(c[f]), "om");
  }
  if (first) { // 강수확률·낙뢰·날씨코드는 실황에 없음 → 지금 시간 예보 칸의 값과 출처
    for (const f of ["pop", "lt", "code"]) if (row[f] == null && first[f] != null) put(row, sx, f, first[f], (first.sx && first.sx[f]) || first.src);
  }
  if (row.code == null && cur) put(row, sx, "code", num(cur.weather_code), "om");
  if (row.lt == null && cur) put(row, sx, "lt", isThunderCode(num(cur.weather_code)), "om-code");
  if (Object.keys(sx).length) row.sx = sx;
  return row;
}

/* ───────── 날별 ───────── */
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const maxOf = (a) => { const v = a.filter((x) => x != null); return v.length ? Math.max(...v) : null; };
const minOf = (a) => { const v = a.filter((x) => x != null); return v.length ? Math.min(...v) : null; };
// rows: mergeHourly 전체(지금 시간부터), kmaMM: kmaDayMinMax, omDaily: Open-Meteo daily, today: "YYYY-MM-DD", nowHour: 0–23
// 기상청 칸이 그날 남은 시간을 모두 덮으면 → 기상청 시간값 요약(src 'kma'); 아니면 Open-Meteo 날별 값(src 'om').
export function buildDaily({ rows, kmaMM = {}, omDaily, today, nowHour, lat, lon, days = DAYS, kmaMid = null }) {
  const out = [];
  const od = omDaily && omDaily.time ? omDaily : null;
  for (let d = 0; d < days; d++) {
    const date = addDaysYmd(today, d);
    const startH = d === 0 ? nowHour : 0, need = 24 - startH;
    const dr = rows.filter((r) => r.time.slice(0, 10) === date);
    const kmaRows = dr.filter((r) => r.src === "kma-ultra" || r.src === "kma-vilage");
    const sun = sunTimes(date, lat, lon);
    const day = { date, tmin: null, tmax: null, pop: null, pr: null, ws_max: null, gust_max: null, lt: null, sunrise: hhmm(sun.rise), sunset: hhmm(sun.set), src: null };
    const sx = { sunrise: "calc", sunset: "calc" };
    if (kmaRows.length >= need && need > 0) {
      day.src = "kma";
      if (d === 0 && startH > 0) { day.partial = true; day.from = pad(startH) + ":00"; }
      const mmD = kmaMM[date] || {};
      // 기상청이 낸 날별 최저·최고(TMN/TMX)가 있으면 그 값, 없으면 시간값의 최저·최고
      if (mmD.tmin != null && !day.partial) { day.tmin = mmD.tmin; sx.tmin = "kma-vilage"; } else day.tmin = minOf(dr.map((r) => r.t));
      if (mmD.tmax != null && !day.partial) { day.tmax = mmD.tmax; sx.tmax = "kma-vilage"; } else day.tmax = maxOf(dr.map((r) => r.t));
      day.pop = maxOf(dr.map((r) => r.pop));
      const prs = dr.map((r) => r.pr).filter((x) => x != null); day.pr = prs.length ? r1(prs.reduce((a, b) => a + b, 0)) : null;
      day.ws_max = maxOf(dr.map((r) => r.ws));
      day.gust_max = maxOf(dr.map((r) => r.gust)); if (day.gust_max != null) sx.gust_max = "om";
      const lts = dr.filter((r) => r.lt != null);
      day.lt = lts.length ? lts.some((r) => r.lt) : null;
      const lsrc = [...new Set(lts.map((r) => (r.sx && r.sx.lt) || r.src))].sort();
      if (lsrc.length) sx.lt = lsrc.join("+");
    } else if (kmaMid && kmaMid[date]) {
      // TODO(기상청 중기예보): 활용신청 후 kmaMid[date] = {tmin, tmax, pop(오전·오후 큰 값), sky} 를 넣고 src 'kma-mid' 로.
      Object.assign(day, kmaMid[date], { src: "kma-mid" });
    } else if (od) {
      const i = od.time.indexOf(date);
      if (i >= 0) {
        const g = (v) => (od[v] ? num(od[v][i]) : null);
        day.src = "om";
        day.tmin = g("temperature_2m_min"); day.tmax = g("temperature_2m_max"); day.pop = g("precipitation_probability_max");
        day.pr = g("precipitation_sum"); day.ws_max = g("wind_speed_10m_max"); day.gust_max = g("wind_gusts_10m_max");
        day.lt = isThunderCode(g("weather_code")); if (day.lt != null) sx.lt = "om-code";
      }
    }
    day.sx = sx;
    out.push(day);
  }
  return out;
}

/* ───────── 해 뜨고 짐 (NOAA 계산식, 대기굴절 포함 −0.833°) ───────── */
// ymd: KST 날짜, 반환 {rise, set} = UTC ms (극야·백야면 null)
export function sunTimes(ymd, lat, lon) {
  const R = Math.PI / 180;
  const [Y, M, D] = ymd.split("-").map(Number), day0 = Date.UTC(Y, M - 1, D) - KST_H * 3600e3; // KST 자정
  const ev = (rising) => {
    let t = day0 + (rising ? 6 : 18) * 3600e3;
    for (let it = 0; it < 4; it++) {
      const T = ((t / 86400000 + 2440587.5) - 2451545) / 36525;
      const L0 = ((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360 + 360) % 360;
      const Ma = 357.52911 + T * (35999.05029 - 0.0001537 * T);
      const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
      const C = Math.sin(Ma * R) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * Ma * R) * (0.019993 - 0.000101 * T) + Math.sin(3 * Ma * R) * 0.000289;
      const om = 125.04 - 1934.136 * T, lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om * R);
      const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om * R);
      const dec = Math.asin(Math.sin(eps * R) * Math.sin(lam * R));
      const y = Math.tan(eps * R / 2) ** 2;
      const eot = 4 / R * (y * Math.sin(2 * L0 * R) - 2 * e * Math.sin(Ma * R) + 4 * e * y * Math.sin(Ma * R) * Math.cos(2 * L0 * R)
        - 0.5 * y * y * Math.sin(4 * L0 * R) - 1.25 * e * e * Math.sin(2 * Ma * R)); // 분
      const cosH = (Math.cos(90.833 * R) - Math.sin(lat * R) * Math.sin(dec)) / (Math.cos(lat * R) * Math.cos(dec));
      if (cosH > 1 || cosH < -1) return null;
      const H = Math.acos(cosH) / R;
      const utcMin = 720 - 4 * (lon + (rising ? H : -H)) - eot;             // 그 UTC 날짜 0시부터 분
      const utc0 = Date.UTC(Y, M - 1, D);
      let tt = utc0 + utcMin * 60e3;
      while (tt < day0) tt += 86400e3; while (tt >= day0 + 86400e3) tt -= 86400e3; // KST 그날 안으로
      t = tt;
    }
    return t;
  };
  return { rise: ev(true), set: ev(false) };
}

/* ───────── 한 코스 응답 조립 ───────── */
// inp: {site, parts, nowMs, kr:{nx,ny,base:{…}}|null, ncst, ultraItems, vilageItems, om, errors:[]}
export function shapeSite(inp) {
  const { site, parts, nowMs, kr, errors = [] } = inp;
  const fromKey = kstHourKey(nowMs);
  const ultra = kmaHourMap(inp.ultraItems), vilage = kmaHourMap(inp.vilageItems), om = omHourMap(inp.om);
  const rows = mergeHourly({ ultra, vilage, om, fromKey });
  const today = kstYmd(nowMs), sun = sunTimes(today, site.lat, site.lon);
  const out = { id: site.id, lat: site.lat, lon: site.lon, tz: "Asia/Seoul",
    src: { region: kr ? "kr" : "intl", kma: kr ? { nx: kr.nx, ny: kr.ny, base: kr.base } : null, om: inp.om ? { cell: omCell(site.lat, site.lon).key } : null } };
  if (parts.includes("now")) out.now = buildNow({ ncst: ncstMap(inp.ncst), cur: inp.om && inp.om.current, first: rows[0] && rows[0].time.slice(0, 13) === fromKey ? rows[0] : null });
  if (parts.includes("hourly")) out.hourly = rows.slice(0, HOURS);
  if (parts.includes("daily")) out.daily = buildDaily({ rows, kmaMM: kmaDayMinMax(inp.vilageItems), omDaily: inp.om && inp.om.daily, today, nowHour: +fromKey.slice(11, 13), lat: site.lat, lon: site.lon, kmaMid: inp.kmaMid || null });
  out.sun = { sunrise: hhmm(sun.rise), sunset: hhmm(sun.set), src: "calc" };
  if (errors.length) out.error = errors.join(";");
  return out;
}
