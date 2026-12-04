// 드론 화면 순수 계산: 시간별 표 정리, 「내 기준」 색칠, 고도·기준 값 정리, 규정 JSON 스키마
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const C = await import("../app/drone-calc.js");
const RULES = JSON.parse(readFileSync(new URL("../data/drone/rules.json", import.meta.url), "utf8"));
const KO = JSON.parse(readFileSync(new URL("../app/i18n/ko.json", import.meta.url), "utf8"));
const EN = JSON.parse(readFileSync(new URL("../app/i18n/en.json", import.meta.url), "utf8"));

function fakeHourly(n = 48, start = "2026-12-05T00:00") {
  const time = [], h = {};
  for (const k of C.OM_HOURLY) h[k] = [];
  const d0 = Date.parse(start + ":00Z");
  for (let i = 0; i < n; i++) {
    time.push(new Date(d0 + i * 36e5).toISOString().slice(0, 16));
    for (const k of C.OM_HOURLY) h[k].push(k.startsWith("wind_speed") ? i / 2 : k.startsWith("wind_direction") ? 270 : i);
  }
  h.wind_gusts_10m[5] = null; // 빠진 값
  return { time, ...h };
}

test("drone-calc: 시간별 표 — 지금 시각부터 24시간, 값 그대로", () => {
  const rows = C.shapeHourly(fakeHourly(), "2026-12-05T10:37");
  assert.equal(rows.length, 24);
  assert.equal(rows[0].time, "2026-12-05T10:00");
  assert.equal(rows[0].wind[10].speed, 5);
  assert.equal(rows[0].wind[180].dir, 270);
  assert.equal(rows[0].temp, 10);
  assert.equal(rows[23].time, "2026-12-06T09:00");
  const early = C.shapeHourly(fakeHourly(), "2026-12-05T05:10");
  assert.equal(early[0].gust, null);
  // 끝 근처면 남은 시간만
  assert.equal(C.shapeHourly(fakeHourly(30), "2026-12-06T01:00").length, 5);
  // 자료 없음
  assert.deepEqual(C.shapeHourly(null, "2026-12-05T10:00"), []);
  assert.deepEqual(C.shapeHourly({ time: [] }, "2026-12-05T10:00"), []);
  assert.deepEqual(C.shapeHourly(fakeHourly(5), "2027-01-01T00:00"), []);
});

test("drone-calc: 내 기준 색칠은 기준을 넘을 때만", () => {
  assert.equal(C.overLimit(10, 10), false);
  assert.equal(C.overLimit(10.1, 10), true);
  assert.equal(C.overLimit(null, 10), false);
  assert.equal(C.overLimit(NaN, 10), false);
  const rows = C.shapeHourly(fakeHourly(), "2026-12-05T00:00");
  // 상층 풍속 i/2, 돌풍 i → 기준 10: i=11 부터 돌풍이 넘음
  assert.equal(C.rowOver(rows[10], 10), false);
  assert.equal(C.rowOver(rows[11], 10), true);
  assert.equal(C.rowOver({ wind: {}, gust: null }, 10), false);
});

test("drone-calc: 고도·기준 값 정리와 가까운 예보 높이", () => {
  assert.equal(C.clampAlt(-5), 0);
  assert.equal(C.clampAlt(999), 150);
  assert.equal(C.clampAlt("abc"), C.ALT_DEFAULT);
  assert.equal(C.clampLimit(0), C.LIMIT_DEFAULT);
  assert.equal(C.clampLimit(100), 40);
  assert.equal(C.clampLimit("7.25"), 7.3);
  assert.equal(C.nearestLevel(0), 10);
  assert.equal(C.nearestLevel(100), 80);
  assert.equal(C.nearestLevel(101), 120);
  assert.equal(C.nearestLevel(150), 120);
  assert.equal(C.nearestLevel(160), 180);
  assert.equal(C.fmt(null), "–");
  assert.equal(C.fmt(3.26, 1), "3.3");
  assert.equal(C.visKm(24140), "24");
  assert.equal(C.visKm(850), "0.9");
  assert.equal(C.dir16(359), 0);
  const u = C.omDroneUrl(37.5, 127, "Asia/Seoul");
  assert.match(u, /wind_speed_unit=ms/);
  assert.match(u, /wind_speed_120m/);
  assert.match(u, /timezone=Asia%2FSeoul/);
});

