/* 출사 예보 (SPEC 4.1) 순수 계산: 카드별 행 만들기 (DOM·네트워크 없음, Node 테스트 가능)
 * SPEC 11 A 방식: 판정·점수·가능성 없이 「기관 예보 값 + 천문 계산」만 고른다.
 * sky = SkyCore (core/sky-core.js), H = 앱 예보 hourly (wx.hourly, src[] = 시간별 출처 키), base = 'om' | 'met' */
import { dateToLocal, localToDate, addDays, hourKey } from "./format.js";

const HOUR = 36e5;
/** 기상청 시리즈에 들어 있는 항목 (그 밖의 항목은 이어 붙일 때 기본 출처(base)로 채워짐 — weather-core stitchBySource) */
export const KMA_FIELDS = Object.freeze(["temperature_2m", "precipitation_probability", "precipitation", "wind_speed_10m", "relative_humidity_2m", "weather_code"]);
export const isKmaSrc = (s) => typeof s === "string" && s.startsWith("kma");

/** 시간 i, 항목 f 의 실제 출처 키 */
export function fieldSrc(H, i, f, base = "om") {
  const s = H?.src?.[i] || base;
  if (isKmaSrc(s) && !KMA_FIELDS.includes(f)) return base;
  return s;
}
/** 이슬점(Magnus, °C) — 기온·습도가 같은 출처일 때 이슬점을 맞추려고 쓰는 물리 환산 */
export function dewFromRH(T, RH) {
  if (T == null || RH == null || RH <= 0) return null;
  const a = 17.62, b = 243.12, g = Math.log(RH / 100) + (a * T) / (b + T);
  return Math.round(((b * g) / (a - g)) * 10) / 10;
}
const r1 = (v) => (v == null || isNaN(v) ? null : Math.round(v * 10) / 10);
const val = (H, f, i) => (i == null ? null : H?.[f]?.[i] ?? null);

/** "YYYY-MM-DDTHH:00" → 인덱스 */
export function hourIndex(H) {
  return H && Array.isArray(H.time) ? new Map(H.time.map((t, i) => [t, i])) : new Map();
}
const keyOf = (date, tz) => hourKey(dateToLocal(date, tz));
/** 정시로 반올림한 현지 시간 키 */
const nearestKey = (date, tz) => keyOf(new Date(Math.round(date.getTime() / HOUR) * HOUR), tz);

/** 출처 키 모으기 (순서 유지, 중복 없음) */
function srcSet(list) { const o = []; for (const s of list) if (s && !o.includes(s)) o.push(s); return o; }

/** 구름 세 층 + 출처 */
function clouds(H, i, base) {
  if (i == null) return { low: null, mid: null, high: null, total: null, src: null };
  return { low: val(H, "cloud_cover_low", i), mid: val(H, "cloud_cover_mid", i), high: val(H, "cloud_cover_high", i), total: val(H, "cloud_cover", i), src: fieldSrc(H, i, "cloud_cover_low", base) };
}

/* ================= 1. 은하수 ================= */
/** 은하수 중심이 어두운 하늘에 뜨는 다음 날짜 (주 단위로 찾은 뒤 하루씩 당김). 없으면 null */
export function nextMilkyWayDate(sky, city, ymd, maxDays = 370) {
  if (!sky?.milkyWayWindow) return null;
  const ok = (d) => !!sky.milkyWayWindow(d, city.lat, city.lon, city.tz);
  for (let k = 7; k <= maxDays; k += 7) {
    const d = addDays(ymd, k);
    if (ok(d)) { let j = k; while (j > 1 && ok(addDays(ymd, j - 1))) j--; return addDays(ymd, j); }
  }
  return null;
}

/**
 * {win, dark, moon:{illum, phase, phaseKey, alt}, rows:[{key, gcAlt, moonAlt, low, mid, high, src}], srcs, nextDate}
 * win = milkyWayWindow (은하 중심 고도 > 10° ∩ 해 < −18°), dark = 그 밤 천문 어둠(가장 긴 구간)
 */
export function milkyWayCard(sky, city, ymd, H, base = "om", { findNext = true } = {}) {
  const out = { win: null, dark: null, darkHours: null, moon: null, rows: [], srcs: [], nextDate: null };
  if (!sky?.milkyWayWindow) return out;
  const tw = sky.twilight?.(ymd, city.lat, city.lon, city.tz);
  out.dark = tw?.dark || null;
  out.darkHours = tw?.darkHours ?? null;
  const win = sky.milkyWayWindow(ymd, city.lat, city.lon, city.tz);
  out.win = win;
  if (!win) {
    if (findNext) out.nextDate = nextMilkyWayDate(sky, city, ymd);
    // 달은 그 밤 자정 기준으로라도 보여 줌
    const mid = localToDate(addDays(ymd, 1) + "T00:00", city.tz);
    const m = sky.moonPos(mid, city.lat, city.lon);
    out.moon = { illum: m.illum, phase: m.phase, phaseKey: sky.moonPhaseName?.(m.phase) || null, alt: m.alt, at: mid };
    return out;
  }
  const mid = new Date((win.start.getTime() + win.end.getTime()) / 2);
  const m = sky.moonPos(mid, city.lat, city.lon);
  out.moon = { illum: m.illum, phase: m.phase, phaseKey: sky.moonPhaseName?.(m.phase) || null, alt: m.alt, at: mid };
  const idx = hourIndex(H);
  // 창 안의 정시 + 시작 시각(정시 내림)
  const t0 = Math.floor(win.start.getTime() / HOUR) * HOUR;
  for (let t = t0; t <= win.end.getTime(); t += HOUR) {
    const d = new Date(Math.max(t, win.start.getTime()));
    const key = keyOf(new Date(t), city.tz), i = idx.get(key);
    const c = clouds(H, i, base);
    out.rows.push({ key, at: d, gcAlt: r1(sky.galacticCenter(d, city.lat, city.lon).alt), gcAz: Math.round(sky.galacticCenter(d, city.lat, city.lon).az), moonAlt: r1(sky.moonPos(d, city.lat, city.lon).alt), ...c });
  }
  out.srcs = srcSet(out.rows.map((r) => r.src));
  return out;
}

