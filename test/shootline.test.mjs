// 촬영 라인 순수 계산(app/shootline-calc.js) 테스트: 선 방향, 띠 폭, 꼭대기 맞춤 거리(곡률·굴절 포함), 거리 눈금, 가림
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  lineAzimuth, bandHalfWidthM, bandPolygon, ticks, alignDistance, subjectAngularHeight, sizeRatio,
  occlusionAlong, projectOnLine, upRange, playSpeed, lineLengthKm, landmarkTopAsl, TICKS_KM,
} from "../app/shootline-calc.js";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const require = createRequire(import.meta.url);
const SK = require("../core/sky-core.js");
const LC = require("../core/landmark-core.js");
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ""} got ${a}, want ${b} ±${tol}`);
const R = 6371008.8;

test("shootline: 선 방향 = 해·달 방위 + 180°", () => {
  assert.equal(lineAzimuth(90), 270);
  assert.equal(lineAzimuth(250), 70);
  assert.equal(lineAzimuth(180), 0);
  assert.equal(lineAzimuth(-10), 170);
  // SkyCore.shootingLine 과 같은 방향
  const d = new Date("2026-12-24T09:30:00Z");
  const sl = SK.shootingLine({ lat: 37.5125, lon: 127.1028, topM: 573, baseM: 18 }, "sun", d, { maxKm: 1 });
  near(lineAzimuth(sl.az), sl.lineAz, 1e-9);
});

test("shootline: 띠 폭 = 해·달 지름만큼 벌어지는 쐐기", () => {
  // 0.5° 지름 → 1 km 에서 반폭 4.36 m (전체 8.7 m), 10 km 에서 43.6 m
  near(bandHalfWidthM(1, 0.5), 4.3633, 1e-3);
  near(bandHalfWidthM(10, 0.5), 43.633, 1e-2);
  near(bandHalfWidthM(2, 0.53) * 2, 2000 * 2 * Math.tan(0.265 * Math.PI / 180), 1e-9);
  const s = { lat: 37.5, lon: 127 };
  const poly = bandPolygon(s, 90, 0.5, 10, SK.destination, 4);
  assert.equal(poly.length, 1 + 8);
  assert.deepEqual(poly[0], s);
  // 끝 두 모서리 사이 거리 ≈ 2 × 반폭
  const a = poly[4], b = poly[5];
  near(SK.distanceKm(a.lat, a.lon, b.lat, b.lon) * 1000, 2 * bandHalfWidthM(10, 0.5), 0.5);
  // 각 모서리는 대상에서 lineAz ± 0.25°
  near(SK.bearing(s.lat, s.lon, a.lat, a.lon), 89.75, 0.01);
  near(SK.bearing(s.lat, s.lon, b.lat, b.lon), 90.25, 0.01);
});

test("shootline: 거리 눈금 0.5/1/2/5/10 km (선 길이 안만)", () => {
  assert.deepEqual(TICKS_KM, [0.5, 1, 2, 5, 10]);
  const s = { lat: 37.55, lon: 126.99 };
  const tk = ticks(s, 45, 6, SK.destination);
  assert.deepEqual(tk.map((x) => x.distKm), [0.5, 1, 2, 5]);
  for (const x of tk) {
    near(SK.distanceKm(s.lat, s.lon, x.lat, x.lon), x.distKm, 1e-6);
    near(SK.bearing(s.lat, s.lon, x.lat, x.lon), 45, 0.01);
  }
  assert.equal(ticks(s, 45, 12, SK.destination).length, 5);
  assert.equal(lineLengthKm(null), 10);
  assert.equal(lineLengthKm(0.5), 2);
  assert.equal(lineLengthKm(3.2), 6);
  assert.equal(lineLengthKm(100), 60);
});

test("shootline: 꼭대기 맞춤 거리 — 평지는 atan, 곡률·굴절 반영", () => {
  const apparentAlt = SK.apparentAlt;
  // 평지 근사: 높이 250 m, 해 고도 5° → d ≈ 250/tan5° = 2.857 km (곡률 낙차 ~0.5 m 라 거의 같음)
  const r = alignDistance({ topAslM: 251.6, eyeM: 1.6, bodyAlt: 5, apparentAlt });
  assert.equal(r.status, "ok");
  near(r.distKm, 0.25 / Math.tan(5 * Math.PI / 180), 0.01);
  // 정의 확인: 그 거리에서 꼭대기 겉보기 고도 = 해 고도
  near(apparentAlt(250, r.distKm), 5, 1e-3);
  // 낮은 고도(0.3°): 곡률 낙차가 커서 평지 공식보다 가까워야 함
  const lo = alignDistance({ topAslM: 556, eyeM: 1.6, bodyAlt: 0.3, apparentAlt, groundDefault: 18 });
  assert.equal(lo.status, "ok");
  const flat = (556 - 18 - 1.6) / 1000 / Math.tan(0.3 * Math.PI / 180);
  assert.ok(lo.distKm < flat, `곡률이면 더 가까움 ${lo.distKm} < ${flat}`);
  near(apparentAlt(556 - 18 - 1.6, lo.distKm), 0.3, 1e-3);
  // 직접 확인: Δh − d²/(2R)(1−0.13) = d·tan(0.3°)
  const d = lo.distKm * 1000;
  near(536.4 - d * d / (2 * R) * 0.87, d * Math.tan(0.3 * Math.PI / 180), 0.05);
  // 촬영 지점이 높으면(지형) Δh 가 작아져 맞춤 거리가 더 가까워짐
  const hi = alignDistance({ topAslM: 556, eyeM: 1.6, bodyAlt: 0.3, apparentAlt, groundAt: () => 200 });
  assert.ok(hi.distKm < lo.distKm);
  assert.equal(hi.groundM, 200);
  // 해가 대상보다 높이 있으면(가까이 가도 못 맞춤) → tooClose, 지평선 아래면 → tooFar
  assert.equal(alignDistance({ topAslM: 30, bodyAlt: 40, apparentAlt }).status, "tooClose");
  assert.equal(alignDistance({ topAslM: 30, bodyAlt: -1, apparentAlt, maxKm: 40 }).status, "tooFar");
  // 함수형 bodyAlt (거리에 따라 고도가 바뀌는 달 시차 흉내)
  const f = alignDistance({ topAslM: 251.6, bodyAlt: (dk) => 5 + 0.001 * dk, apparentAlt });
  near(apparentAlt(250, f.distKm), 5 + 0.001 * f.distKm, 1e-3);
});

test("shootline: SkyCore.shootingLine 의 bestDistKm 와 일치", () => {
  const target = { lat: 37.5512, lon: 126.9883, topM: 479.7, baseM: 243 };
  const date = new Date("2026-12-04T07:40:00Z"); // 16:40 KST, 해 고도 ≈ 5°
  const sl = SK.shootingLine(target, "sun", date, { maxKm: 40, stepKm: 0.05, observerEyeM: 1.6 });
  assert.ok(sl.alt > 3 && sl.alt < 7);
  const r = alignDistance({ topAslM: target.topM, eyeM: 1.6, bodyAlt: sl.alt, apparentAlt: SK.apparentAlt, maxKm: 40 });
  assert.equal(r.status, "ok");
  near(r.distKm, sl.bestDistKm, 0.06);
});

test("shootline: 크기 비율·대상 겉보기 높이", () => {
  const h = subjectAngularHeight({ topAslM: 573, baseAslM: 18, standAslM: 20, distKm: 5, apparentAlt: SK.apparentAlt });
  near(h, Math.atan2(553, 5000) * 180 / Math.PI - Math.atan2(-2, 5000) * 180 / Math.PI, 0.01);
  near(sizeRatio(0.5, 2), 0.25, 1e-12);
  assert.equal(sizeRatio(0.5, 0), null);
});

test("shootline: 시선 가림 — 보임/일부/가림/자료 없음", () => {
  const A = SK.apparentAlt;
  const prof = (elev) => Array.from({ length: 20 }, (_, i) => ({ dKm: 0.25 * (i + 1), elevM: elev(0.25 * (i + 1)) }));
  const base = { standAslM: 20, topAslM: 300, baseAslM: 20, distKm: 5, apparentAlt: A };
  assert.equal(occlusionAlong({ ...base, profile: prof(() => 15) }).state, "clear");
  const p = occlusionAlong({ ...base, profile: prof((d) => (Math.abs(d - 2.5) < 0.1 ? 120 : 15)) });
  assert.equal(p.state, "partial");
  assert.ok(p.visibleFrac > 0 && p.visibleFrac < 0.75);
  assert.equal(occlusionAlong({ ...base, profile: prof((d) => (Math.abs(d - 2.5) < 0.1 ? 250 : 15)) }).state, "blocked");
  assert.equal(occlusionAlong({ ...base, profile: [] }).state, "unknown");
  assert.equal(occlusionAlong({ ...base, profile: prof(() => NaN) }).state, "unknown");
  // 대상 바로 앞(200 m 안)의 높은 땅은 대상 자신으로 보고 무시
  assert.equal(occlusionAlong({ ...base, profile: prof((d) => (d >= 4.9 ? 280 : 15)) }).state, "clear");
});

test("shootline: 선 투영·지평선 위 범위·재생 속도·구조물 꼭대기", () => {
  const s = { lat: 37.5, lon: 127 };
  const p = SK.destination(s.lat, s.lon, 120, 3);
  const pr = projectOnLine(s, 120, p, SK);
  near(pr.alongKm, 3, 1e-6); near(pr.crossKm, 0, 1e-6);
  const q = SK.destination(s.lat, s.lon, 130, 3);
  assert.ok(projectOnLine(s, 120, q, SK).crossKm > 0.4);
  assert.deepEqual(upRange([{ t: 0, alt: -3 }, { t: 1, alt: 1 }, { t: 2, alt: 5 }, { t: 3, alt: -2 }]), [1, 2]);
  assert.equal(upRange([{ t: 0, alt: -3 }]), null);
  near(playSpeed(0, 10 * 3600e3), 600 / 42, 1e-9);
  assert.equal(playSpeed(0, 60e3), 20 / 3);
  const lw = LC.findLandmark("lotte-world-tower");
  near(landmarkTopAsl(lw, LC.toMesh), 18 + 555.7, 0.01);
});
