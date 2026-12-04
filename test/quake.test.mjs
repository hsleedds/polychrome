// 화산·지진 순수 계산 (app/quake-calc.js)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  distKm, normUsgs, normServer, mergeQuakes, nearestCity, savedCities, filterQuakes, bandEvents,
  isStale, checkStale, usgsVolcMap, volcanoStatus, colorRank, DAY_MS,
} from "../app/quake-calc.js";
const test = globalThis.test ?? (await import("./run.mjs")).test;

const NOW = Date.parse("2026-12-05T03:00:00Z");
const seoul = { id: "kr-11110", lat: 37.5735, lon: 126.979, country: "KR", tz: "Asia/Seoul" };
const reyk = { id: "au-reykjavik", lat: 64.1466, lon: -21.9426, country: "IS", tz: "Atlantic/Reykjavik" };
const feat = (id, mag, lat, lon, ago, extra = {}) => ({ type: "Feature", id, properties: { mag, place: id, time: NOW - ago, url: "https://earthquake.usgs.gov/earthquakes/eventpage/" + id, tsunami: 0, ...extra }, geometry: { type: "Point", coordinates: [lon, lat, 10] } });

test("quake: distKm Seoul–Busan ≈ 325 km", () => {
  const d = distKm(37.5665, 126.978, 35.1796, 129.0756);
  assert.ok(d > 315 && d < 335, String(d));
  assert.equal(Math.round(distKm(10, 10, 10, 10)), 0);
});

test("quake: normUsgs keeps valid features, drops bad ones, https links only", () => {
  const g = { features: [feat("a", 4.2, 36, 129, 3600e3, { tsunami: 1 }), { id: "bad", properties: { time: NOW }, geometry: { coordinates: [] } },
    feat("c", 3, 0, 0, 0, { url: "javascript:alert(1)" })] };
  const q = normUsgs(g);
  assert.equal(q.length, 2);
  assert.equal(q[0].tsunami, true);
  assert.equal(q[0].depthKm, 10);
  assert.equal(q[1].url, null);
  assert.deepEqual(normUsgs(null), []);
});

test("quake: normServer reads KMA + USGS items, tsunami stays unknown for KMA", () => {
  const q = normServer({ items: [
    { source: "kma", time: "2026-12-05T01:00:00Z", lat: 36.1, lon: 129.4, depthKm: 12, mag: 4.1, place: "경북 포항시 북구 북쪽 9km 지역", url: null, tsunami: null, note: "지진해일 발생 가능성 없음" },
    { source: "usgs", time: "2026-12-05T02:00:00Z", lat: 1, lon: 2, mag: 5, tsunami: true },
    { source: "usgs", time: "nope", lat: 1, lon: 2 },
  ] });
  assert.equal(q.length, 2);
  assert.equal(q[0].source, "kma"); assert.equal(q[0].tsunami, null);
  assert.equal(q[1].tsunami, true);
});

test("quake: merge dedupes ids and sorts newest first", () => {
  const a = normUsgs({ features: [feat("x", 5, 0, 0, 5000), feat("y", 5, 0, 0, 1000)] });
  const b = normUsgs({ features: [feat("x", 5, 0, 0, 5000)] });
  const m = mergeQuakes(a, b);
  assert.deepEqual(m.map((q) => q.id), ["usgs:y", "usgs:x"]);
});

test("quake: savedCities merges weather + aurora cities without near-duplicates", () => {
  const s = savedCities({ cities: [seoul], auroraCities: [reyk, { ...reyk, id: "dup" }] });
  assert.equal(s.length, 2);
  assert.equal(nearestCity({ lat: 35.1, lon: 129 }, s).city.id, "kr-11110");
  assert.equal(nearestCity({ lat: 0, lon: 0 }, []), null);
});

test("quake: filterQuakes near/world and period", () => {
  const items = mergeQuakes(normUsgs({ features: [
    feat("near-day", 3.0, 36.0, 128.5, 2 * 3600e3),          // ~220 km from Seoul
    feat("near-week", 4.6, 36.0, 128.5, 3 * DAY_MS),
    feat("far-big", 6.1, -20, -70, 5 * 3600e3),               // Chile
    feat("mid", 4.8, 33.0, 132.0, 3600e3),                     // ~700 km from Seoul
    feat("old", 7, 36, 128.5, 9 * DAY_MS),
  ] }));
  const cities = [seoul];
  const ids = (r) => r.map((x) => x.q.id.slice(5));
  assert.deepEqual(ids(filterQuakes(items, { period: "day", mode: "near", radiusKm: 300, cities, now: NOW })), ["near-day"]);
  assert.deepEqual(ids(filterQuakes(items, { period: "day", mode: "near", radiusKm: 1000, cities, now: NOW })), ["mid", "near-day"]);
  assert.deepEqual(ids(filterQuakes(items, { period: "week", mode: "near", radiusKm: 300, cities, now: NOW })).sort(), ["near-day", "near-week"]);
  assert.deepEqual(ids(filterQuakes(items, { period: "day", mode: "world", cities, now: NOW })), ["far-big"]);
  const r = filterQuakes(items, { period: "day", mode: "near", radiusKm: 300, cities, now: NOW })[0];
  assert.ok(r.near.km > 150 && r.near.km < 300);
});

