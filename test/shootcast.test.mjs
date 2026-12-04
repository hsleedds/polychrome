// 출사 예보 계산(app/shootcast-calc.js) 테스트
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const require = createRequire(import.meta.url);
const S = require("../core/sky-core.js");
const C = await import("../app/shootcast-calc.js");

const SEOUL = { lat: 37.5665, lon: 126.978, tz: "Asia/Seoul" };
const TROMSO = { lat: 69.6492, lon: 18.9553, tz: "Europe/Oslo" };

/** 3일치 가짜 시간별 예보 (ymd0 0시부터) */
function fakeH(ymd0, { src = () => "om", ...f } = {}) {
  const time = [], n = 72;
  for (let k = 0; k < n; k++) { const d = new Date(Date.parse(ymd0 + "T00:00:00Z") + k * 36e5); time.push(d.toISOString().slice(0, 13) + ":00"); }
  const H = { time, src: time.map((_, i) => src(i)) };
  const def = { temperature_2m: 10, dew_point_2m: 8, relative_humidity_2m: 90, wind_speed_10m: 1, cloud_cover: 50, cloud_cover_low: 10, cloud_cover_mid: 20, cloud_cover_high: 30, visibility: 20000, precipitation_probability: 0, precipitation: 0 };
  for (const [k, v] of Object.entries({ ...def, ...f })) H[k] = time.map((_, i) => (typeof v === "function" ? v(i) : v));
  return H;
}

test("shootcast: fieldSrc — 기상청 시간의 구름·시정은 기본 출처", () => {
  const H = { src: ["kma_ultra", "om"] };
  assert.equal(C.fieldSrc(H, 0, "temperature_2m", "om"), "kma_ultra");
  assert.equal(C.fieldSrc(H, 0, "cloud_cover_low", "met"), "met");
  assert.equal(C.fieldSrc(H, 1, "visibility", "om"), "om");
  assert.equal(C.fieldSrc({}, 0, "visibility", "om"), "om");
});

test("shootcast: dewFromRH (Magnus)", () => {
  assert.ok(Math.abs(C.dewFromRH(20, 50) - 9.3) < 0.2);
  assert.equal(C.dewFromRH(10, 100), 10);
  assert.equal(C.dewFromRH(null, 50), null);
});

test("shootcast: 은하수 — 서울 여름 밤은 창과 시간별 구름 행", () => {
  const ymd = "2026-07-20", H = fakeH(ymd);
  const r = C.milkyWayCard(S, SEOUL, ymd, H, "om");
  assert.ok(r.win, "창");
  assert.ok(r.rows.length >= 2);
  for (const row of r.rows) { assert.ok(row.gcAlt > 5, "중심 고도"); assert.equal(row.low, 10); assert.equal(row.src, "om"); }
  assert.deepEqual(r.srcs, ["om"]);
  assert.ok(r.moon && r.moon.illum >= 0 && r.moon.illum <= 1);
});

test("shootcast: 은하수 — 서울 12월은 창 없음 + 다음 날짜(2~3월)", () => {
  const r = C.milkyWayCard(S, SEOUL, "2026-12-05", null, "om");
  assert.equal(r.win, null);
  assert.equal(r.rows.length, 0);
  assert.ok(r.nextDate && r.nextDate > "2027-01-15" && r.nextDate < "2027-04-30", r.nextDate);
  assert.ok(S.milkyWayWindow(r.nextDate, SEOUL.lat, SEOUL.lon, SEOUL.tz));
  assert.equal(S.milkyWayWindow(addD(r.nextDate, -1), SEOUL.lat, SEOUL.lon, SEOUL.tz), null);
});
const addD = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

test("shootcast: 운해·물안개 — 해돋이 앞뒤 시간, 기상청 시간은 이슬점 환산", () => {
  const ymd = "2026-12-06";
  const H = fakeH(ymd, { src: (i) => (i < 6 ? "kma_vilage" : "om") });
  const r = C.mistCard(S, SEOUL, ymd, H, "om");
  assert.ok(r.sunrise);
  const keys = r.rows.map((x) => x.key.slice(11, 13));
  assert.ok(keys.includes("00") && keys.includes("07") && keys.includes("08"), keys.join());
  const k0 = r.rows[0];
  assert.equal(k0.tdCalc, true); assert.equal(k0.srcTd, "kma_vilage"); assert.equal(k0.srcCloud, "om");
  assert.ok(Math.abs(k0.spread - 1.5) < 0.3, String(k0.spread));
  const late = r.rows.find((x) => x.key.endsWith("08:00"));
  assert.equal(late.tdCalc, false); assert.equal(late.spread, 2); assert.equal(late.vis, 20);
  assert.ok(r.srcs.includes("kma_vilage") && r.srcs.includes("om"));
});

