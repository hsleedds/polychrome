/* 기상특보·태풍 (HS 12-08) — 서버 함수 alerts(라운드캐스트 공용, docs/SHARED-WEATHER.md)에서 받아 날씨 화면에 띠·카드로.
 * 원칙(SPEC §11 A): 기상청 값을 출처와 함께 그대로. 우리 경보·위험 판정은 만들지 않는다.
 * 깃발 `alerts`(기본 꺼짐) — alerts 함수 배포 + 기상특보·태풍정보 활용신청 승인 뒤 켬. 실패·활용신청 전이면 조용히 숨김.
 * 위치는 폰 안에서만: 서버로는 0.05° 칸(serverLatLon)만 보낸다. */
import { SB_URL, SB_KEY } from "./config.js";
import { serverLatLon } from "./privacy.js";
import { flag, cacheGet, cachePut, tfetch } from "./data.js";

export const ALERTS_TTL_MIN = 10;
/** 태풍 카드를 보일 거리(km)·기간(시간) — 기상청 예상 진로 중심이 이 안으로 올 때만 */
export const TYPHOON_KM = 500;
export const TYPHOON_HOURS = 120;

/** 한국(특보 범위) 도시인지 — data.js isKR 과 같은 기준 */
export const isKRCity = (c) => !!c && (c.country === "KR" || (!c.country && c.lat > 33 && c.lat < 38.7 && c.lon > 124.5 && c.lon < 131));
const key = (c) => "alerts:" + serverLatLon(c.lat, c.lon);

/** 서버 응답 → 화면에 쓸 것만. 해당 없음이면 null
 *  {issuedAt, items:[{kind, kindKey, level, levelKey, match, areaText, when, preliminary}], prov, typhoons:[{name, nameEn, issuedAt, km, at, now, track}]} */
export function alertsView(j, now = new Date()) {
  if (!j || j.ok === false) return null;
  const items = Array.isArray(j.alerts) ? j.alerts.filter((a) => a && a.kind && a.level) : [];
  const end = now.getTime() + TYPHOON_HOURS * 3600e3;
  const typhoons = (Array.isArray(j.typhoons) ? j.typhoons : [])
    .filter((t) => t && t.closest && Number.isFinite(t.closest.km) && t.closest.km <= TYPHOON_KM && Date.parse(t.closest.at) <= end)
    .map((t) => ({ name: t.name || null, nameEn: t.nameEn || null, issuedAt: t.issuedAt || null, km: t.closest.km, at: t.closest.at, now: t.now || null, track: Array.isArray(t.track) ? t.track : [] }))
    .sort((a, b) => a.km - b.km);
  if (!items.length && !typhoons.length) return null;
  return { issuedAt: j.status?.issuedAt || null, prov: j.place?.prov || null, items, typhoons };
}

/** 캐시에 있는 값(화면 그릴 때) */
export function peekAlerts(city) {
  if (!flag("alerts") || !isKRCity(city)) return null;
  const c = cacheGet(key(city));
  return c ? c.v : null;
}

/** 받아 오기(10분 캐시). 꺼져 있거나 한국 밖이면 null */
export async function getAlerts(city) {
  if (!flag("alerts") || !isKRCity(city)) return null;
  const k = key(city), c = cacheGet(k, ALERTS_TTL_MIN);
  if (c?.fresh) return c.v;
  let v = null;
  try {
    const r = await tfetch(`${SB_URL}/functions/v1/alerts?${serverLatLon(city.lat, city.lon)}`, { headers: { apikey: SB_KEY } }, 7000);
    if (r.ok) v = alertsView(await r.json());
    else if (c) return c.v;
  } catch { return c ? c.v : null; }
  cachePut(k, v); // 없음(null)도 10분 기억 — 미배포·활용신청 전 반복 호출 방지
  return v;
}
