// golfwx(골프장 날씨 서버 함수) 순수 로직 테스트 — server/functions/golfwx/core.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const require = createRequire(import.meta.url);
const C = await import("../server/functions/golfwx/core.js");
const B = await import("../tools/build-golfwx.mjs");
const S = require("../core/sky-core.js");

const NOW = Date.parse("2026-12-04T15:20:00+09:00");
const ymdC = (k) => k.slice(0, 10).replace(/-/g, "");
const hhC = (k) => k.slice(11, 13) + "00";
const hoursFrom = (startKey, n) => Array.from({ length: n }, (_, i) => C.kstHourKey(Date.parse(startKey + ":00:00+09:00") + i * 3600e3));
const item = (k, cat, v) => ({ fcstDate: ymdC(k), fcstTime: hhC(k), category: cat, fcstValue: String(v) });

// 초단기예보 15~20시 (17시 낙뢰)
const ULTRA = hoursFrom("2026-12-04T15", 6).flatMap((k, i) => [
  item(k, "T1H", 5 + i), item(k, "RN1", i === 1 ? "1.0mm" : "강수없음"), item(k, "WSD", 3), item(k, "VEC", 270), item(k, "REH", 60),
  item(k, "SKY", 1), item(k, "PTY", i === 1 ? 1 : 0), item(k, "LGT", i === 2 ? 1 : 0)]);
// 단기예보 오늘 15시 ~ 12-07 23시 (12-06 03시는 풍속 빠짐)
const VKEYS = hoursFrom("2026-12-04T15", 9 + 24 * 3);
const VIL = VKEYS.flatMap((k, i) => [
  item(k, "TMP", 2 + (i % 10)), item(k, "POP", k === "2026-12-05T09" ? 70 : 20), item(k, "PCP", k === "2026-12-05T09" ? "30.0~50.0mm" : "강수없음"),
  ...(k === "2026-12-06T03" ? [] : [item(k, "WSD", 4)]), item(k, "VEC", 90), item(k, "REH", 70), item(k, "SKY", 3), item(k, "PTY", 0)])
  .concat([{ fcstDate: "20261205", fcstTime: "0600", category: "TMN", fcstValue: "-3.0" }, { fcstDate: "20261205", fcstTime: "1500", category: "TMX", fcstValue: "8.0" }]);
const NCST = ["T1H:4.2", "RN1:0", "WSD:2.1", "VEC:250", "REH:55", "PTY:0"].map((x) => { const [c, v] = x.split(":"); return { baseDate: "20261204", baseTime: "1500", category: c, obsrValue: v }; });
// Open-Meteo 8일 (12-05 10시 날씨코드 95, 12-09 날별 코드 96)
const OKEYS = hoursFrom("2026-12-04T00", 24 * 8);
const OM = {
  current: { time: "2026-12-04T15:15", temperature_2m: 4.5, apparent_temperature: 1.1, relative_humidity_2m: 50, precipitation: 0, weather_code: 1, pressure_msl: 1021.3, surface_pressure: 1015.2, wind_speed_10m: 2.5, wind_direction_10m: 260, wind_gusts_10m: 6.4 },
  hourly: { time: OKEYS.map((k) => k + ":00"),
    temperature_2m: OKEYS.map(() => 9), apparent_temperature: OKEYS.map(() => 6), relative_humidity_2m: OKEYS.map(() => 80),
    precipitation_probability: OKEYS.map(() => 10), precipitation: OKEYS.map(() => 0.2),
    weather_code: OKEYS.map((k) => (k === "2026-12-05T10" ? 95 : 3)), pressure_msl: OKEYS.map(() => 1020), surface_pressure: OKEYS.map(() => 1010),
    wind_speed_10m: OKEYS.map(() => 5), wind_direction_10m: OKEYS.map(() => 180), wind_gusts_10m: OKEYS.map((k, i) => 8 + (i % 5)) },
  daily: { time: Array.from({ length: 8 }, (_, d) => C.addDaysYmd("2026-12-04", d)),
    weather_code: [3, 3, 3, 3, 3, 96, 3, 3], temperature_2m_max: [10, 11, 12, 13, 14, 15, 16, 17], temperature_2m_min: [0, 1, 2, 3, 4, 5, 6, 7],
    precipitation_sum: [0, 1, 2, 3, 4, 5, 6, 7], precipitation_probability_max: [10, 20, 30, 40, 50, 60, 70, 80],
    wind_speed_10m_max: [5, 5, 5, 5, 5, 5, 5, 5], wind_gusts_10m_max: [9, 9, 9, 9, 9, 9, 9, 9] },
};
const SITE = { id: "c1", lat: 37.5665, lon: 126.978 };
const shapeKr = (extra = {}) => C.shapeSite({ site: SITE, parts: C.PARTS, nowMs: NOW, kr: { ...C.toGrid(SITE.lat, SITE.lon), base: {} }, ncst: NCST, ultraItems: ULTRA, vilageItems: VIL, om: OM, errors: [], ...extra });

