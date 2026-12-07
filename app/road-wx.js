/* 서버 함수 roadwx(기상청 CCTV 도로날씨)·obsnow(기상청 ASOS 지금 관측) — 화면 쪽 순수 도우미 (HS 12-08)
 * 네트워크는 data.js(getRoadWx·getObsNow)가, 화면은 ui/roadwx.js·ui/weather.js 가 맡는다.
 * 위치는 폰 안에서만: 서버로 가는 좌표는 모두 roundForServer(약 5 km 칸)를 거친다.
 * 값은 기관 값 그대로 + 출처. 「결빙 위험」 같은 우리 판정은 만들지 않는다(SPEC §11 A). */
import { roundForServer } from "./privacy.js";

/** 한국 안(대략) — 두 함수 모두 한국 자료뿐 */
export const inKorea = (lat, lon) => lat > 33 && lat < 38.7 && lon > 124.5 && lon < 131;

const f2 = (v) => roundForServer(v).toFixed(2);
/** roadwx 요청 경로 — 지점 모드 */
export const roadPointPath = (lat, lon, radiusKm = 20) => `/functions/v1/roadwx?lat=${f2(lat)}&lon=${f2(lon)}&radius_km=${Math.round(radiusKm)}`;
/** roadwx 요청 경로 — 가는 길 모드(출발·도착 모두 5 km 칸) */
export const roadRoutePath = (from, to) => `/functions/v1/roadwx?from=${f2(from.lat)},${f2(from.lon)}&to=${f2(to.lat)},${f2(to.lon)}`;
/** obsnow 요청 경로 */
export const obsPath = (lat, lon) => `/functions/v1/obsnow?lat=${f2(lat)}&lon=${f2(lon)}&n=1`;

/** 지금 관측 줄을 보일지: 3시간 안 관측만(공공데이터포털 길은 하루 늦을 수 있어 「지금」이라 부를 수 없음) */
export const OBS_MAX_AGE_MIN = 180;
export function obsUsable(o, nowMs = Date.now()) {
  const s = o && o.ok && Array.isArray(o.stations) ? o.stations[0] : null;
  if (!s || !s.time) return null;
  const age = Math.round((nowMs - Date.parse(s.time)) / 6e4);
  if (!Number.isFinite(age) || age < -10 || age > OBS_MAX_AGE_MIN) return null;
  if (s.t == null && s.ws == null && s.rh == null && s.rn == null) return null;
  return { ...s, age_min: age };
}

/** 표시 순서(판정 아님 — 기상청 판독 종류를 눈에 띄는 순으로): 결빙 > 눈 > 안개 > 비 */
const RANK = { ice: 4, snow: 3, fog: 2, rain: 1 };
/** roadwx 응답 → {hazards:[…], others:[…], n, mode} | null(숨김) */
export function roadView(r) {
  if (!r || !r.ok || !Array.isArray(r.points)) return null;
  const pts = r.points.filter((p) => p && p.id);
  const hazards = pts.filter((p) => RANK[p.hazard]).sort((a, b) => RANK[b.hazard] - RANK[a.hazard] || (b.wx?.level ?? 0) - (a.wx?.level ?? 0));
  const others = pts.filter((p) => !RANK[p.hazard]);
  return { mode: r.mode, n: pts.length, hazards, others, routeKm: r.route_km ?? null, buffer: r.buffer_km ?? null, radius: r.radius_km ?? null };
}
/** 지점 하나의 날씨 글자 키들: ["rw.kind.snow", "rw.level.2"] (세기 없으면 하나) */
export function wxKeys(p) {
  const k = p?.wx?.kind;
  if (!k) return [];
  const out = ["rw.kind." + (["ice", "snow", "fog", "rain", "clear"].includes(k) ? k : "other")];
  if (RANK[k] && p.wx.level >= 1 && p.wx.level <= 3) out.push("rw.level." + p.wx.level);
  return out;
}
