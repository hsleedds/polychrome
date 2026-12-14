import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const I = await import("../app/places-index.js");
const VEC = JSON.parse(readFileSync(new URL("./fixtures/places-keys.json", import.meta.url), "utf8"));

test("OSM 색인: 조각 열쇠가 파이썬(build_index.py)과 같음", () => {
  for (const [w, want] of VEC) assert.deepEqual(I.keyLevels(w), want, w);
});

test("OSM 색인: 검색어 → 가장 잘게 쪼갠 조각 하나", () => {
  assert.equal(I.shardKeyFor("남한산성", { "ko/c02": 5 }), "ko/c02");
  assert.equal(I.shardKeyFor("남한산성", { "ko/c02-00": 5, "ko/c02-01": 1 }), "ko/c02-00");
  assert.equal(I.shardKeyFor("남한산성", { "ko/sb0a8": 5, "ko/c02-01": 1 }), "ko/sb0a8");
  assert.equal(I.shardKeyFor("  Tromsø fjord", { "en/t": 1 }), "en/t");
  assert.equal(I.shardKeyFor("까치산", { "ko/c00": 1 }), "ko/c00"); // 된소리 → 예사소리 조각
  assert.equal(I.shardKeyFor("없음", { "ko/c02": 1 }), null);
  assert.equal(I.shardKeyFor("", { "x/x": 1 }), null);
});

const ROWS = [
  ["남한산성", "Namhansanseong", 37.47871, 127.18172, "hi", null, 7],
  ["남한산", "", 37.48, 127.18, "pk", 522, 5],
  ["남한산성면", "", 37.45, 127.2, "tn", null, 8],
  ["경기 남한산성 도립공원", "", 37.47, 127.19, "pa", null, 9],
  ["서남한산성길", "", 37.4, 127.1, "hi", null, 15],
  ["남산", "Namsan", 37.55, 126.99, "pk", 270, 9],
  ["남산", "", 35.8, 129.2, "pk", 466, 9],
];

test("OSM 색인 순위: 같음 > 앞부분 > 단어 앞 > 포함, 그다음 중요도·거리", () => {
  const r = I.rankPlaces(ROWS, "남한산성", null).map((x) => x.row[0]);
  assert.deepEqual(r, ["남한산성", "남한산성면", "경기 남한산성 도립공원", "서남한산성길"]);
  assert.deepEqual(I.rankPlaces(ROWS, "남한산성").map((x) => x.tier), [0, 1, 2, 3]);
  // 로마자·대소문자·띄어쓰기 무시
  assert.equal(I.rankPlaces(ROWS, "namhan sanseong")[0].row[0], "남한산성");
  // 같은 이름·같은 중요도면 기준점에 가까운 쪽
  assert.equal(I.rankPlaces(ROWS, "남산", { lat: 35.83, lon: 129.21 })[0].row[2], 35.8);
  assert.equal(I.rankPlaces(ROWS, "남산", { lat: 37.56, lon: 126.98 })[0].row[2], 37.55);
  assert.equal(I.rankPlaces(ROWS, "남", null, 3).length, 3);
});

test("OSM 색인 받기: 조각 하나만, 기기 보관, 결과 모양", async () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const got = [];
  I._setFetch(async (u) => {
    got.push(u);
    if (u.endsWith("meta.json")) return { ok: true, json: async () => ({ v: "20261207", shards: { "ko/c02": ROWS.length } }) };
    if (u.endsWith("ko/c02.json")) return { ok: true, json: async () => ROWS };
    return { ok: false, status: 404 };
  });
  const r = await I.searchOsm("남한산성", { lang: "ko", label: (g) => "[" + g + "]" });
  assert.equal(r[0].name, "남한산성"); assert.equal(r[0].src, "osm"); assert.equal(r[0].sub, "[heritage]");
  assert.equal(r[0].country, "KR"); assert.equal(r[0].tz, "Asia/Seoul");
  const p = await I.searchOsm("남한산", { lang: "en", label: (g) => g });
  assert.equal(p[0].name, "남한산"); assert.equal(p[0].sub, "peak · 522 m");
  assert.equal(got.filter((u) => u.endsWith("ko/c02.json")).length, 1); // 두 번째는 메모리에서
  assert.ok(got.every((u) => u.startsWith(I.INDEX_BASE)));
  assert.ok(mem.has("pc:osmidx:s:ko/c02") && mem.has("pc:osmidx:meta"));
  assert.deepEqual(await I.searchOsm("tromso", {}), []); // 조각 없는 글자 → 받지 않음
  assert.equal(got.length, 2);
  delete globalThis.localStorage;
  I._setFetch(null);
});

