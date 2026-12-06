import assert from "node:assert/strict";
const test = globalThis.test ?? (await import("./run.mjs")).test;
const L = await import("../app/map-link.js");
const U = await import("../server/functions/juso/utmk.js");
const J = await import("../server/functions/juso/shape.js");
const S = await import("../app/place-search.js");

const near = (r, lat, lon, eps = 1e-4) => { assert.ok(r && !r.short && !r.unsupported, JSON.stringify(r)); assert.ok(Math.abs(r.lat - lat) < eps && Math.abs(r.lon - lon) < eps, `${r.lat},${r.lon}`); };

test("지도 링크: 카카오맵", () => {
  const r = L.parseMapLink("https://map.kakao.com/link/map/남한산성,37.47871,127.18172");
  near(r, 37.47871, 127.18172); assert.equal(r.name, "남한산성"); assert.equal(r.provider, "kakao");
  near(L.parseMapLink("https://map.kakao.com/link/map/%EB%B6%81%ED%95%9C%EC%82%B0,37.6587,126.9779"), 37.6587, 126.9779);
  assert.equal(L.parseMapLink("https://map.kakao.com/link/map/%EB%B6%81%ED%95%9C%EC%82%B0,37.6587,126.9779").name, "북한산");
  near(L.parseMapLink("https://map.kakao.com/link/to/카카오판교아지트,37.402056,127.108212"), 37.402056, 127.108212);
  near(L.parseMapLink("kakaomap://look?p=37.537229,127.005515"), 37.537229, 127.005515);
  assert.equal(L.parseMapLink("https://map.kakao.com/?urlX=505101&urlY=1123468&urlLevel=3").unsupported, true);
  assert.equal(L.parseMapLink("https://place.map.kakao.com/8122640").unsupported, true);
  assert.deepEqual(L.parseMapLink("[카카오맵] 남한산성\nhttps://kko.to/AbCdEf123"), { short: true, provider: "kakao" });
});

test("지도 링크: 네이버 지도", () => {
  const r = L.parseMapLink("https://map.naver.com/p/entry/place/11491438?lng=127.1817&lat=37.4787&placePath=%2Fhome&c=15.00,0,0,0,dh");
  near(r, 37.4787, 127.1817); assert.equal(r.provider, "naver");
  near(L.parseMapLink("https://map.naver.com/v5/?c=126.9784147,37.5666805,15,0,0,0,dh"), 37.5666805, 126.9784147);
  near(L.parseMapLink("https://map.naver.com/?c=14135141.6,4518413.4,15,0,0,0,dh"), 37.5667, 126.9784, 2e-3); // 옛 메르카토르 좌표
  near(L.parseMapLink("https://m.map.naver.com/map.naver?lat=35.1586&lng=129.1604&title=해운대"), 35.1586, 129.1604);
  assert.equal(L.parseMapLink("https://m.map.naver.com/map.naver?lat=35.1586&lng=129.1604&title=%ED%95%B4%EC%9A%B4%EB%8C%80").name, "해운대");
  assert.deepEqual(L.parseMapLink("[네이버 지도]\n남한산성\n경기 광주시 남한산성면\nhttps://naver.me/5abcDEF"), { short: true, provider: "naver" });
  assert.equal(L.parseMapLink("https://map.naver.com/p/entry/place/11491438?c=15.00,0,0,0,dh").unsupported, true);
});

test("지도 링크: 구글·애플·geo", () => {
  const g = L.parseMapLink("https://www.google.com/maps/place/Namhansanseong/@37.4785,127.17,15z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d37.4787123!4d127.1817456!16s");
  near(g, 37.4787123, 127.1817456, 1e-7); assert.equal(g.name, "Namhansanseong"); // 장소 좌표(!3d!4d)가 @보다 우선
  near(L.parseMapLink("https://www.google.com/maps/@37.5665,126.978,14z"), 37.5665, 126.978);
  near(L.parseMapLink("https://maps.google.com/?q=33.4589,126.9425"), 33.4589, 126.9425);
  near(L.parseMapLink("https://www.google.com/maps/search/?api=1&query=35.8,129.2"), 35.8, 129.2);
  near(L.parseMapLink("https://www.google.co.kr/maps/search/37.5512,+126.9882"), 37.5512, 126.9882);
  assert.equal(L.parseMapLink("https://www.google.com/maps/place/%EB%82%A8%EC%82%B0%ED%83%80%EC%9B%8C/@37.55,126.98,17z").name, "남산타워");
  assert.deepEqual(L.parseMapLink("https://maps.app.goo.gl/AbC123xyz"), { short: true, provider: "google" });
  assert.deepEqual(L.parseMapLink("https://goo.gl/maps/AbC123"), { short: true, provider: "google" });
  const a = L.parseMapLink("https://maps.apple.com/?ll=37.5796,126.977&q=Gyeongbokgung&z=16");
  near(a, 37.5796, 126.977); assert.equal(a.name, "Gyeongbokgung");
  near(L.parseMapLink("https://maps.apple.com/place?coordinate=33.36,126.53&name=Hallasan"), 33.36, 126.53);
  assert.deepEqual(L.parseMapLink("https://maps.apple/p/AbCd.Ef"), { short: true, provider: "apple" });
  const geo = L.parseMapLink("geo:0,0?q=37.5,127.0(우리+집+옥상)");
  near(geo, 37.5, 127.0); assert.equal(geo.name, "우리 집 옥상");
  assert.equal(L.parseMapLink("남한산성"), null);
  assert.equal(L.parseMapLink("https://example.com/?lat=1&lng=2"), null);
  assert.equal(L.parseMapLink("https://maps.apple.com/?ll=999,0").unsupported, true); // 범위 밖은 좌표 없음
});

