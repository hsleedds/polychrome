// aurora-cams 테스트: data/aurora-cams.json 스키마, 유튜브/링크 규칙, 도시별 가까운 카메라 고르기, iframe 주소
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const AC = await import("../app/aurora-cams.js");
const { DEFAULT_AURORA_CITIES, DEFAULT_FLAGS } = await import("../app/config.js");
const DATA = JSON.parse(readFileSync(new URL("../data/aurora-cams.json", import.meta.url), "utf8"));
const ko = JSON.parse(readFileSync(new URL("../app/i18n/ko.json", import.meta.url), "utf8"));
const en = JSON.parse(readFileSync(new URL("../app/i18n/en.json", import.meta.url), "utf8"));

test("aurora-cams: 스키마 — 필수 필드·https·checkedAt·좌표", () => {
  assert.ok(Array.isArray(DATA.cams) && DATA.cams.length > 0);
  assert.ok(Array.isArray(DATA.unverified));
  const ids = new Set(), cityIds = new Set(DEFAULT_AURORA_CITIES.map((c) => c.id));
  for (const c of DATA.cams) {
    assert.ok(c.id && !ids.has(c.id), "unique id " + c.id); ids.add(c.id);
    assert.ok(c.name?.ko && c.name?.en, c.id + " name");
    assert.ok(c.operator, c.id + " operator");
    assert.ok(Number.isFinite(c.lat) && Math.abs(c.lat) <= 90 && Number.isFinite(c.lon) && Math.abs(c.lon) <= 180, c.id + " lat/lon");
    assert.ok(Array.isArray(c.cities) && c.cities.every((x) => cityIds.has(x)), c.id + " cities");
    assert.match(c.pageUrl, /^https:\/\/[^\s]+$/, c.id + " pageUrl https");
    assert.match(c.checkedAt, /^\d{4}-\d{2}-\d{2}$/, c.id + " checkedAt");
    assert.ok([true, false, "unknown"].includes(c.embedAllowed), c.id + " embedAllowed");
    assert.ok(["youtube", "link"].includes(c.type), c.id + " type");
    assert.equal(c.darkOnly, true);
    assert.ok(typeof c.licenseNote === "string" && c.licenseNote.length > 0);
    // 이미지 핫링크 금지 — 어떤 필드에도 이미지 주소가 없어야
    assert.ok(!/\.(jpe?g|png|gif|webp)(\?|"|$)/i.test(JSON.stringify(c)), c.id + " no image urls");
  }
});

test("aurora-cams: 유튜브/링크 규칙", () => {
  for (const c of DATA.cams) {
    if (c.type === "youtube") {
      assert.ok(c.youtube && (c.youtube.channelId || c.youtube.videoId), c.id + " needs channelId or videoId");
      if (c.youtube.channelId) assert.match(c.youtube.channelId, /^UC[A-Za-z0-9_-]{22}$/, c.id);
      if (c.youtube.videoId) assert.match(c.youtube.videoId, /^[A-Za-z0-9_-]{11}$/, c.id);
      assert.notEqual(c.embedAllowed, false, c.id + " youtube must not be embedAllowed:false");
      assert.equal(c.kind, "operator", c.id + " youtube only from the operator");
    } else {
      assert.equal(c.youtube, undefined, c.id + " link cams carry no youtube ids");
    }
    if (c.kind === "research" || c.kind === "aggregator") assert.equal(c.type, "link", c.id + " research/aggregator → link");
    if (/skylinewebcams|webcamera24|windy\.com|liveworldwebcams/i.test(c.pageUrl)) assert.equal(c.type, "link", c.id);
  }
});

test("aurora-cams: 기본 도시마다 카메라가 있고 가까운 순·최대 4개", () => {
  for (const city of DEFAULT_AURORA_CITIES) {
    const r = AC.camsForCity(DATA.cams, city);
    assert.ok(r.length >= 1 && r.length <= 4, city.id + " " + r.length);
    for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].km <= r[i].km, city.id + " sorted");
    for (const { cam, km } of r) assert.ok(cam.cities.includes(city.id) || km <= 150, city.id + " " + cam.id);
  }
  const rk = AC.camsForCity(DATA.cams, DEFAULT_AURORA_CITIES.find((c) => c.id === "au-reykjavik"));
  assert.equal(rk[0].cam.id, "aurorareykjavik-grandi");
});

test("aurora-cams: 사용자 도시 — 150 km 안 좌표 일치, 멀면 없음", () => {
  const cams = [
    { id: "a", lat: 69.0, lon: 20.0, cities: [] },
    { id: "b", lat: 70.0, lon: 30.0, cities: [] },
    { id: "c", lat: 10, lon: 10, cities: [], near: [{ lat: 69.3, lon: 20.1 }] },
    { id: "d", lat: 0, lon: 0, cities: ["x-1"] },
  ];
  const user = { id: "u-1", lat: 69.05, lon: 20.05 };
  assert.deepEqual(AC.camsForCity(cams, user).map((x) => x.cam.id), ["a", "c"]);
  assert.deepEqual(AC.camsForCity(cams, { id: "x-1", lat: 37.5, lon: 127 }).map((x) => x.cam.id), ["d"]);
  assert.deepEqual(AC.camsForCity(cams, { id: "seoul", lat: 37.5, lon: 127 }), []);
  assert.deepEqual(AC.camsForCity(null, user), []);
  const many = Array.from({ length: 9 }, (_, i) => ({ id: "m" + i, lat: 69 + i * 0.01, lon: 20, cities: [] }));
  const r = AC.camsForCity(many, { id: "z", lat: 69, lon: 20 });
  assert.equal(r.length, 4); assert.equal(r[0].cam.id, "m0");
  // 거리 함수: 위도 1° ≈ 111 km
  assert.ok(Math.abs(AC.distKm(60, 10, 61, 10) - 111.2) < 0.5);
});

test("aurora-cams: iframe 주소 — nocookie·채널 live_stream·playsinline, 링크 카메라는 없음", () => {
  const ch = AC.embedUrl({ type: "youtube", embedAllowed: true, youtube: { channelId: "UC-whuqv4HIi1O9hh9CHpPJg" } });
  assert.equal(ch, "https://www.youtube-nocookie.com/embed/live_stream?channel=UC-whuqv4HIi1O9hh9CHpPJg&autoplay=1&mute=1&playsinline=1&rel=0");
  const v = AC.embedUrl({ type: "youtube", embedAllowed: "unknown", youtube: { videoId: "exshoGpNXZk" } });
  assert.match(v, /^https:\/\/www\.youtube-nocookie\.com\/embed\/exshoGpNXZk\?.*playsinline=1/);
  assert.equal(AC.embedUrl({ type: "youtube", embedAllowed: false, youtube: { videoId: "exshoGpNXZk" } }), null);
  assert.equal(AC.embedUrl({ type: "link", pageUrl: "https://x" }), null);
  assert.equal(AC.embedUrl({ type: "youtube", youtube: { videoId: "bad id\"><x" } }), null);
  for (const c of DATA.cams.filter((x) => x.type === "youtube")) assert.ok(AC.embedUrl(c), c.id);
});

test("aurora-cams: 스위치·문구", () => {
  assert.equal(DEFAULT_FLAGS.aurora_cams, true);
  for (const k of ["title", "bright", "local", "tap", "playA11y", "source", "open", "km", "foot", "credits", "none"]) {
    assert.ok(ko["aurora.cams." + k] && en["aurora.cams." + k], k);
  }
  assert.match(ko["aurora.cams.bright"], /\{city\}.*\{time\}/);
});