test("OSM 색인이 아직 없으면(첫 실행 전·오프라인) 조용히 [] → 랜드마크·Open-Meteo로", async () => {
  let n = 0;
  I._setFetch(async () => { n++; return { ok: false, status: 404 }; });
  assert.deepEqual(await I.searchOsm("남한산성"), []);
  assert.deepEqual(await I.searchOsm("남한산"), []); // 10분 안에는 다시 묻지 않음
  assert.equal(n, 1);
  I._setFetch(async () => { throw new Error("네트워크"); });
  assert.deepEqual(await I.searchOsm("남한산성"), []);
  I._setFetch(null);

  // place-search 전체: 색인 없음 + 랜드마크 파일 없음 → Open-Meteo 지명으로 넘어감
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (u) => {
    u = String(u); asked.push(u);
    if (u.includes("geocoding-api.open-meteo.com")) return { ok: true, json: async () => ({ results: [{ id: 1, name: "트롬쇠", latitude: 69.65, longitude: 18.96, timezone: "Europe/Oslo", country_code: "no", country: "노르웨이" }] }) };
    throw new Error("오프라인");
  };
  I._setFetch(null);
  const S = await import("../app/place-search.js");
  const r = await S.remotePlaces("트롬쇠", "ko", { unlimited: true });
  assert.equal(r.limited, false);
  assert.equal(r.list[0].name, "트롬쇠"); assert.equal(r.list[0].src, "openmeteo");
  assert.ok(asked.some((u) => u.startsWith(I.INDEX_BASE)), "색인을 먼저 물어봄");
  assert.ok(!asked.some((u) => u.includes("nominatim")), "Nominatim은 손님 경로에서 뺌");
  assert.equal(S.placeSources(r.list), "Open-Meteo Geocoding (GeoNames)");
  globalThis.fetch = realFetch;
  I._setFetch(null);
});

test("place-search: 한국에서 같은 이름을 찾으면 Open-Meteo는 부르지 않음 · 랜드마크 검색", async () => {
  const S = await import("../app/place-search.js");
  assert.equal(S.hasExact([{ name: "강릉시", short: "강릉시" }], "강릉"), true);
  assert.equal(S.hasExact([{ name: "남한산성면", tier: 1 }], "남한산성"), false);
  assert.equal(S.hasExact([{ name: "x", tier: 0 }], "남한산성"), true);
  const lib = [{ id: "lotte", name: { ko: "롯데월드타워", en: "Lotte World Tower" }, aliases: ["잠실 롯데타워"], lat: 37.5125, lon: 127.1028 }];
  assert.equal(S.matchLandmarks(lib, "롯데타워", "ko")[0].name, "롯데월드타워");
  assert.equal(S.matchLandmarks(lib, "lotte world", "en")[0].name, "Lotte World Tower");
  assert.equal(S.hasExact(S.matchLandmarks(lib, "잠실 롯데타워", "ko"), "잠실롯데타워"), true);
  assert.equal(S.usesOsm([{ src: "osm" }]), true);
});

test("골프장 이름: CC·골프장·컨트리클럽 서로 찾기, 「골프장」 묶음", () => {
  const G = [
    ["남서울컨트리클럽", "Namseoul Country Club", 37.40, 127.10, "go", null, 6],
    ["남서울대학교", "", 36.90, 127.15, "at", null, 6],
    ["레이크사이드 C.C", "", 37.30, 127.20, "go", null, 3],
    ["베어크리크 골프클럽 춘천", "", 37.80, 127.70, "go", null, 3],
  ];
  assert.equal(I.matchTier(G[0], "남서울cc"), 0);
  assert.equal(I.matchTier(G[0], "남서울 CC"), 0);
  assert.equal(I.matchTier(G[0], "남서울 골프장"), 0);
  assert.equal(I.matchTier(G[0], "namseoul cc"), 0);
  assert.equal(I.matchTier(G[2], "레이크사이드 컨트리클럽"), 0);
  assert.equal(I.matchTier(G[2], "레이크사이드cc"), 0);
  assert.equal(I.matchTier(G[3], "베어크리크cc"), 1);
  assert.equal(I.matchTier(G[1], "남서울cc"), -1); // 골프장이 아닌 곳은 꼬리말을 떼지 않음
  assert.equal(I.rankPlaces(G, "남서울 골프")[0].row[0], "남서울컨트리클럽");
  assert.equal(I.KIND_GROUP.go, "golf");
});

test("지역 추가: OSM 골프장 결과 → 도시 모양(같은 이름 두 점은 하나, 시·군·구와 겹치면 뺌)", async () => {
  const { osmToCities } = await import("../app/ui/search.js");
  const osm = [{ id: "o-1", nko: "남부CC", nen: "남부CC", lat: 37.262, lon: 127.125, sub: "골프장" }, { id: "o-2", nko: "남부CC", nen: "남부CC", lat: 37.263, lon: 127.126, sub: "골프장" },
    { id: "o-3", nko: "수원시", nen: "Suwon", lat: 37.26, lon: 127.03, sub: "도시" }];
  const r = osmToCities(osm, [{ lat: 37.263, lon: 127.028 }]);
  assert.equal(r.length, 1); assert.equal(r[0].name_ko, "남부CC"); assert.equal(r[0].country, "KR"); assert.equal(r[0].tz, "Asia/Seoul");
});
