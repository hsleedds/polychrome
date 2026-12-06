import assert from "node:assert/strict";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const N = await import("../server/functions/om/norm.js");
const P = await import("../app/om-proxy.js");

test("om 프록시: 5 km 칸 캐시 키·허용 주소·상용 키", () => {
  const a = N.normalize("https://api.open-meteo.com/v1/forecast?longitude=126.9790&latitude=37.5735&hourly=temperature_2m&timezone=Asia%2FSeoul");
  const b = N.normalize("https://api.open-meteo.com/v1/forecast?latitude=37.5612&longitude=126.9810&timezone=Asia%2FSeoul&hourly=temperature_2m");
  assert.equal(a.key, b.key); // 같은 칸·같은 요청 → 같은 키 (순서 무관)
  assert.match(a.key, /latitude=37\.55/); assert.match(a.key, /longitude=127\.00/);
  assert.equal(a.ttlMin, 30);
  assert.match(a.upstream, /^https:\/\/api\.open-meteo\.com\//);
  const k = N.normalize("https://api.open-meteo.com/v1/forecast?latitude=37.57&longitude=126.98&apikey=x", "SECRET");
  assert.match(k.upstream, /^https:\/\/customer-api\.open-meteo\.com\/.*apikey=SECRET/);
  assert.doesNotMatch(k.key, /apikey/);
  assert.equal(N.normalize("https://air-quality-api.open-meteo.com/v1/air-quality?latitude=1&longitude=2").ttlMin, 60);
  assert.equal(N.normalize("https://geocoding-api.open-meteo.com/v1/search?name=seoul").ttlMin, 1440);
  assert.equal(N.normalize("https://evil.example.com/v1/forecast?latitude=1&longitude=2"), null);
  assert.equal(N.normalize("https://api.open-meteo.com/v1/archive?latitude=1&longitude=2"), null);
  assert.equal(N.normalize("http://api.open-meteo.com/v1/forecast?latitude=1&longitude=2"), null);
  assert.equal(N.normalize("https://api.open-meteo.com/v1/forecast?latitude=abc&longitude=2"), null);
  assert.equal(N.normalize("https://api.open-meteo.com/v1/forecast?latitude=37.1,35.2&longitude=127,128").key.includes("latitude=37.10%2C35.20"), true);
  // 화면 쪽 스위치
  const u = "https://api.open-meteo.com/v1/forecast?latitude=1&longitude=2";
  P.setOmProxy(false); assert.equal(P.viaOm(u), u);
  P.setOmProxy(true); assert.match(P.viaOm(u), /\/functions\/v1\/om\?u=https%3A%2F%2Fapi\.open-meteo\.com/);
  assert.equal(P.viaOm("https://api.met.no/x"), "https://api.met.no/x");
  P.setOmProxy(false);
});

test("장소 검색 하루 상한 (Open-Meteo 지명만 기기당 100회, 같은 글자 재검색·관리자는 안 셈)", async () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("오프라인"); };
  const I = await import("../app/places-index.js"); I._setFetch(null);
  const S = await import("../app/place-search.js");
  assert.equal(S.SEARCH_DAILY_MAX, 100);
  mem.set("pc:placeq:v1", JSON.stringify({ d: new Date().toISOString().slice(0, 10), n: 100 }));
  assert.equal(S.searchQuota().left, 0);
  const r = await S.remotePlaces("한계시험", "ko");
  assert.equal(r.limited, true); assert.deepEqual(r.list, []);
  mem.set("pc:placeq:v1", JSON.stringify({ d: "2000-01-01", n: 99 })); // 날짜 바뀌면 다시 100
  assert.equal(S.searchQuota().left, 100);
  globalThis.fetch = realFetch;
  delete globalThis.localStorage;
});