test("golfwx: 요청 검사 — 20곳 상한, 위경도 범위, parts", () => {
  const s = (n) => Array.from({ length: n }, (_, i) => ({ id: "s" + i, lat: 37, lon: 127 }));
  assert.equal(C.validateRequest({ sites: s(20) }).ok, true);
  assert.equal(C.validateRequest({ sites: s(21) }).error, "too_many_sites");
  assert.equal(C.validateRequest({ sites: [] }).error, "no_sites");
  assert.equal(C.validateRequest({ sites: [{ id: "a", lat: 91, lon: 0 }] }).error, "bad_lat");
  assert.equal(C.validateRequest({ sites: [{ id: "a", lat: 0, lon: -180.5 }] }).error, "bad_lon");
  assert.equal(C.validateRequest({ sites: [{ id: "", lat: 0, lon: 0 }] }).error, "bad_id");
  assert.equal(C.validateRequest({ sites: [{ id: "a", lat: 0, lon: 0 }], parts: ["now", "radar"] }).error, "bad_parts");
  const ok = C.validateRequest({ sites: [{ id: "a", lat: "37.5", lon: 127 }], parts: ["daily", "now"] });
  assert.deepEqual(ok.parts, ["now", "daily"]); assert.equal(ok.sites[0].lat, 37.5);
  const q = C.parseQuery("a:37.5:127.0,b:33.4:126.5", "now,hourly");
  assert.deepEqual(q.sites, [{ id: "a", lat: 37.5, lon: 127 }, { id: "b", lat: 33.4, lon: 126.5 }]);
  assert.equal(C.validateRequest(C.parseQuery("a:x:127")).error, "bad_lat");
});

test("golfwx: 격자·한국 판정·발표 시각·Open-Meteo 칸", () => {
  assert.deepEqual(C.toGrid(37.5665, 126.978), { nx: 60, ny: 127 });
  assert.equal(C.inKorea(33.38, 126.4), true);
  assert.equal(C.inKorea(35.68, 139.76), false);
  assert.deepEqual(C.baseVilage(NOW), { date: "20261204", time: "1400" });
  assert.deepEqual(C.baseVilage(Date.parse("2026-12-04T02:05:00+09:00")), { date: "20261203", time: "2300" });
  assert.deepEqual(C.baseUltra(NOW), { date: "20261204", time: "1430" });
  assert.deepEqual(C.baseNcst(NOW), { date: "20261204", time: "1400" });
  assert.deepEqual(C.omCell(37.5665, 126.978), { lat: 37.55, lon: 127, key: "37.55_127.00" });
  const u = C.omUrl("https://api.open-meteo.com/v1/forecast", [C.omCell(37.5, 127), C.omCell(33.4, 126.5)]);
  assert.match(u, /latitude=37\.50,33\.40&longitude=127\.00,126\.50/); assert.doesNotMatch(u, /apikey/);
  assert.match(C.omUrl("https://customer-api.open-meteo.com/v1/forecast", [C.omCell(1, 2)], "K"), /&apikey=K$/);
  assert.equal(C.mm("30.0~50.0mm"), 40); assert.equal(C.mm("1mm 미만"), 0.5); assert.equal(C.mm("강수없음"), 0);
});

test("golfwx: KST 형식", () => {
  assert.equal(C.kstIso(Date.parse("2026-12-04T06:00:00Z")), "2026-12-04T15:00:00+09:00");
  assert.equal(C.kstHourKey(Date.parse("2026-12-04T15:59:00Z")), "2026-12-05T00");
  assert.equal(C.kstYmd(Date.parse("2026-12-04T15:00:00Z")), "2026-12-05");
  assert.equal(C.hhmm(Date.parse("2026-12-04T22:31:40Z")), "07:32");
  assert.equal(C.addDaysYmd("2026-12-30", 3), "2027-01-02");
});

