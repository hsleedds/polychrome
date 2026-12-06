/* UTM-K(EPSG:5179) ↔ WGS84 위도·경도 — 순수 함수, 의존성 없음.
 * EPSG:5179 = GRS80 타원체(≒WGS84, 차이 1 mm 미만) 횡메르카토르, 원점 위도 38°, 중앙 경선 127.5°,
 * 축척 0.9996, 동쪽 더하기 1,000,000 m, 북쪽 더하기 2,000,000 m. 도로명주소 좌표 API(entX, entY)가 이 좌표.
 * 공식: Snyder, Map Projections — A Working Manual (USGS PP 1395) 8-5 ~ 8-25. */
const A = 6378137, F = 1 / 298.257222101, K0 = 0.9996, LAT0 = 38, LON0 = 127.5, FE = 1e6, FN = 2e6;
const E2 = F * (2 - F), EP2 = E2 / (1 - E2), D = Math.PI / 180;
function meridian(phi) {
  const e4 = E2 * E2, e6 = e4 * E2;
  return A * ((1 - E2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi - (3 * E2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi) - (35 * e6 / 3072) * Math.sin(6 * phi));
}
const M0 = meridian(LAT0 * D);

/** 위도·경도 → UTM-K {x, y} (미터) */
export function wgs84ToUtmk(lat, lon) {
  const phi = lat * D, s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
  const N = A / Math.sqrt(1 - E2 * s * s), T = t * t, C = EP2 * c * c, Aa = (lon - LON0) * D * c, M = meridian(phi);
  const x = FE + K0 * N * (Aa + (1 - T + C) * Aa ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5 / 120);
  const y = FN + K0 * (M - M0 + N * t * (Aa * Aa / 2 + (5 - T + 9 * C + 4 * C * C) * Aa ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6 / 720));
  return { x, y };
}

/** UTM-K {x, y} (미터) → 위도·경도 {lat, lon} */
export function utmkToWgs84(x, y) {
  const M = M0 + (y - FN) / K0, e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const mu = M / (A * (1 - E2 / 4 - 3 * E2 * E2 / 64 - 5 * E2 ** 3 / 256));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1);
  const C1 = EP2 * c * c, T1 = t * t, N1 = A / Math.sqrt(1 - E2 * s * s), R1 = A * (1 - E2) / (1 - E2 * s * s) ** 1.5, Dd = (x - FE) / (N1 * K0);
  const lat = p1 - (N1 * t / R1) * (Dd * Dd / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * Dd ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * Dd ** 6 / 720);
  const lon = LON0 * D + (Dd - (1 + 2 * T1 + C1) * Dd ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * Dd ** 5 / 120) / c;
  return { lat: lat / D, lon: lon / D };
}