test("drone-calc: 규정 JSON 스키마 — 7개 나라, 항목마다 https 출처, 판정 문구 없음", () => {
  assert.deepEqual(C.validateRules(RULES), []);
  assert.equal(RULES.checkedAt, "2026-12-05");
  for (const cc of C.RULE_COUNTRIES) assert.ok(RULES.countries[cc].bullets.length >= 3, cc);
  // 검사기가 잘못된 자료를 잡는지
  const bad = JSON.parse(JSON.stringify(RULES));
  delete bad.countries.IS;
  bad.countries.KR.bullets[0].src = "http://x";
  bad.countries.JP.bullets[0].ko = "비행 가능";
  bad.countries.US.bullets[0].topic = "weather";
  const e = C.validateRules(bad);
  assert.ok(e.includes("missing IS"));
  assert.ok(e.some((x) => x.startsWith("KR.bullets[0].src")));
  assert.ok(e.some((x) => x.includes("verdict")));
  assert.ok(e.some((x) => x.startsWith("US.bullets[0].topic")));
  assert.deepEqual(C.validateRules(null), ["not an object"]);
  assert.deepEqual(C.orderCountries("NO").slice(0, 2), ["NO", "KR"]);
  assert.equal(C.orderCountries(null).length, 7);
});

test("drone: 문구 — ko·en 모두 있고 「비행 가능」 단정이 없음", () => {
  const keys = Object.keys(KO).filter((k) => k.startsWith("dr."));
  assert.ok(keys.length > 30);
  for (const k of keys) assert.ok(k in EN, "en missing " + k);
  for (const tp of C.RULE_TOPICS) assert.ok(`dr.topic.${tp}` in KO && `dr.topic.${tp}` in EN, tp);
  for (const k of keys) assert.ok(!/비행\s*가능|비행하기 좋/.test(KO[k]), k);
  assert.equal(KO["dr.partial"], "정적 자료 — 원전·R구역·군 비행장 일부 미포함, 드론 원스톱에서 꼭 확인");
});

test("drone: 허가 안내 — guides.json 스키마·검색 주소", () => {
  const G = JSON.parse(readFileSync(new URL("../data/drone/guides.json", import.meta.url), "utf8"));
  for (const k of G.order) {
    const g = G.guides[k]; assert.ok(g, k);
    for (const L of ["ko", "en"]) {
      const s = C.shapeGuide(g, L);
      assert.ok(s.title && s.when.length && s.steps.length && s.search, k + L);
      for (const l of s.links) assert.match(l.url, /^https:\/\//);
    }
    assert.ok(KO["dr.g." + k] && EN["dr.g." + k], "i18n " + k);
  }
  assert.equal(C.guideSearchUrl("{place} 드론 촬영 허가", "ko", "남한산성"), "https://search.naver.com/search.naver?query=" + encodeURIComponent("남한산성 드론 촬영 허가"));
  assert.match(C.guideSearchUrl("x", "en"), /^https:\/\/www\.google\.com\/search\?q=x$/);
  const f = C.foreignGuide(RULES.countries.NO, "ko");
  assert.ok(f.steps.length && f.steps[0].topic === "foreigner" && f.links.length);
});

test("place-search: Nominatim 결과 모양·중복 제거", async () => {
  const S = await import("../app/place-search.js");
  const r = S.shapeNominatim([
    { lat: "37.4787", lon: "127.1817", name: "남한산성", display_name: "남한산성, 남한산성면, 광주시, 경기도, 12345, 대한민국", osm_type: "way", osm_id: 1, address: { country_code: "kr" } },
    { lat: "x", lon: "1" },
  ]);
  assert.equal(r.length, 1);
  assert.equal(r[0].name, "남한산성"); assert.equal(r[0].country, "KR");
  assert.equal(r[0].sub, "남한산성면, 광주시, 경기도");
  const d = S.dedupePlaces([{ name: "A", lat: 1, lon: 1 }, { name: "B", lat: 1.001, lon: 1.001 }, { name: "A", lat: 1.02, lon: 1 }, { name: "C", lat: 2, lon: 2 }]);
  assert.deepEqual(d.map((x) => x.name), ["A", "C"]);
});
