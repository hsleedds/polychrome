// 위치는 폰 안에서만(app/privacy.js) · 시험판 오류 기록(app/errlog.js) 테스트
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const here = dirname(fileURLToPath(import.meta.url));
function load(p) {
  const src = readFileSync(join(here, p), "utf8"), module = { exports: {} };
  new Function("module", "exports", src)(module, module.exports);
  return module.exports;
}
const P = await import("../app/privacy.js");

// server/functions/kma/index.ts toGrid 와 같은 식 (기상청 5 km 격자)
function toGrid(lat, lon) {
  const RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0, OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136;
  const D = Math.PI / 180, re = RE / GRID, s1 = SLAT1 * D, s2 = SLAT2 * D, olon = OLON * D, olat = OLAT * D;
  let sn = Math.tan(Math.PI * 0.25 + s2 * 0.5) / Math.tan(Math.PI * 0.25 + s1 * 0.5);
  sn = Math.log(Math.cos(s1) / Math.cos(s2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + s1 * 0.5); sf = Math.pow(sf, sn) * Math.cos(s1) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5); ro = re * sf / Math.pow(ro, sn);
  let ra = Math.tan(Math.PI * 0.25 + lat * D * 0.5); ra = re * sf / Math.pow(ra, sn);
  let th = lon * D - olon; if (th > Math.PI) th -= 2 * Math.PI; if (th < -Math.PI) th += 2 * Math.PI; th *= sn;
  return { nx: Math.floor(ra * Math.sin(th) + XO + 0.5), ny: Math.floor(ro - ra * Math.cos(th) + YO + 0.5) };
}

test("위치는 폰 안에서만: 서버로 보내는 좌표는 0.05° 칸", () => {
  assert.equal(P.SERVER_CELL_DEG, 0.05);
  assert.equal(P.roundForServer(37.5665), 37.55);
  assert.equal(P.roundForServer(126.978), 127);
  assert.equal(P.roundForServer("37.576"), 37.6);
  assert.equal(P.roundForServer(-33.8688), -33.85);
  assert.equal(P.roundForServer(-0.01), 0);
  assert.ok(Number.isNaN(P.roundForServer("abc")));
  assert.ok(Number.isNaN(P.roundForServer(null)));
  assert.equal(P.serverLatLon(37.5665, 126.978), "lat=37.55&lon=127.00");
  // 어디를 넣어도 칸 가운데에서 0.025° 안(약 2.8 km)이고, 소수 둘째 자리를 넘지 않음
  for (let i = 0; i < 500; i++) {
    const v = -90 + Math.random() * 180, r = P.roundForServer(v);
    assert.ok(Math.abs(r - v) <= 0.025 + 1e-9, `${v} → ${r}`);
    assert.ok(/^-?\d+(\.\d{1,2})?$/.test(String(r)), String(r));
  }
});

test("위치는 폰 안에서만: Open-Meteo 주소 안 좌표(여러 개 포함)를 칸으로", () => {
  const u = P.roundUrlForServer("https://api.open-meteo.com/v1/forecast?latitude=37.5665,35.1796&longitude=126.978,129.0756&hourly=temperature_2m");
  const q = new URL(u).searchParams;
  assert.equal(q.get("latitude"), "37.55,35.20");
  assert.equal(q.get("longitude"), "127.00,129.10");
  assert.equal(q.get("hourly"), "temperature_2m");
  const g = "https://geocoding-api.open-meteo.com/v1/search?name=seoul";
  assert.equal(P.roundUrlForServer(g), g);
  assert.equal(P.roundUrlForServer("not a url"), "not a url");
});

test("위치는 폰 안에서만: om 프록시로 감쌀 때만 좌표를 뭉갬", async () => {
  const O = await import("../app/om-proxy.js");
  const u = "https://api.open-meteo.com/v1/forecast?latitude=37.5665&longitude=126.978";
  O.setOmProxy(false); assert.equal(O.viaOm(u), u); // 외부 기관 직접 호출은 그대로
  O.setOmProxy(true);
  const inner = new URL(decodeURIComponent(O.viaOm(u).split("?u=")[1]));
  assert.equal(inner.searchParams.get("latitude"), "37.55");
  assert.equal(inner.searchParams.get("longitude"), "127.00");
  O.setOmProxy(false);
});