test("UTM-K(EPSG:5179) ↔ WGS84", () => {
  const o = U.utmkToWgs84(1e6, 2e6);
  assert.ok(Math.abs(o.lat - 38) < 1e-8 && Math.abs(o.lon - 127.5) < 1e-8, "원점");
  // 서울시청 부근 — 도로명주소 좌표 API 값과 같은 자리(약 953,900 / 1,952,030)
  const c = U.wgs84ToUtmk(37.5665, 126.978);
  assert.ok(Math.abs(c.x - 953900) < 100 && Math.abs(c.y - 1952030) < 100, `${c.x},${c.y}`);
  for (const [la, lo] of [[33.25, 126.56], [37.5665, 126.978], [38.6, 128.4], [35.1, 129.04], [37.24, 131.87]]) {
    const p = U.wgs84ToUtmk(la, lo), b = U.utmkToWgs84(p.x, p.y);
    assert.ok(Math.abs(b.lat - la) < 1e-7 && Math.abs(b.lon - lo) < 1e-7, `왕복 ${la},${lo}`);
  }
  // 경선 방향 거리 감각: 위도 38°에서 경도 1° ≈ 87.9 km × 0.9996
  const e = U.wgs84ToUtmk(38, 128.5);
  assert.ok(Math.abs(e.x - 1e6 - 87900) < 300, String(e.x));
});

test("juso 함수 순수 부분: 검색어 다듬기 · 응답 모양 · 좌표 변환", () => {
  assert.equal(J.cleanKeyword("  세종대로 110 ; DROP table "), "세종대로 110 table");
  assert.equal(J.cleanKeyword("<a>"), "");
  const s = J.shapeSearch({ results: { common: { errorCode: "0", totalCount: "1" }, juso: [{ roadAddr: "서울특별시 중구 세종대로 110 (태평로1가)", jibunAddr: "서울특별시 중구 태평로1가 31", zipNo: "04524", bdNm: "서울특별시청", admCd: "1114010300", rnMgtSn: "111403005015", udrtYn: "0", buldMnnm: "110", buldSlno: "0" }] } });
  assert.equal(s.error, null); assert.equal(s.list[0].bd, "서울특별시청"); assert.equal(s.list[0].key.buldMnnm, "110");
  assert.match(J.shapeSearch({ results: { common: { errorCode: "E0001", errorMessage: "승인되지 않은 KEY" } } }).error, /E0001/);
  const p = J.shapeCoord({ results: { juso: [{ entX: "953900.5", entY: "1952030.2" }] } });
  assert.ok(Math.abs(p.lat - 37.5665) < 1e-3 && Math.abs(p.lon - 126.978) < 1e-3, JSON.stringify(p));
  assert.equal(J.shapeCoord({ results: { juso: [{ entX: "1", entY: "2" }] } }), null); // 한국 밖
});

test("주소 검색: 주소처럼 보이는지 · 응답 모양", () => {
  for (const q of ["세종대로 110", "테헤란로 152", "대치동 123-4", "올림픽로35길 10", "남한산성면 산성리 1"]) assert.equal(S.looksLikeAddress(q), true, q);
  for (const q of ["남한산성", "북한산 백운대", "Tromsø", "7호선", "서울로"]) assert.equal(S.looksLikeAddress(q), false, q);
  const r = S.shapeJuso({ results: [{ road: "서울특별시 중구 세종대로 110", jibun: "태평로1가 31", bd: "서울특별시청", lat: 37.5663, lon: 126.9779 }, { road: "x" }] });
  assert.equal(r.length, 1); assert.equal(r[0].name, "서울특별시청"); assert.equal(r[0].sub, "서울특별시 중구 세종대로 110"); assert.equal(r[0].src, "juso");
  assert.equal(S.placeSources(r), "행정안전부 도로명주소");
});