test("golfwx: 시간별 — 출처 태그, 기상청 칸 + Open-Meteo 채움", () => {
  const r = shapeKr(), H = r.hourly;
  assert.equal(H.length, 72);
  assert.equal(H[0].time, "2026-12-04T15:00:00+09:00");
  assert.equal(H[71].time, "2026-12-07T14:00:00+09:00");
  // 15시: 초단기 칸, 강수확률은 단기, 체감·돌풍·기압은 Open-Meteo
  assert.equal(H[0].src, "kma-ultra"); assert.equal(H[0].t, 5); assert.equal(H[0].wd, 270);
  assert.equal(H[0].pop, 20); assert.equal(H[0].sx.pop, "kma-vilage");
  assert.equal(H[0].feels, 6); assert.equal(H[0].gust, 8); assert.equal(H[0].p, 1020); assert.equal(H[0].psfc, 1010);
  assert.deepEqual([H[0].sx.feels, H[0].sx.gust, H[0].sx.p], ["om", "om", "om"]);
  assert.equal(H[0].lt, false); assert.equal(H[0].sx.lt, undefined);   // LGT 0 → 기상청 값
  assert.equal(H[1].pr, 1); assert.equal(H[1].code, 61);
  assert.equal(H[2].lt, true);                                          // LGT>0
  // 21시부터 단기 칸, 낙뢰는 Open-Meteo 날씨코드
  assert.equal(H[6].src, "kma-vilage"); assert.equal(H[6].ws, 4); assert.equal(H[6].lt, false); assert.equal(H[6].sx.lt, "om-code");
  const r10 = H.find((x) => x.time.startsWith("2026-12-05T10")); assert.equal(r10.lt, true); assert.equal(r10.sx.lt, "om-code");
  const r09 = H.find((x) => x.time.startsWith("2026-12-05T09")); assert.equal(r09.pr, 40); assert.equal(r09.pop, 70);
  // 기상청 칸에 빠진 풍속 → Open-Meteo 로 채우고 그 필드만 표시
  const r03 = H.find((x) => x.time.startsWith("2026-12-06T03")); assert.equal(r03.src, "kma-vilage"); assert.equal(r03.ws, 5); assert.equal(r03.sx.ws, "om"); assert.equal(r03.wd, 90);
});

test("golfwx: 지금 — 실황 + Open-Meteo(체감·돌풍·기압) + 예보 칸(강수확률·낙뢰)", () => {
  const n = shapeKr().now;
  assert.equal(n.src, "kma-ncst"); assert.equal(n.time, "2026-12-04T15:00:00+09:00");
  assert.deepEqual([n.t, n.ws, n.wd, n.rh, n.pr], [4.2, 2.1, 250, 55, 0]);
  assert.deepEqual([n.feels, n.gust, n.p, n.psfc], [1.1, 6.4, 1021.3, 1015.2]);
  assert.equal(n.sx.feels, "om"); assert.equal(n.pop, 20); assert.equal(n.sx.pop, "kma-vilage"); assert.equal(n.lt, false); assert.equal(n.sx.lt, "kma-ultra");
  // 실황 실패 → Open-Meteo current
  const m = shapeKr({ ncst: [], errors: ["kma_ncst:kma_99"] });
  assert.equal(m.now.src, "om"); assert.equal(m.now.t, 4.5); assert.equal(m.now.time, "2026-12-04T15:15:00+09:00"); assert.equal(m.error, "kma_ncst:kma_99");
});

