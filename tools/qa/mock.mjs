// RainCatch 가상 시험대 — 바깥 서비스 대신 그럴듯한 가짜 응답을 만든다(작업 공간은 바깥 접속이 막혀 있음).
// 쓰는 곳: tools/qa/run.mjs (Playwright route). 날짜는 실행 시각 기준으로 만든다.
import fs from "node:fs";
import path from "node:path";

const TZ_OFF = { "Asia/Seoul": 9, "Asia/Tokyo": 9, "Europe/London": 0, "Europe/Paris": 1, "Atlantic/Reykjavik": 0, "America/New_York": -5,
  "America/Los_Angeles": -8, "Europe/Oslo": 1, "Pacific/Honolulu": -10, "America/Anchorage": -9, "America/Edmonton": -7, "Europe/Helsinki": 2,
  "Europe/Stockholm": 1, "Australia/Sydney": 11, "Pacific/Auckland": 13, "America/Yellowknife": -7, "Asia/Shanghai": 8, "UTC": 0, GMT: 0 };
const p2 = (n) => String(n).padStart(2, "0");
const localIso = (ms, off) => { const d = new Date(ms + off * 3600e3); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
const r1 = (x) => Math.round(x * 10) / 10;

/** 날씨 시나리오: 0일 흐림·약한 비, 2~3일 비, 5일 눈(영하), 6일 맑음 — 비·눈·맑음 아이콘이 다 나오게 */
function wxAt(lat, lon, dayIdx, hour) {
  const base = 18 - Math.abs(lat - 20) * 0.45; // 위도로 대충 기온
  const diurnal = -Math.cos(((hour - 3) / 24) * 2 * Math.PI) * 4;
  const dayShift = [0, 0, 1, -1, -3, -9, -6, -2, 0, 1, 2, 1, 0, 0, 0, 0][dayIdx] ?? 0;
  const t = base + diurnal + dayShift;
  const wet = dayIdx === 0 ? (hour >= 14 && hour <= 18 ? 0.3 : 0) : dayIdx === 2 ? (hour >= 9 ? 1.4 : 0) : dayIdx === 3 ? (hour <= 12 ? 3.2 : 0.4) : dayIdx === 5 ? (hour >= 3 && hour <= 15 ? 1.1 : 0) : 0;
  const cloud = dayIdx === 6 ? 5 : wet > 0 ? 95 : dayIdx === 1 ? 60 : 80;
  const snow = t < 0.5 && wet > 0;
  const code = wet === 0 ? (cloud < 15 ? 0 : cloud < 50 ? 2 : 3) : snow ? (wet > 1 ? 73 : 71) : wet < 0.5 ? 51 : wet > 2.5 ? 65 : 61;
  return { t, wet, cloud, snow, code, pp: wet > 0 ? (wet > 1 ? 80 : 60) : cloud > 70 ? 20 : 0 };
}

function hourVal(name, w, hour, lat) {
  switch (name.replace(/_(best_match|ecmwf_ifs025|gfs_seamless|icon_seamless|jma_seamless|metno_seamless|ukmo_seamless|gem_seamless|meteofrance_seamless|kma_seamless|ecmwf_aifs025|cma_grapes_global)$/, "")) {
    case "temperature_2m": return r1(w.t);
    case "apparent_temperature": return r1(w.t - 3);
    case "dew_point_2m": return r1(w.t - 6);
    case "relative_humidity_2m": return w.wet ? 92 : 62;
    case "precipitation": return w.wet;
    case "rain": return w.snow ? 0 : w.wet;
    case "showers": return 0;
    case "snowfall": return w.snow ? r1(w.wet * 0.7) : 0;
    case "snow_depth": return w.snow ? 0.03 : 0;
    case "precipitation_probability": return w.pp;
    case "weather_code": return w.code;
    case "cloud_cover": return w.cloud;
    case "cloud_cover_low": return Math.round(w.cloud * 0.6);
    case "cloud_cover_mid": return Math.round(w.cloud * 0.5);
    case "cloud_cover_high": return Math.round(w.cloud * 0.4);
    case "visibility": return w.wet ? 6000 : 24000;
    case "wind_speed_10m": return r1(2.5 + (hour % 7) * 0.4);
    case "wind_speed_80m": case "wind_speed_120m": return r1(4 + (hour % 5) * 0.6);
    case "wind_gusts_10m": return r1(5 + (hour % 7) * 0.6);
    case "wind_direction_10m": case "wind_direction_80m": case "wind_direction_120m": return (hour * 15) % 360;
    case "uv_index": return hour >= 9 && hour <= 16 ? 2 : 0;
    case "is_day": return hour >= 7 && hour < 18 ? 1 : 0;
    case "pressure_msl": case "surface_pressure": return 1016;
    case "cape": return 0;
    case "freezing_level_height": return 1200;
    case "shortwave_radiation": case "direct_radiation": return hour >= 8 && hour <= 16 ? 300 : 0;
    case "sunshine_duration": return hour >= 8 && hour <= 16 && w.cloud < 50 ? 3600 : 0;
    case "temperature_80m": case "temperature_120m": return r1(w.t - 1);
    case "pm10": return 38; case "pm2_5": return 21; case "us_aqi": return 52; case "european_aqi": return 30;
    default: return 0;
  }
}

function dayVal(name, ws, d0, lat, off) {
  const ts = ws.map((w) => w.t), wet = ws.reduce((a, w) => a + w.wet, 0);
  const pick = (k) => name.endsWith(k);
  const sunrise = `${d0}T07:3${Math.abs(Math.round(lat)) % 10}`, sunset = `${d0}T17:1${Math.abs(Math.round(lat)) % 10}`;
  const n = name.replace(/_(best_match|ecmwf_ifs025|gfs_seamless|icon_seamless|jma_seamless|metno_seamless|ukmo_seamless)$/, "");
  switch (n) {
    case "temperature_2m_max": return r1(Math.max(...ts));
    case "temperature_2m_min": return r1(Math.min(...ts));
    case "apparent_temperature_max": return r1(Math.max(...ts) - 3);
    case "apparent_temperature_min": return r1(Math.min(...ts) - 3);
    case "precipitation_sum": case "rain_sum": return r1(wet);
    case "snowfall_sum": return r1(ws.reduce((a, w) => a + (w.snow ? w.wet * 0.7 : 0), 0));
    case "precipitation_probability_max": return Math.max(...ws.map((w) => w.pp));
    case "precipitation_hours": return ws.filter((w) => w.wet > 0).length;
    case "weather_code": return ws.reduce((a, w) => (w.wet > 0 && w.code > a ? w.code : a), ws[12].code);
    case "wind_speed_10m_max": return 6.1; case "wind_gusts_10m_max": return 11.2; case "wind_direction_10m_dominant": return 290;
    case "sunrise": return sunrise; case "sunset": return sunset;
    case "uv_index_max": return 2.4; case "daylight_duration": return 34800; case "sunshine_duration": return 20000;
    default: return pick("_max") ? 1 : 0;
  }
}

export function openMeteo(u) {
  const q = u.searchParams;
  const lats = String(q.get("latitude") || "37.5").split(",").map(Number), lons = String(q.get("longitude") || "127").split(",").map(Number);
  const tzName = q.get("timezone") === "auto" || !q.get("timezone") ? "Asia/Seoul" : q.get("timezone");
  const off = TZ_OFF[tzName] ?? 0;
  const days = Math.min(16, +(q.get("forecast_days") || 7)), past = +(q.get("past_days") || 0);
  const models = (q.get("models") || "").split(",").filter(Boolean);
  const suff = (v) => (models.length > 1 ? models.map((m) => `${v}_${m}`) : [v]);
  const hourly = (q.get("hourly") || "").split(",").filter(Boolean), daily = (q.get("daily") || "").split(",").filter(Boolean), current = (q.get("current") || "").split(",").filter(Boolean);
  const out = lats.map((lat, li) => {
    const lon = lons[li] ?? lons[0];
    const now = Date.now(), localNow = new Date(now + off * 3600e3);
    const day0 = Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()) - off * 3600e3 - past * 864e5;
    const nH = (days + past) * 24, times = [], W = [];
    for (let i = 0; i < nH; i++) { const ms = day0 + i * 3600e3; times.push(localIso(ms, off)); W.push(wxAt(lat, lon, Math.floor(i / 24) - past + 0, i % 24)); }
    const o = { latitude: lat, longitude: lon, generationtime_ms: 0.5, utc_offset_seconds: off * 3600, timezone: tzName, timezone_abbreviation: tzName === "Asia/Seoul" ? "KST" : "GMT", elevation: 38 };
    if (hourly.length) {
      o.hourly_units = {}; o.hourly = { time: times };
      for (const v of hourly) for (const k of suff(v)) o.hourly[k] = W.map((w, i) => hourVal(k, w, i % 24, lat));
    }
    if (daily.length) {
      o.daily = { time: [] }; o.daily_units = {};
      for (let d = 0; d < days + past; d++) o.daily.time.push(times[d * 24].slice(0, 10));
      for (const v of daily) for (const k of suff(v)) o.daily[k] = o.daily.time.map((d0, d) => dayVal(k, W.slice(d * 24, d * 24 + 24), d0, lat, off));
    }
    if (current.length) {
      const hi = Math.floor((now - day0) / 3600e3), w = W[Math.max(0, Math.min(W.length - 1, hi))];
      o.current = { time: localIso(Math.floor(now / 900e3) * 900e3, off), interval: 900 };
      for (const v of current) o.current[v] = hourVal(v, w, hi % 24, lat);
    }
    return o;
  });
  return out.length > 1 ? out : out[0];
}

