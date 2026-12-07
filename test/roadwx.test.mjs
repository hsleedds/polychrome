// roadwx(CCTV 도로날씨)·obsnow(지금 관측) 순수 로직 시험.
// 응답 예시(test/fixtures/roadwx|obsnow)는 문서(공공데이터포털 15057966·15057210, 기상청 API허브)의 칸 이름으로 손으로 만든 것 —
// 실제 응답과 다를 수 있음(확인 필요). 첫 실제 응답을 받으면 fixtures 에 덧붙여 시험할 것. CCTV 번호·좌표는 시험용.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const fx = (p) => readFileSync(new URL("./fixtures/" + p, import.meta.url), "utf8");
const G = await import("../server/functions/_shared/geo.js");
const D = await import("../server/functions/_shared/dgk.js");
const R = await import("../server/functions/_shared/roadwx-core.js");
const O = await import("../server/functions/_shared/obsnow-core.js");
const { diffs } = await import("../tools/sync-shared.mjs");

test("roadwx·obsnow: 함수 폴더 복사본이 _shared 원본과 같다", () => {
  assert.deepEqual(diffs().filter((x) => /^(roadwx|obsnow)\//.test(x)), [], "node tools/sync-shared.mjs 실행 필요");
});

test("roadwx: stations.js 가 data/road-cctv.json 과 같다", async () => {
  const B = await import("../tools/build-road-cctv.mjs");
  assert.equal(readFileSync(new URL("../server/functions/roadwx/stations.js", import.meta.url), "utf8"), B.stationsJs(B.readList()), "node tools/build-road-cctv.mjs 실행 필요");
});

test("obsnow: 관측소 목록 = data/asos-stations.json", async () => {
  const S = await import("../server/functions/_shared/asos-stations.js");
  const j = JSON.parse(readFileSync(new URL("../data/asos-stations.json", import.meta.url), "utf8"));
  assert.deepEqual(S.ASOS_STATIONS.map((x) => [x.stn, x.name_ko, x.lat, x.lon]), j.map((x) => [x.stn, x.name_ko, x.lat, x.lon]));
});

test("geo: 거리·가까운 순·선분 근처", () => {
  assert.ok(Math.abs(G.distKm(37.5665, 126.978, 35.1796, 129.0756) - 325) < 5); // 서울–부산 약 325 km
  assert.equal(G.cell(37.5735), 37.55); assert.equal(G.cell(-0.01), 0);
  assert.deepEqual(G.parsePair("37.55, 127.00"), { lat: 37.55, lon: 127 });
  assert.equal(G.parsePair("abc,1"), null); assert.equal(G.parsePair("95,1"), null);
  const list = [{ id: "a", lat: 37.5, lon: 127.0 }, { id: "b", lat: 37.6, lon: 127.0 }, { id: "c", lat: 38.5, lon: 127.0 }];
  assert.deepEqual(G.nearest(list, 37.55, 127.0, { radiusKm: 20 }).map((x) => x.id).sort(), ["a", "b"]);
  // 서울(37.55,127.0) → 강릉(37.75,128.9): 길 가운데 근처 점은 들어가고, 3 km 넘게 벗어난 점은 빠짐
  const a = { lat: 37.55, lon: 127.0 }, b = { lat: 37.75, lon: 128.9 };
  const mid = { id: "m", lat: 37.65, lon: 127.95 }, off = { id: "o", lat: 37.80, lon: 127.95 };
  const r = G.alongSegment([off, mid], a, b, { bufferKm: 3 });
  assert.deepEqual(r.map((x) => x.id), ["m"]);
  assert.ok(r[0].along_km > 70 && r[0].along_km < 100);
  // 출발점 뒤쪽은 선분 끝으로 잘림 → 출발점에서의 거리
  assert.ok(G.segmentOffset({ lat: 37.55, lon: 126.9 }, a, b).off_km > 8);
});

test("dgk: 공공데이터포털 응답 판독 (정상·자료 없음·미승인·한도)", () => {
  const ok = D.readDgk(fx("roadwx/dgk-cctv.json"));
  assert.equal(ok.status, "ok"); assert.equal(ok.items.length, 2);
  assert.equal(D.readDgk(fx("roadwx/dgk-nodata.json")).status, "no_data");
  assert.equal(D.readDgk(fx("roadwx/not-registered.xml")).status, "not_approved");
  assert.equal(D.readDgk("Unauthorized", 401).status, "not_approved");
  assert.equal(D.readDgk('{"response":{"header":{"resultCode":"20","resultMsg":"SERVICE_ACCESS_DENIED_ERROR"}}}').status, "not_approved");
  assert.equal(D.readDgk('{"response":{"header":{"resultCode":"22","resultMsg":"LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR"}}}').status, "limited");
  assert.equal(D.hubStatus("#START7777\n1,2", 200), "ok");
  assert.equal(D.hubStatus("인증키가 유효하지 않습니다", 200), "not_approved");
  assert.equal(D.hubStatus("", 403), "not_approved");
  assert.equal(D.num("-9.0", [-9]), null); assert.equal(D.num("-9.0"), -9); assert.equal(D.num(""), null);
  assert.equal(D.kstIso("20261208", "700"), "2026-12-08T07:00+09:00");
  assert.equal(D.kstIso("2026-12-07 23:00"), "2026-12-07T23:00+09:00");
  assert.equal(D.kstIso("2026120814"), "2026-12-08T14:00+09:00");
});

test("roadwx: 코드·글자 읽기 (판정 없이 기상청 코드 그대로)", () => {
  assert.deepEqual(R.codeInfo("32"), { kind: "snow", level: 2, code: "32" });
  assert.deepEqual(R.codeInfo("0"), { kind: "clear", level: 0, code: "00" });
  assert.equal(R.codeInfo("13").kind, "fog"); assert.equal(R.codeInfo("21").kind, "rain"); assert.equal(R.codeInfo("45"), null);
  assert.equal(R.nameInfo("눈").kind, "snow"); assert.equal(R.nameInfo("강한 눈").level, 3);
  assert.equal(R.nameInfo("결빙").kind, "ice"); assert.equal(R.nameInfo("안개").kind, "fog"); assert.equal(R.nameInfo("맑음").kind, "clear");
});

test("roadwx: API허브 CSV → CCTV별 최신 한 줄 · 가까운 지점 · 가는 길", () => {
  const rows = R.parseHubCctv(fx("roadwx/hub-cctv.csv"));
  assert.equal(rows.length, 5); // 좌표 없는 줄 빠짐
  const seoul = rows.find((x) => x.id === "0500C00001");
  assert.equal(seoul.time, "2026-12-08T14:20+09:00"); assert.equal(seoul.wh, "21"); // 최신 줄
  // 지점 모드: 서울 근처 20 km
  const q = R.parseQuery(new URLSearchParams("lat=37.4612&lon=127.0399"));
  assert.deepEqual([q.mode, q.lat, q.lon, q.radiusKm], ["point", 37.45, 127.05, 20]);
  const now = Date.parse("2026-12-08T14:30+09:00");
  const byId = new Map(rows.map((x) => [x.id, x]));
  const pts = R.selectStations(rows, q).map((st) => R.shapePoint(st, byId.get(st.id), now));
  const res = R.buildResult(q, pts, { via: "hub", nowMs: now });
  assert.equal(res.ok, true); assert.equal(res.source, "kma-cctv-roadwx");
  assert.equal(res.points[0].id, "0500C00001"); assert.equal(res.points[0].wx.kind, "rain"); assert.equal(res.points[0].age_min, 10);
  assert.equal(res.points[0].surface, null); // 노면 상태는 이 자료에 없음
  // 가는 길: 서울 → 강릉, 대관령 눈·횡성 안개가 위험 목록에
  const qr = R.parseQuery(new URLSearchParams("from=37.46,127.04&to=37.75,128.87"));
  assert.equal(qr.mode, "route");
  const along = R.selectStations(rows, qr).map((st) => R.shapePoint(st, byId.get(st.id), now));
  const rr = R.buildResult(qr, along, { via: "hub", nowMs: now });
  const ids = rr.points.map((p) => p.id);
  assert.ok(ids.includes("0500C00003") && ids.includes("0500C00004"));
  assert.ok(!ids.includes("0500C00002")); // 용인은 직선에서 3 km 넘게 벗어남
  assert.deepEqual(rr.hazards.slice(0, 2), ["0500C00003", "0500C00004"]); // 눈 > 안개 순
  assert.equal(rr.points.find((p) => p.id === "0500C00003").hazard, "snow");
  // 순서: 출발 → 도착
  const al = rr.points.map((p) => p.along_km); assert.deepEqual(al, [...al].sort((a, b) => a - b));
});

test("roadwx: 요청 검사·공공데이터포털 항목·실패 모양", () => {
  assert.equal(R.parseQuery(new URLSearchParams("lat=x&lon=1")).error, "bad_latlon");
  assert.equal(R.parseQuery(new URLSearchParams("lat=37&lon=127&radius_km=999")).radiusKm, 50);
  assert.equal(R.parseQuery(new URLSearchParams("from=37,127")).error, "bad_route");
  assert.equal(R.parseQuery(new URLSearchParams("from=33.5,126.5&to=38.2,128.6")).error, undefined);
  assert.equal(R.parseQuery(new URLSearchParams("from=33.5,126.5&to=45,131")).error, "route_too_long");
  assert.equal(R.parseQuery(new URLSearchParams("link=2370012300")).mode, "link");
  assert.equal(R.parseQuery(new URLSearchParams("link=abc")).error, "bad_link");
  const obs = R.parseDgkItems(D.readDgk(fx("roadwx/dgk-cctv.json")).items);
  assert.deepEqual([obs.time, obs.text], ["2026-12-08T14:20+09:00", "눈"]);
  const p = R.shapePoint({ id: "X", name: "시험", lat: 37, lon: 128, dist_km: 3 }, obs, Date.parse("2026-12-08T14:20+09:00"));
  assert.equal(p.hazard, "snow"); assert.equal(p.wx.text, "눈");
  const f = R.failResult({ mode: "point" }, "not_approved");
  assert.deepEqual([f.ok, f.points, f.error], [false, null, "not_approved"]);
  // 길에 지점이 많으면 위험 지점은 모두 남김
  const many = Array.from({ length: 50 }, (_, i) => ({ id: "p" + i, along_km: i, hazard: i === 7 || i === 41 ? "snow" : null }));
  const kept = R.pickRoute(many, 10);
  assert.equal(kept.length, 10); assert.ok(kept.some((x) => x.id === "p7") && kept.some((x) => x.id === "p41"));
  // CSV → 목록 (일반 CSV)
  assert.deepEqual(R.stationsFromCsv("A1,이름,37.1,127.2,경부선\nbad"), [{ id: "A1", name: "이름", lat: 37.1, lon: 127.2, road: "경부선" }]);
});

test("obsnow: 가까운 관측소·공공데이터포털 최신 시각·API허브 글자", () => {
  const q = O.parseQuery(new URLSearchParams("lat=37.5735&lon=126.979&n=9"));
  assert.deepEqual([q.lat, q.lon, q.n], [37.55, 127, 3]);
  const near = O.nearStations(q);
  assert.equal(near[0].stn, 108); assert.equal(near[0].name_ko, "서울");
  assert.equal(O.nearStations(O.parseQuery({ lat: "64.1", lon: "-21.9" })).length, 0); // 해외 → 없음
  // 공공데이터포털: 가장 최근 시각, -9.0℃ 는 진짜 값
  const last = O.latestDgk(D.readDgk(fx("obsnow/asos-hourly.json")).items);
  assert.equal(last.time, "2026-12-07T23:00+09:00"); assert.equal(last.t, -9); assert.equal(last.vis_m, 15000); assert.equal(last.snow_cm, 1.2);
  // 요청 범위: 오늘 먼저 → 전날
  const rg = O.dgkRanges(Date.parse("2026-12-08T14:30+09:00"));
  assert.deepEqual(rg[0], { startDt: "20261208", startHh: "00", endDt: "20261208", endHh: "13" });
  assert.deepEqual(rg[1], { startDt: "20261207", startHh: "00", endDt: "20261207", endHh: "23" });
  assert.equal(O.dgkRanges(Date.parse("2026-12-08T00:20+09:00")).length, 1);
  // API허브 sfctm2: 머리줄로 칸 읽기, 결측은 null
  const m = O.parseSfctm2(fx("obsnow/sfctm2.txt"));
  const s = m.get(108);
  assert.deepEqual([s.time, s.t, s.rh, s.ws, s.wd, s.rn, s.cloud, s.vis_m, s.snow_cm, s.new_snow_3h_cm], ["2026-12-08T14:00+09:00", -9, 61, 3.1, 27, null, 8, 15000, 3.5, 0.4]);
  const g = m.get(105);
  assert.deepEqual([g.t, g.rh, g.ws], [null, null, null]);
  assert.deepEqual(O.hubTimes(Date.parse("2026-12-08T00:20+09:00")), ["202612080000", "202612072300"]);
  // 응답 모양·늦음 안내
  const now = Date.parse("2026-12-08T14:30+09:00");
  const res = O.buildResult(q, [{ st: near[0], obs: s }], { via: "hub", nowMs: now });
  assert.equal(res.stations[0].age_min, 30); assert.match(res.lag_note, /30분 전/);
  const res2 = O.buildResult(q, [{ st: near[0], obs: last }], { via: "datagokr", nowMs: now });
  assert.match(res2.lag_note, /전날/); assert.equal(res2.stations[0].age_min, 15 * 60 + 30);
  assert.deepEqual([O.failResult("not_approved").stations, O.failResult("not_approved").error], [null, "not_approved"]);
});

test("앱 road-wx: 서버로 가는 좌표는 5 km 칸 · 3시간 넘은 관측 숨김 · 위험 지점 먼저", async () => {
  const A = await import("../app/road-wx.js");
  assert.equal(A.roadPointPath(37.5735, 126.9791), "/functions/v1/roadwx?lat=37.55&lon=127.00&radius_km=20");
  assert.equal(A.roadRoutePath({ lat: 37.4612, lon: 127.0399 }, { lat: 37.7519, lon: 128.8761 }), "/functions/v1/roadwx?from=37.45,127.05&to=37.75,128.90");
  assert.equal(A.obsPath(37.5735, 126.9791), "/functions/v1/obsnow?lat=37.55&lon=127.00&n=1");
  assert.ok(A.inKorea(37.5, 127) && !A.inKorea(35.7, 139.7));
  const now = Date.parse("2026-12-08T14:30+09:00");
  const o = (time) => ({ ok: true, stations: [{ stn: 108, time, t: 1 }] });
  assert.equal(A.obsUsable(o("2026-12-08T14:00+09:00"), now).age_min, 30);
  assert.equal(A.obsUsable(o("2026-12-07T23:00+09:00"), now), null); // 전날 값은 「지금」이 아님
  assert.equal(A.obsUsable({ ok: false, stations: null, error: "not_approved" }, now), null);
  const v = A.roadView({ ok: true, mode: "route", route_km: 120, buffer_km: 3, points: [
    { id: "a", hazard: null, wx: { kind: "clear", level: 0 } }, { id: "b", hazard: "fog", wx: { kind: "fog", level: 1 } }, { id: "c", hazard: "snow", wx: { kind: "snow", level: 2 } }] });
  assert.deepEqual(v.hazards.map((p) => p.id), ["c", "b"]); assert.deepEqual(v.others.map((p) => p.id), ["a"]);
  assert.equal(A.roadView({ ok: false, points: null, error: "not_approved" }), null);
  assert.deepEqual(A.wxKeys({ wx: { kind: "snow", level: 3 } }), ["rw.kind.snow", "rw.level.3"]);
  assert.deepEqual(A.wxKeys({ wx: { kind: "clear", level: 0 } }), ["rw.kind.clear"]);
  // 화면 글자 키가 ko·en 에 모두 있음
  const ko = JSON.parse(readFileSync(new URL("../app/i18n/ko.json", import.meta.url), "utf8"));
  const en = JSON.parse(readFileSync(new URL("../app/i18n/en.json", import.meta.url), "utf8"));
  for (const k of ["rw.title", "rw.src", "rw.note", "on.line", "rw.kind.ice", "rw.level.2"]) { assert.ok(ko[k] && en[k], k); }
});
