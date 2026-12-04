/* 촬영 라인 순수 계산 (DOM·지도 없음 → Node 테스트 가능). SPEC 4.2-2
 * 질문: 「이 날짜·시각에 해·달이 대상 뒤에 오려면 어디에 서야 하나?」
 * 대상에서 해·달 방위의 반대쪽(+180°)으로 선을 긋고, 그 선 위에서 대상 꼭대기의 겉보기 고도가 해·달 고도와 같아지는 거리를 찾는다.
 * 곡률·대기 굴절은 SkyCore.apparentAlt 모델(겉보기 고도 = atan2(Δh − d²/2R·(1−k), d), k=0.13)을 그대로 쓴다.
 * 천체·측지 함수는 인자로 받는다(sky = SkyCore 또는 같은 모양의 객체) — 테스트에서 바꿔 끼울 수 있게. */

export const TICKS_KM = [0.5, 1, 2, 5, 10];
const norm360 = (x) => ((x % 360) + 360) % 360;
const R2D = 180 / Math.PI;

/** 촬영자가 설 방향(대상 → 촬영자): 해·달 방위의 정반대 */
export const lineAzimuth = (bodyAz) => norm360(bodyAz + 180);

/** 띠 반폭(m): 거리 d에서 해·달 원반(지름 diamDeg) 안에 대상이 들어오는 좌우 폭의 절반 */
export const bandHalfWidthM = (distKm, diamDeg) => distKm * 1000 * Math.tan((diamDeg / 2) / R2D);

/** 띠 다각형: 대상 꼭짓점에서 lineAz ± 반지름 방향으로 maxKm 까지 펼친 쐐기 [{lat,lon}] (destination 은 SkyCore.destination) */
export function bandPolygon(subject, lineAz, diamDeg, maxKm, destination, steps = 8) {
  const r = diamDeg / 2, left = [], right = [];
  for (let i = 1; i <= steps; i++) {
    const d = maxKm * i / steps;
    left.push(destination(subject.lat, subject.lon, norm360(lineAz - r), d));
    right.push(destination(subject.lat, subject.lon, norm360(lineAz + r), d));
  }
  return [{ lat: subject.lat, lon: subject.lon }, ...left, ...right.reverse()];
}

/** 거리 눈금 (maxKm 이하만) */
export function ticks(subject, lineAz, maxKm, destination, list = TICKS_KM) {
  return list.filter((d) => d <= maxKm + 1e-9).map((d) => ({ distKm: d, ...destination(subject.lat, subject.lon, lineAz, d) }));
}

/** 선의 끝 길이: 꼭대기 맞춤 거리 × 1.6 (최소 2 km, 최대 60 km). 맞춤이 없으면 10 km */
export function lineLengthKm(alignKm) {
  if (!(alignKm > 0)) return 10;
  return Math.min(60, Math.max(2, Math.ceil(alignKm * 1.6)));
}

/**
 * 해·달 중심이 대상 꼭대기에 정확히 걸리는 거리(km).
 * f(d) = apparentAlt(topAsl − (ground(d) + eye), d) − bodyAlt(d)  → f(d)=0 인 첫 d (가까운 쪽부터).
 * 가까울수록 꼭대기가 높게 보이므로 f 는 대개 d 가 커질수록 줄어든다.
 * o: { topAslM, eyeM=1.6, bodyAlt: number | (dKm)=>deg, groundAt?: (dKm)=>m|null (null → groundDefault),
 *      groundDefault=0, minKm=0.05, maxKm=80, stepKm=0.05, apparentAlt }
 * → { distKm, status: "ok" | "tooClose"(그보다 가까워도 해·달이 더 높음) | "tooFar"(maxKm 안에서 못 내려옴), groundM }
 */
export function alignDistance(o) {
  const eye = o.eyeM ?? 1.6, minKm = o.minKm ?? 0.05, maxKm = o.maxKm ?? 80, g0 = o.groundDefault ?? 0;
  const alt = typeof o.bodyAlt === "function" ? o.bodyAlt : () => o.bodyAlt;
  const ground = (d) => { const v = o.groundAt ? o.groundAt(d) : null; return typeof v === "number" && isFinite(v) ? v : g0; };
  const f = (d) => o.apparentAlt(o.topAslM - ground(d) - eye, d) - alt(d);
  // 거리 사다리: 가까이는 촘촘히, 멀리는 2%씩
  let a = minKm, fa = f(a);
  if (fa <= 0) return { distKm: minKm, status: "tooClose", groundM: ground(minKm) };
  const base = o.stepKm ?? 0.05;
  while (a < maxKm) {
    const b = Math.min(maxKm, a + Math.max(base, a * 0.02)), fb = f(b);
    if (fb <= 0) {
      let lo = a, hi = b, flo = fa;
      for (let i = 0; i < 40 && hi - lo > 1e-4; i++) {
        const m = (lo + hi) / 2, fm = f(m);
        if ((fm > 0) === (flo > 0)) { lo = m; flo = fm; } else hi = m;
      }
      const d = (lo + hi) / 2;
      return { distKm: d, status: "ok", groundM: ground(d) };
    }
    a = b; fa = fb;
  }
  return { distKm: maxKm, status: "tooFar", groundM: ground(maxKm) };
}