export function geocoding(u) {
  const name = (u.searchParams.get("name") || "").toLowerCase();
  const all = [
    { id: 1850147, name: "Tokyo", latitude: 35.6895, longitude: 139.69171, country_code: "JP", country: "Japan", admin1: "Tokyo", timezone: "Asia/Tokyo" },
    { id: 2643743, name: "London", latitude: 51.50853, longitude: -0.12574, country_code: "GB", country: "United Kingdom", admin1: "England", timezone: "Europe/London" },
    { id: 3413829, name: "Reykjavík", latitude: 64.13548, longitude: -21.89541, country_code: "IS", country: "Iceland", admin1: "Capital Region", timezone: "Atlantic/Reykjavik" },
    { id: 2988507, name: "Paris", latitude: 48.85341, longitude: 2.3488, country_code: "FR", country: "France", admin1: "Île-de-France", timezone: "Europe/Paris" },
  ];
  const ko = { "도쿄": "tokyo", "런던": "london", "레이캬비크": "reykjavík", "파리": "paris" };
  const key = ko[name] || name;
  return { results: all.filter((x) => x.name.toLowerCase().startsWith(key.slice(0, 3))), generationtime_ms: 0.4 };
}

/** 기상청 함수(kma) — 지금부터 3일은 1시간, 그 뒤 3시간 간격 + mid=1 이면 중기 5~10일 */
export function kma(u) {
  const lat = +u.searchParams.get("lat"), off = 9, now = Date.now();
  const startMs = Math.floor(now / 3600e3) * 3600e3, time = [], src = [], T = [], P = [], PP = [], C = [], RH = [], WS = [];
  const ln = new Date(now + off * 3600e3), day0 = Date.UTC(ln.getUTCFullYear(), ln.getUTCMonth(), ln.getUTCDate()) - off * 3600e3;
  for (let ms = startMs; ms < day0 + 5 * 864e5; ms += 3600e3) {
    const di = Math.floor((ms - day0) / 864e5), h = new Date(ms + off * 3600e3).getUTCHours();
    if (di >= 3 && h % 3) continue;
    const w = wxAt(lat, 127, di, h);
    time.push(localIso(ms, off)); src.push(ms - startMs < 6 * 3600e3 ? "ultra" : "vilage");
    T.push(Math.round(w.t)); P.push(w.wet ? Math.max(0.5, Math.round(w.wet * 2) / 2) : 0); PP.push(w.pp); C.push(w.code >= 71 ? 71 : w.code >= 51 ? 61 : w.code); RH.push(w.wet ? 90 : 60); WS.push(2.3);
  }
  const d = (n) => { const x = new Date(day0 + off * 3600e3 + n * 864e5); return `${x.getUTCFullYear()}-${p2(x.getUTCMonth() + 1)}-${p2(x.getUTCDate())}`; };
  const ymd = d(0).replace(/-/g, "");
  const body = { ok: true, nx: 60, ny: 127, base: { vilage: { date: ymd, time: "0500" }, ultra: { date: ymd, time: "0530" } },
    hourly: { time, src, temperature_2m: T, precipitation: P, precipitation_probability: PP, weather_code: C, relative_humidity_2m: RH, wind_speed_10m: WS },
    now: { temperature_2m: T[0], precipitation: 0, wind_speed_10m: 2.1, relative_humidity_2m: 60, pty: 0 }, source: "기상청 동네예보" };
  if (u.searchParams.get("mid") === "1") {
    const rows = [];
    for (let n = 5; n <= 10; n++) { const w = wxAt(lat, 127, n, 13), snow = n === 5; rows.push({ date: d(n), lead: n + 1, single: n >= 8, tmin: Math.round(w.t - 5), tmax: Math.round(w.t + 2),
      am: { wf: snow ? "눈" : n === 6 ? "맑음" : "흐림", pop: snow ? 60 : 20, code: snow ? 71 : n === 6 ? 0 : 3 }, pm: { wf: snow ? "흐리고 눈" : n === 6 ? "맑음" : "구름많음", pop: snow ? 60 : 20, code: snow ? 71 : n === 6 ? 0 : 2 } }); }
    body.mid = { city: "서울", rows, tmFc: `${d(-1).replace(/-/g, "")}1800`, regId: "11B00000", issued: `${d(-1)}T18:00`, region: "서울·인천·경기", taCode: "11B10101" };
  }
  return body;
}