test("golfwx: 날별 — 기상청 요약(최저·최고·확률 최대·강수 합·풍속·돌풍·낙뢰) / 4일째부터 Open-Meteo", () => {
  const D = shapeKr().daily;
  assert.equal(D.length, 7);
  const d0 = D[0];
  assert.equal(d0.date, "2026-12-04"); assert.equal(d0.src, "kma"); assert.equal(d0.partial, true); assert.equal(d0.from, "15:00");
  assert.equal(d0.tmin, 5); assert.equal(d0.tmax, 10); // 15~20시 초단기 5~10, 21~23시 단기 8~10 (남은 시간만)
  assert.equal(d0.lt, true); assert.equal(d0.sx.lt, "kma-ultra+om-code");
  assert.equal(d0.pr, 1 + 0); assert.equal(d0.gust_max, 12); assert.equal(d0.sx.gust_max, "om");
  const d1 = D[1];
  assert.equal(d1.src, "kma"); assert.equal(d1.partial, undefined);
  assert.equal(d1.tmin, -3); assert.equal(d1.sx.tmin, "kma-vilage"); assert.equal(d1.tmax, 8);
  assert.equal(d1.pop, 70); assert.equal(d1.pr, 40); assert.equal(d1.ws_max, 4); assert.equal(d1.lt, true);
  assert.equal(D[2].ws_max, 5);                     // 빠진 풍속을 Open-Meteo 로 채운 칸 포함
  assert.equal(D[3].src, "kma");                    // 12-07 0~23시 단기로 덮임
  for (const d of D.slice(4)) assert.equal(d.src, "om");
  assert.deepEqual([D[4].tmin, D[4].tmax, D[4].pop, D[4].pr, D[4].gust_max], [4, 14, 50, 4, 9]);
  assert.equal(D[5].lt, true); assert.equal(D[5].sx.lt, "om-code"); assert.equal(D[6].lt, false);
  for (const d of D) { assert.match(d.sunrise, /^\d\d:\d\d$/); assert.equal(d.sx.sunrise, "calc"); }
});

test("golfwx: 해외 코스 — 모두 Open-Meteo", () => {
  const r = C.shapeSite({ site: { id: "jp", lat: 35.68, lon: 139.76 }, parts: ["hourly", "daily"], nowMs: NOW, kr: null, om: OM, errors: [] });
  assert.equal(r.now, undefined); assert.equal(r.src.region, "intl");
  assert.ok(r.hourly.every((h) => h.src === "om")); assert.equal(r.hourly.length, 72);
  assert.equal(r.hourly[0].sx.lt, "om-code"); assert.equal(r.hourly[0].sx.t, undefined);
  assert.ok(r.daily.every((d) => d.src === "om")); assert.equal(r.daily[0].partial, undefined);
  // Open-Meteo 실패 + 기상청 없음 → 빈 칸, error 만
  const e = C.shapeSite({ site: { id: "x", lat: 35.68, lon: 139.76 }, parts: C.PARTS, nowMs: NOW, kr: null, om: null, errors: ["om_502"] });
  assert.equal(e.error, "om_502"); assert.equal(e.now, null); assert.deepEqual(e.hourly, []); assert.match(e.sun.sunrise, /^\d\d:\d\d$/);
});

test("golfwx: 일출·일몰 — SkyCore.riseSet 과 2분 이내 (서울·제주)", () => {
  const places = [[37.5665, 126.978], [33.3846, 126.4042] /* 제주 코스 예 */, [38.2, 128.6]];
  const days = ["2026-12-04", "2026-03-20", "2026-06-21", "2026-09-23", "2027-01-15"];
  for (const [la, lo] of places) for (const ymd of days) {
    const a = C.sunTimes(ymd, la, lo), b = S.riseSet("sun", ymd, la, lo, "Asia/Seoul");
    assert.ok(Math.abs(a.rise - +b.rise) <= 120e3, `rise ${ymd} ${la}: ${new Date(a.rise).toISOString()} vs ${b.rise.toISOString()}`);
    assert.ok(Math.abs(a.set - +b.set) <= 120e3, `set ${ymd} ${la}: ${new Date(a.set).toISOString()} vs ${b.set.toISOString()}`);
  }
  assert.equal(C.sunTimes("2026-06-21", 78.2, 15.6).rise, null); // 백야
});

test("golfwx: index.ts 안의 core 블록 = core.js (어긋남 방지)", () => {
  const idx = readFileSync(new URL("../server/functions/golfwx/index.ts", import.meta.url), "utf8");
  const core = readFileSync(new URL("../server/functions/golfwx/core.js", import.meta.url), "utf8");
  assert.equal(B.extract(idx), core.replace(/\n*$/, "\n"), "node tools/build-golfwx.mjs 를 실행하세요");
  assert.doesNotMatch(idx, /console\.(log|error)\([^)]*\b(lat|lon)\b/); // 좌표 로그 금지
});
