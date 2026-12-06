/* 위치는 폰 안에서만 (HS 12-07, 이쪽이에요 앱에서 배운 원칙 — 위치기반서비스 신고가 필요 없는 방향)
 * - 우리 서버(Supabase 함수 om·kma·air·aurora·drone-zones …)로 나가는 좌표는 폰에서 먼저 약 5 km 칸(0.05°)으로 뭉갠다.
 *   정확한 위치는 폰 밖으로 나가지 않는다. 날씨·대기질·공역은 5 km 칸이면 결과가 사실상 같다.
 * - 서버는 위치를 저장하지 않는다(캐시 키도 5 km 칸·격자 번호뿐, 사용자와 연결하지 않음).
 * - 폰에서 바로 외부 기관으로 가는 요청(Open-Meteo 직접·MET·NOAA 등)은 우리 서버가 아니므로 그대로 둔다.
 * - core/weather-core.js(기상청 kma 호출)는 일반 스크립트라 같은 식을 안에 따로 두었다(test/privacy.test.mjs가 둘이 같은지 확인).
 * 출시 전 전문가(변호사) 확인 필요. */
export const SERVER_CELL_DEG = 0.05;

/** 서버로 보낼 좌표 하나를 0.05° 칸 가운데 값으로 (소수 둘째 자리 숫자). 숫자가 아니면 NaN */
export function roundForServer(v) {
  const n = +v;
  if (v === null || v === "" || !Number.isFinite(n)) return NaN;
  const r = +(Math.round(n / SERVER_CELL_DEG) * SERVER_CELL_DEG).toFixed(2);
  return Object.is(r, -0) ? 0 : r;
}

/** 서버 주소용 "lat=37.55&lon=127.00" */
export function serverLatLon(lat, lon) {
  return `lat=${roundForServer(lat).toFixed(2)}&lon=${roundForServer(lon).toFixed(2)}`;
}

/** Open-Meteo 주소 안의 latitude·longitude(쉼표로 여러 개도)를 0.05° 칸으로 — 서버 프록시(om)로 감싸기 전에 */
export function roundUrlForServer(url) {
  let u;
  try { u = new URL(String(url)); } catch { return url; }
  let changed = false;
  for (const k of ["latitude", "longitude"]) {
    const v = u.searchParams.get(k);
    if (v == null || v === "") continue;
    const parts = v.split(",").map((s) => { const r = roundForServer(s.trim()); return Number.isFinite(r) ? r.toFixed(2) : s; });
    u.searchParams.set(k, parts.join(","));
    changed = true;
  }
  return changed ? u.toString() : String(url);
}