/* ================= 2. 운해·물안개 (조건만) ================= */
/**
 * 그날 0시부터 해 뜬 뒤 1시간까지의 시간별 조건.
 * {sunrise, rows:[{key, T, Td, tdCalc, spread, rh, wind, low, vis, srcT, srcTd, srcCloud}], srcs}
 * 기상청 시간은 이슬점이 없어(이어 붙일 때 다른 출처로 채워짐) 같은 출처의 기온·습도로 환산(tdCalc=true).
 */
export function mistCard(sky, city, ymd, H, base = "om") {
  const out = { sunrise: null, rows: [], srcs: [], tdCalc: false };
  const rs = sky?.riseSet?.("sun", ymd, city.lat, city.lon, city.tz);
  out.sunrise = rs?.rise || null;
  const idx = hourIndex(H);
  const srH = out.sunrise ? +dateToLocal(out.sunrise, city.tz).slice(11, 13) : 7;
  const hours = [...new Set([0, 2, 4, srH - 2, srH - 1, srH, srH + 1].filter((h) => h >= 0 && h <= 23))].sort((a, b) => a - b);
  for (const h of hours) {
    const key = `${ymd}T${String(h).padStart(2, "0")}:00`, i = idx.get(key);
    const T = val(H, "temperature_2m", i), rh = val(H, "relative_humidity_2m", i);
    const srcT = i == null ? null : fieldSrc(H, i, "temperature_2m", base);
    let Td = val(H, "dew_point_2m", i), srcTd = i == null ? null : fieldSrc(H, i, "dew_point_2m", base), tdCalc = false;
    if (i != null && srcT !== srcTd && T != null && rh != null) { Td = dewFromRH(T, rh); srcTd = srcT; tdCalc = true; out.tdCalc = true; }
    const vis = val(H, "visibility", i);
    out.rows.push({
      key, sunrise: h === srH, T, Td, tdCalc, spread: T != null && Td != null ? r1(T - Td) : null, rh,
      wind: val(H, "wind_speed_10m", i), low: val(H, "cloud_cover_low", i), vis: vis == null ? null : vis / 1000,
      srcT, srcTd, srcCloud: i == null ? null : fieldSrc(H, i, "cloud_cover_low", base),
    });
  }
  out.srcs = srcSet(out.rows.flatMap((r) => [r.srcT, r.srcCloud]));
  return out;
}

/* ================= 3. 무지개 ================= */
/**
 * 해 고도 0~42° 인 정시 중 예보에 강수확률(>0) 또는 강수량이 있고 하늘이 완전히 덮이지 않은(전운량 < 100%) 시간.
 * {rows:[{key, at, sunAlt, antiAz, topAlt, pp, mm, cloud, src}], daylight:[0..42° 시간 수], srcs}
 */
export function rainbowCard(sky, city, ymd, H, base = "om") {
  const out = { rows: [], lowSunHours: 0, srcs: [] };
  if (!sky?.sunPos) return out;
  const idx = hourIndex(H);
  for (let h = 0; h < 24; h++) {
    const key = `${ymd}T${String(h).padStart(2, "0")}:00`;
    const at = localToDate(key, city.tz), s = sky.sunPos(at, city.lat, city.lon);
    if (!(s.alt > 0 && s.alt < 42)) continue;
    out.lowSunHours++;
    const i = idx.get(key);
    if (i == null) continue;
    const pp = val(H, "precipitation_probability", i), mm = val(H, "precipitation", i), cloud = val(H, "cloud_cover", i);
    if (!((pp != null && pp > 0) || (mm != null && mm > 0))) continue;
    if (cloud != null && cloud >= 100) continue;
    out.rows.push({ key, at, sunAlt: r1(s.alt), antiAz: Math.round(sky.rainbowAz ? sky.rainbowAz(s.az) : (s.az + 180) % 360), topAlt: r1(42 - s.alt), pp, mm, cloud, src: fieldSrc(H, i, "precipitation_probability", base), srcCloud: fieldSrc(H, i, "cloud_cover", base) });
  }
  out.srcs = srcSet(out.rows.flatMap((r) => [r.src, r.srcCloud]));
  return out;
}