test("위치는 폰 안에서만: 기상청(kma) 호출도 0.05° — 격자는 같은 칸이거나 바로 옆 칸", async () => {
  const W = load("../core/weather-core.js");
  const seen = [];
  W.config({ kma: () => true, sbUrl: () => "https://sb.example", sbKey: () => "k", fetch: async (url) => { seen.push(url); return { ok: false, json: async () => null }; } });
  await W.kmaGet(37.5665, 126.978);
  await W.kmaGet(37.5612, 126.9810); // 같은 칸 → 다시 부르지 않음(캐시)
  assert.equal(seen.length, 1);
  assert.match(seen[0], /\/functions\/v1\/kma\?lat=37\.55&lon=127\.00$/);
  W.config({ kma: () => false, fetch: null });
  // 한국 전역에서 칸 가운데 좌표의 격자 번호가 원래 위치와 1칸 넘게 차이 나지 않음
  let same = 0, n = 0;
  for (let lat = 33.1; lat <= 38.6; lat += 0.037) for (let lon = 124.6; lon <= 130.9; lon += 0.041) {
    const a = toGrid(lat, lon), b = toGrid(P.roundForServer(lat), P.roundForServer(lon));
    assert.ok(Math.abs(a.nx - b.nx) <= 1 && Math.abs(a.ny - b.ny) <= 1, `${lat},${lon}`);
    n++; if (a.nx === b.nx && a.ny === b.ny) same++;
  }
  assert.ok(same / n > 0.3, `같은 칸 비율 ${same}/${n}`);
});

test("위치는 폰 안에서만: 앱 코드에 서버로 원래 좌표를 보내는 곳이 없음", () => {
  for (const f of ["../app/data.js", "../app/drone-zones.js", "../core/weather-core.js"]) {
    const s = readFileSync(join(here, f), "utf8");
    assert.doesNotMatch(s, /functions\/v1\/[a-z-]+\?lat=\$\{\(?\+?[\w.]+\)?\.toFixed/, f);
  }
});

test("시험판 오류 기록: 최근 20개만, 같은 오류는 횟수로, 지우기·복사 글", () => {
  const E = load("../app/errlog.js");
  const mem = new Map(), st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  assert.deepEqual(E.list(st), []);
  E.add({ msg: "x is undefined", src: "app/ui/weather.js:10:5", v: "2026.12.07", hash: "#/weather" }, st);
  E.add({ msg: "x is undefined", src: "app/ui/weather.js:10:5", v: "2026.12.07", hash: "#/weather" }, st);
  assert.equal(E.list(st).length, 1);
  assert.equal(E.list(st)[0].n, 2);
  for (let i = 0; i < 30; i++) E.add({ msg: "e" + i, src: "s", v: "v" }, st);
  const a = E.list(st);
  assert.equal(a.length, E.MAX); assert.equal(E.MAX, 20);
  assert.equal(a[a.length - 1].msg, "e29");
  E.add({ msg: "java.lang.RuntimeException: boom", src: "android", stack: "at net.raincatch.app.MainActivity", t: "2026-12-07T01:02:03Z" }, st);
  const txt = E.format(E.list(st));
  assert.match(txt, /#21 2026-12-07T01:02:03Z \[v\]|#20 2026-12-07T01:02:03Z/);
  assert.match(txt, /@ android\nat net\.raincatch/);
  E.add({ msg: "y".repeat(1000), stack: "z".repeat(5000) }, st);
  const last = E.list(st).at(-1);
  assert.ok(last.msg.length <= 301 && last.stack.length <= 1501);
  E.clear(st);
  assert.deepEqual(E.list(st), []);
  mem.set(E.KEY, "깨진 글"); assert.deepEqual(E.list(st), []);
});

test("시험판 오류 기록: 설정 카드는 기록이 있거나 관리자일 때만", async () => {
  const S = await import("../app/ui/settings.js");
  assert.equal(S.errSectionHTML([], false), "");
  assert.match(S.errSectionHTML([], true), /err-card/);
  assert.match(S.errSectionHTML([{ t: "t", msg: "m" }], false), /data-a="errCopy"[\s\S]*data-a="errClear"/);
});