export const appConfig = (over = {}) => Object.entries({ kma: true, kma_mid: true, ad_gate: false, gps_public: true, air: false, consensus: true, ...over }).map(([key, value]) => ({ key, value }));

export function quakes() {
  const now = Date.now();
  return { type: "FeatureCollection", metadata: { generated: now, count: 3 }, features: [
    { type: "Feature", properties: { mag: 5.6, place: "120 km E of Hualien City, Taiwan", time: now - 3 * 3600e3, tsunami: 0, url: "https://earthquake.usgs.gov/" }, geometry: { type: "Point", coordinates: [122.8, 24.0, 20] }, id: "a1" },
    { type: "Feature", properties: { mag: 4.7, place: "Izu Islands, Japan region", time: now - 20 * 3600e3, tsunami: 0, url: "https://earthquake.usgs.gov/" }, geometry: { type: "Point", coordinates: [140.1, 32.5, 10] }, id: "a2" },
    { type: "Feature", properties: { mag: 6.2, place: "Kermadec Islands, New Zealand", time: now - 40 * 3600e3, tsunami: 1, url: "https://earthquake.usgs.gov/" }, geometry: { type: "Point", coordinates: [-178.0, -30.0, 35] }, id: "a3" },
  ] };
}

export function kpForecast() {
  const rows = [["time_tag", "kp", "observed", "noaa_scale"]], now = Date.now();
  for (let i = -8; i < 24; i++) { const d = new Date(Math.floor(now / 10800e3) * 10800e3 + i * 10800e3); rows.push([d.toISOString().slice(0, 19).replace("T", " "), String(i > 4 && i < 9 ? 5.33 : 2.67), i < 0 ? "observed" : "predicted", i > 4 && i < 9 ? "G1" : null]); }
  return rows;
}
export function ovation() {
  const c = [];
  for (let lon = 0; lon < 360; lon += 2) for (let lat = 50; lat <= 80; lat += 2) c.push([lon, lat, lat >= 62 && lat <= 70 ? 18 : 2]);
  return { "Observation Time": new Date().toISOString(), "Forecast Time": new Date(Date.now() + 1800e3).toISOString(), "Data Format": "[Longitude, Latitude, Aurora]", coordinates: c };
}

export function placesFile(dir, rel) {
  const f = path.join(dir, rel);
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}
// 1×1 투명 PNG (지도·지형 조각 대신)
export const PNG1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