test("quake: band rules — KR M4+ within 300 km, any city M6+ within 1000 km, last 24 h", () => {
  const items = normUsgs({ features: [
    feat("kr4", 4.1, 36.0, 128.5, 3600e3),       // KR, near Seoul
    feat("kr39", 3.9, 36.0, 128.5, 3600e3),      // too small
    feat("kr4old", 4.5, 36.0, 128.5, 2 * DAY_MS),// too old
    feat("jp5", 5.5, 33.0, 132.0, 3600e3),       // 700 km, M5.5 → none
    feat("jp6", 6.2, 33.0, 132.0, 3600e3),       // 700 km, M6.2 → any
    feat("is4", 4.5, 63.9, -22.4, 3600e3),       // Reykjanes M4.5 — not KR rule, below 6
    feat("is6", 6.0, 63.9, -22.4, 3600e3),       // Reykjanes M6 → any
  ] });
  const b = bandEvents(items, [seoul, reyk], NOW);
  assert.deepEqual(b.map((x) => x.q.id.slice(5)).sort(), ["is6", "jp6", "kr4"]);
  assert.equal(b.find((x) => x.q.id === "usgs:kr4").rule, "kr");
  assert.equal(b.find((x) => x.q.id === "usgs:is6").city.id, "au-reykjavik");
  // KR rule needs a KR city
  assert.equal(bandEvents(normUsgs({ features: [feat("k", 4.5, 36, 128.5, 1000)] }), [{ ...seoul, country: "" }], NOW).length, 0);
});

test("quake: stale marks", () => {
  assert.equal(isStale(NOW - 10 * 6e4, NOW), false);
  assert.equal(isStale(NOW - 31 * 6e4, NOW), true);
  assert.equal(isStale(new Date(NOW - 5 * 6e4).toISOString(), NOW), false);
  assert.equal(isStale(null, NOW), true);
  assert.equal(checkStale("2026-12-01", NOW), false);
  assert.equal(checkStale("2026-01-01", NOW), true);
  assert.equal(checkStale("", NOW), true);
});

test("quake: USGS HANS volcano records → status (live vs link), no verdicts", () => {
  const live = usgsVolcMap([
    { volcano_name: "Kilauea", vnum: "332010", sent_utc: "2026-04-28 18:54:10", alert_level: "ADVISORY", color_code: "YELLOW", notice_url: "https://volcanoes.usgs.gov/hans-public/notice/x" },
    { volcano_name: "Kilauea", vnum: "332010", sent_unixtime: 1700000000, alert_level: "WATCH", color_code: "ORANGE" }, // older → ignored
    { volcano_name: "Bad", vnum: "1", alert_level: "<script>", color_code: "PINK", notice_url: "http://x" },
  ]);
  const k = live.get("332010");
  assert.equal(k.level, "ADVISORY"); assert.equal(k.color, "YELLOW");
  assert.equal(live.get("1").level, null); assert.equal(live.get("1").url, null);
  const st = volcanoStatus({ live: "usgs", vnum: "332010" }, live, { fetchedAt: NOW - 3600e3, now: NOW });
  assert.equal(st.kind, "live"); assert.equal(st.stale, false);
  assert.equal(volcanoStatus({ live: "usgs", vnum: "332010" }, live, { fetchedAt: NOW - 2 * DAY_MS, now: NOW }).stale, true);
  const ln = volcanoStatus({ src: "jma" }, live, { checked: "2026-12-05", now: NOW });
  assert.equal(ln.kind, "link"); assert.equal(ln.stale, false);
  assert.equal(volcanoStatus({ live: "usgs", vnum: "999" }, live, { checked: "2026-12-05", now: NOW }).kind, "link");
  assert.equal(colorRank("orange"), 2); assert.equal(colorRank(null), -1);
  for (const v of Object.values(st)) assert.ok(!/safe|안전/i.test(String(v)));
});

test("quake: data/volcanoes.json is well-formed and https-only", () => {
  const j = JSON.parse(readFileSync(new URL("../data/volcanoes.json", import.meta.url), "utf8"));
  assert.match(j.checked, /^\d{4}-\d{2}-\d{2}$/);
  const ids = new Set();
  for (const v of j.volcanoes) {
    assert.ok(!ids.has(v.id)); ids.add(v.id);
    assert.ok(j.sources[v.src], v.id + " src");
    assert.ok(j.schemes[v.src], v.id + " scheme");
    assert.ok(Math.abs(v.lat) <= 90 && Math.abs(v.lon) <= 180);
    if (v.live) assert.ok(v.live === "usgs" && /^\d+$/.test(v.vnum));
    for (const l of v.links || []) assert.match(l.url, /^https:\/\//);
  }
  for (const s of Object.values(j.sources)) assert.match(s.url, /^https:\/\//);
  for (const a of j.ash) assert.match(a.url, /^https:\/\//);
  assert.ok(!/안전|\bsafe\b/i.test(JSON.stringify(j)));
});