/* ================= 4. 먼 산 보이는 날 (시정) ================= */
/** 06~18시 3시간 간격 시정·습도 + 그날 낮 최고 시정. {rows:[{key, vis, rh, src}], maxVis, maxKey, srcs} */
export function visibilityCard(city, ymd, H, base = "om") {
  const out = { rows: [], maxVis: null, maxKey: null, srcs: [] };
  const idx = hourIndex(H);
  for (let h = 6; h <= 18; h++) {
    const key = `${ymd}T${String(h).padStart(2, "0")}:00`, i = idx.get(key);
    const v = val(H, "visibility", i);
    if (v != null && (out.maxVis == null || v / 1000 > out.maxVis)) { out.maxVis = v / 1000; out.maxKey = key; }
    if (h % 3) continue;
    out.rows.push({ key, vis: v == null ? null : v / 1000, rh: val(H, "relative_humidity_2m", i), src: i == null ? null : fieldSrc(H, i, "visibility", base), srcRh: i == null ? null : fieldSrc(H, i, "relative_humidity_2m", base) });
  }
  out.srcs = srcSet(out.rows.flatMap((r) => [r.src, r.srcRh]));
  return out;
}

/* ================= 5. 노을·아침놀 ================= */
/** {sunrise, sunset, golden:{am,pm}, blue:{am,pm}, rise:{key, low,mid,high,total,src}, set:{…}, srcs} */
export function glowCard(sky, city, ymd, H, base = "om") {
  const out = { sunrise: null, sunset: null, golden: null, blue: null, rise: null, set: null, srcs: [], polar: null };
  if (!sky?.riseSet) return out;
  const rs = sky.riseSet("sun", ymd, city.lat, city.lon, city.tz);
  const tw = sky.twilight?.(ymd, city.lat, city.lon, city.tz);
  out.sunrise = rs.rise || null; out.sunset = rs.set || null;
  out.polar = rs.alwaysUp ? "up" : rs.alwaysDown ? "down" : null;
  out.golden = tw?.golden || null; out.blue = tw?.blue || null;
  const idx = hourIndex(H);
  const at = (d) => { if (!d) return null; const key = nearestKey(d, city.tz); return { key, ...clouds(H, idx.get(key), base) }; };
  out.rise = at(out.sunrise); out.set = at(out.sunset);
  out.srcs = srcSet([out.rise?.src, out.set?.src]);
  return out;
}

/* ================= 6. 유성우·천문 ================= */
const mdOf = (ymd) => ymd.slice(5, 10);
/** 활동 기간 안인지 (연말→연초 걸침 처리) */
export function inActive(md, [a, b]) { return a <= b ? md >= a && md <= b : md >= a || md <= b; }
/**
 * 다음 유성우 극대(오늘 포함) + 지금 활동 중인 유성우.
 * {next:{key, peakYmd, zhr, days, moonIllum, moonPhaseKey, moonRise, moonSet, radiantAlt, at, active}, activeNow:[key…]}
 * 값은 IMO 표준 대략치(sky-core METEOR_SHOWERS, approx) — 해마다 극대 시각이 달라짐.
 */
export function meteorCard(sky, city, ymd) {
  const out = { next: null, activeNow: [] };
  const L = sky?.METEOR_SHOWERS;
  if (!Array.isArray(L) || !L.length) return out;
  const y = +ymd.slice(0, 4), md = mdOf(ymd);
  out.activeNow = L.filter((s) => inActive(md, s.active)).map((s) => s.key);
  const cands = L.map((s) => { let py = y; if (s.peak < md) py++; return { s, peakYmd: `${py}-${s.peak}` }; }).sort((a, b) => (a.peakYmd < b.peakYmd ? -1 : 1));
  const { s, peakYmd } = cands[0];
  const days = Math.round((Date.parse(peakYmd + "T00:00:00Z") - Date.parse(ymd + "T00:00:00Z")) / 864e5);
  // 극대 무렵 밤: 극대일 현지 02시 (복사점이 높은 새벽 쪽)
  const at = localToDate(peakYmd + "T02:00", city.tz);
  const m = sky.moonPos(at, city.lat, city.lon);
  const mr = sky.riseSet?.("moon", peakYmd, city.lat, city.lon, city.tz) || {};
  const rad = sky.meteorRadiant ? sky.meteorRadiant(s, at, city.lat, city.lon) : null;
  out.next = { key: s.key, peakYmd, zhr: s.zhr, days, active: s.active, approx: !!s.approx, at, moonIllum: m.illum, moonAlt: r1(m.alt), moonPhaseKey: sky.moonPhaseName?.(m.phase) || null, moonRise: mr.rise || null, moonSet: mr.set || null, radiantAlt: rad ? r1(rad.alt) : null };
  return out;
}

/* ================= 날짜 ================= */
/** 오늘부터 n일 (현지) */
export function shootDays(tz, n = 3, now = new Date()) {
  const today = dateToLocal(now, tz).slice(0, 10);
  return Array.from({ length: n }, (_, k) => addDays(today, k));
}