/** 대상의 겉보기 높이(도): 꼭대기와 밑동의 겉보기 고도 차 */
export function subjectAngularHeight({ topAslM, baseAslM, standAslM, distKm, apparentAlt }) {
  return apparentAlt(topAslM - standAslM, distKm) - apparentAlt(baseAslM - standAslM, distKm);
}

/** 해·달 지름 / 대상 겉보기 높이 */
export const sizeRatio = (diamDeg, angHeightDeg) => (angHeightDeg > 0 ? diamDeg / angHeightDeg : null);

/**
 * 촬영 지점 → 대상 꼭대기 시선이 지형에 가리는지.
 * profile: [{dKm(촬영 지점에서 거리), elevM}] (대상 근처 nearSubjectKm 안은 대상 자신의 땅이라 제외)
 * → { state: "clear"|"partial"|"blocked"|"unknown", visibleFrac, maxAlt, topAlt, baseAlt }
 *   clear: 대상 높이의 75% 이상 보임 · partial: 꼭대기는 보이나 아래 일부 가림 · blocked: 꼭대기까지 가림
 */
export function occlusionAlong({ standAslM, topAslM, baseAslM, distKm, profile, apparentAlt, nearSubjectKm = 0.2, nearStandKm = 0.03 }) {
  const pts = (profile || []).filter((p) => p && isFinite(p.elevM) && p.dKm > nearStandKm && p.dKm < distKm - nearSubjectKm);
  if (!profile || !profile.length || pts.length < Math.min(3, profile.length)) return { state: "unknown" };
  const topAlt = apparentAlt(topAslM - standAslM, distKm), baseAlt = apparentAlt(baseAslM - standAslM, distKm);
  let maxAlt = -90;
  for (const p of pts) maxAlt = Math.max(maxAlt, apparentAlt(p.elevM - standAslM, p.dKm));
  const h = topAlt - baseAlt;
  const visibleFrac = h > 0 ? Math.max(0, Math.min(1, (topAlt - Math.max(maxAlt, baseAlt)) / h)) : (maxAlt < topAlt ? 1 : 0);
  const state = maxAlt >= topAlt ? "blocked" : visibleFrac >= 0.75 ? "clear" : "partial";
  return { state, visibleFrac, maxAlt, topAlt, baseAlt };
}

/** 시선 표본 거리(km): 촬영 지점에서 대상까지 n 등분 (양끝 제외) */
export function pathSamples(distKm, n = 48) {
  const out = [];
  for (let i = 1; i < n; i++) out.push(distKm * i / n);
  return out;
}

/** 선 위 점 투영: 점 p 를 대상에서 lineAz 방향 선에 투영한 거리(km)와 옆으로 벗어난 거리(km) */
export function projectOnLine(subject, lineAz, p, { bearing, distanceKm }) {
  const d = distanceKm(subject.lat, subject.lon, p.lat, p.lon);
  const da = ((bearing(subject.lat, subject.lon, p.lat, p.lon) - lineAz + 540) % 360) - 180;
  return { alongKm: d * Math.cos(da / R2D), crossKm: d * Math.sin(da / R2D) };
}

/** 지평선(minAlt) 위에 있는 분 단위 범위 [첫, 마지막] (없으면 null). samples=[{t, alt}] */
export function upRange(samples, minAlt = -0.8) {
  let a = null, b = null;
  for (const s of samples) if (s.alt > minAlt) { if (a == null) a = s.t; b = s.t; }
  return a == null ? null : [a, b];
}

/** 재생 속도(분/초): 해·달 맞추기와 같은 규칙 — 전체를 약 42초에, 최소 20/3 분/초 */
export const playSpeed = (a, b) => Math.max(20 / 3, (b - a) / 60e3 / 42);

/** 대상 꼭대기 높이(해발 m): 구조물 메시의 가장 높은 꼭짓점 + baseM */
export function landmarkTopAsl(lm, toMesh) {
  try {
    const m = toMesh(lm);
    let z = 0; for (const v of m.vertices) if (v[2] > z) z = v[2];
    return (lm.baseM || 0) + z;
  } catch { return null; }
}