test("shootcast: 무지개 — 강수확률 있고 해 0~42°, 전운량 100%는 제외", () => {
  const ymd = "2026-12-06";
  // 08시·15시 비 확률, 15시는 하늘 완전히 덮임, 12시는 해 고도 ~29° (12월 서울) — 비 없음
  const H = fakeH(ymd, { precipitation_probability: (i) => (i === 8 || i === 15 || i === 9 ? 60 : 0), cloud_cover: (i) => (i === 15 ? 100 : 70) });
  const r = C.rainbowCard(S, SEOUL, ymd, H, "om");
  const ks = r.rows.map((x) => x.key.slice(11, 13));
  assert.deepEqual(ks, ["08", "09"]);
  for (const x of r.rows) { assert.ok(x.sunAlt > 0 && x.sunAlt < 42); assert.ok(Math.abs(x.topAlt - (42 - x.sunAlt)) < 0.2); assert.ok(x.antiAz > 270 || x.antiAz < 90, "아침 해 반대쪽은 서쪽"); }
  assert.ok(r.lowSunHours >= 8);
});

test("shootcast: 시정 — 3시간 간격 + 최고", () => {
  const ymd = "2026-12-06";
  const H = fakeH(ymd, { visibility: (i) => (i === 13 ? 45000 : 12000) });
  const r = C.visibilityCard(SEOUL, ymd, H, "om");
  assert.deepEqual(r.rows.map((x) => x.key.slice(11, 13)), ["06", "09", "12", "15", "18"]);
  assert.equal(r.maxVis, 45); assert.equal(r.maxKey, ymd + "T13:00");
  const none = C.visibilityCard(SEOUL, ymd, null, "om");
  assert.equal(none.rows[0].vis, null); assert.equal(none.maxVis, null);
});

test("shootcast: 노을 — 해돋이·해넘이 시각의 구름", () => {
  const ymd = "2026-12-06", H = fakeH(ymd, { cloud_cover_high: (i) => i });
  const r = C.glowCard(S, SEOUL, ymd, H, "om");
  assert.ok(r.sunrise && r.sunset && r.golden?.pm && r.blue?.am);
  assert.equal(r.rise.key, ymd + "T08:00"); // 서울 12월 해돋이 ≈ 07:35 → 08시
  assert.equal(r.rise.high, 8);
  assert.equal(r.set.key, ymd + "T17:00"); // ≈ 17:14
  const polar = C.glowCard(S, TROMSO, "2026-12-20", null, "om");
  assert.equal(polar.polar, "down"); assert.equal(polar.rise, null);
});

test("shootcast: 유성우 — 12/5 다음 극대는 쌍둥이자리, 연말 넘김은 사분의자리", () => {
  const r = C.meteorCard(S, SEOUL, "2026-12-05");
  assert.equal(r.next.key, "geminids"); assert.equal(r.next.peakYmd, "2026-12-14"); assert.equal(r.next.days, 9);
  assert.ok(r.activeNow.includes("geminids"));
  assert.ok(r.next.moonIllum >= 0 && r.next.moonIllum <= 1);
  const r2 = C.meteorCard(S, SEOUL, "2026-12-29");
  assert.equal(r2.next.key, "quadrantids"); assert.equal(r2.next.peakYmd, "2027-01-03");
  assert.ok(r2.activeNow.includes("quadrantids"));
  assert.ok(C.inActive("01-05", ["12-28", "01-12"]) && !C.inActive("02-01", ["12-28", "01-12"]));
});

test("shootcast: shootDays — 현지 오늘부터 3일", () => {
  const d = C.shootDays("Asia/Seoul", 3, new Date("2026-12-05T16:30:00Z")); // 서울 12/6 01:30
  assert.deepEqual(d, ["2026-12-06", "2026-12-07", "2026-12-08"]);
});
