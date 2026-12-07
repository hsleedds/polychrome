# 라운드캐스트 공용 날씨 서버 — 함수 계약 (Supabase **polychrome**)

이 서버는 RainCatch만이 아니라 Roundcast · Control · 내 귀에 캐디 · 코치 · 여행 앱 등 **모든 라운드캐스트 앱 공용**이다(HS 12-08).
골프장 날씨 `golfwx`는 [GOLFWX.md](GOLFWX.md). 이 문서는 그 밖의 공용 함수를 적는다.

공통
- 주소: `https://<프로젝트>.supabase.co/functions/v1/<함수>` · 헤더 `apikey: <publishable 키>` · GET만.
- **위치는 폰 안에서만**: 좌표는 폰에서 0.05°(약 5 km) 칸으로 뭉갠 값만 보낸다(RainCatch `app/privacy.js` `serverLatLon`과 같은 식: `Math.round(v/0.05)*0.05`, 소수 둘째 자리). 서버도 한 번 더 뭉개고, 위치를 저장하지 않는다.
- 허용 주소(CORS): hsleedds.github.io · raw.githack.com · 안드로이드 WebView(appassets.androidplatform.net) · roundcast.kr · www.roundcast.kr · *.raincatch.* · *.roundcast.* · localhost. 새 앱 주소는 함수의 `ORIGINS`에 추가 후 다시 배포.
- 호출 제한: IP당 시간당·전체 하루 상한(`hit_rate`) → 넘으면 429.
- 원칙: **기관 값을 출처와 함께 그대로.** 서버는 판정·경보를 만들지 않는다. 앱도 「기상청」 출처와 발표 시각을 함께 보여 줄 것.

## alerts — 기상특보 + 태풍 (12-08, 배포 전)
`GET …/alerts?lat=37.55&lon=127.00`

```jsonc
{
  "ok": true,
  "place": { "prov": "강원", "name": "강릉시" },          // 가장 가까운 시·군·구(60 km 넘게 바다·한국 밖이면 null)
  "alerts": [                                               // 이 시·군·구에 해당하는 특보. 활용신청 전·실패면 null, 없으면 []
    { "kind": "건조", "kindKey": "dry", "level": "경보", "levelKey": "warning",
      "match": "area",                                      // area = 그 구역 / province = 같은 시·도의 일부(구역 경계가 없어 확실치 않음)
      "areaText": "강원도(강릉시평지, 동해시평지)",          // 기상청 원문 구역
      "preliminary": false, "when": null }                  // 예비특보면 preliminary:true, when = 예상 시점 원문
  ],
  "status": { "issuedAt": "2026-12-08T10:00:00+09:00", "effectiveAt": "…", "other": null },
  "typhoons": [                                             // 살아 있는 태풍(최근 24시간 안 발표). 실패면 null
    { "seq": "7", "name": "…", "nameEn": "…", "issuedAt": "…",
      "now":   { "time": "…", "lat": 24.5, "lon": 128.0, "ps": 970, "ws": 35, "r15": 300, "dir": "NNW", "sp": 20, "loc": "…" },
      "track": [ { "time": "…", "lat": 27.0, "lon": 127.5, "ps": 965, "ws": 37, "r15": 300, "r70": 90 } ],
      "closest": { "km": 84, "at": "2026-12-09T05:30:00.000Z", "lat": 33.3, "lon": 127.4 } }  // 5일 안 진로 중심이 이 지점에 가장 가까운 곳(계산값)
  ],
  "sources": { "wrn": "ok", "typ": "ok" },                   // 실패 사유: not_approved · no_key · kma_<코드> · fail
  "error": "not_approved",                                   // 활용신청 승인 전일 때만
  "fetchedAt": "…", "attribution": "기상청"
}
```
- 좌표 없이 부르면 `place`·`alerts`는 null, `status`에 전국 `active`·`preliminary` 목록(원문 구역 포함), 태풍의 `closest`는 null.
- `kindKey`: wind·rain·cold·dry·surge·wave·typhoon·snow·dust·heat·tsunami·fog·other / `levelKey`: advisory·warning·preliminary.
- 캐시 10분(서버 fn_cache). 앱은 10분 넘게 다시 부르지 않아도 된다.
- 화면 권장: `match:'province'`는 「○○ 일부 지역」으로 표시. 태풍 카드는 `closest.km ≤ 500`일 때만(RainCatch 기준).
- 관리자(헤더 `x-admin-token`): `?job=verify` → 중기 기온 도시 코드 대조 결과, `?job=zones` → 예보구역 목록.
- 원본 로직: `server/functions/_shared/kma-alerts.js`(테스트 `test/alerts.test.mjs`). 응답 필드 이름은 공공데이터포털 문서 기준이며 첫 실제 응답과 대조 「확인 필요」.

## quakes — 지진(기상청 + USGS)
`GET …/quakes[?minmag=5]` → `{ok, items:[{id, source:'kma'|'usgs', time, lat, lon, depthKm, mag, place, url, tsunami, note, intensity}], volc, sources, fetchedAt, attribution}`. 위치를 받지 않음. 캐시 5분.

## roadwx — 도로 날씨(기상청 CCTV 기반 도로날씨정보) (12-08, 배포 전)
고속도로 CCTV 영상을 기상청이 판독한 날씨(맑음·안개·비·눈 + 세기 약·중·강). 쓰임: 골프 앱 「골프장 가는 길 눈·안개」, 여행 앱 「이동길」, RainCatch 출사·드론 「가는 길 도로 상태」.
- `GET …/roadwx?lat=37.55&lon=127.00[&radius_km=20]` — 가까운 CCTV(반경 기본 20, 최대 50 km, 최대 12곳, 가까운 순)
- `GET …/roadwx?from=37.45,127.05&to=37.75,128.90` — 가는 길: 출발→도착 **직선** 양옆 3 km 안 지점, 출발→도착 순(최대 30곳, 눈·안개 등 위험 판독 지점은 모두 남김). 직선 거리 700 km까지. 실제 도로가 굽은 곳은 빠질 수 있음(근사).
- `GET …/roadwx?link=<표준노드링크ID>` — 링크 하나(공공데이터포털 길만, 경로 확인 필요)

```jsonc
{
  "ok": true, "mode": "route",                          // point | route
  "source": "kma-cctv-roadwx", "source_ko": "기상청 CCTV 도로날씨", "via": "hub",   // hub = 기상청 API허브, datagokr = 공공데이터포털
  "from": {"lat":37.45,"lon":127.05}, "to": {…}, "route_km": 165, "buffer_km": 3,   // point 모드면 center·radius_km
  "points": [
    { "id": "0500C00003", "name": "영동선 대관령", "road": null, "lat": 37.72, "lon": 128.74,
      "along_km": 150.2, "off_km": 1.1,                 // route 모드 · point 모드면 dist_km
      "time": "2026-12-08T14:20+09:00", "age_min": 10,
      "wx": { "kind": "snow", "level": 2, "code": "32", "text": null },   // kind: clear·fog·rain·snow·ice·other, level 1~3(약·중·강)
      "surface": null,                                  // 노면 상태 — 이 자료에 없음(「결빙」 글자가 올 때만 "ice")
      "hazard": "snow" }                                // fog·rain·snow·ice 이면 그 값, 아니면 null (기상청 판독 그대로, 우리 판정 아님)
  ],
  "hazards": ["0500C00003"],                            // 결빙 > 눈 > 안개 > 비, 같은 종류는 센 것 먼저
  "note": "…노면 결빙 여부는 이 자료에 없음 — 야간에는 판독 정확도가 낮음."
}
```
- 승인 전·키 없음: `{ok:false, points:null, error:'not_approved'|'not_configured'|'no_station_list'}` (HTTP 200) → 앱은 조용히 숨김.
- **결빙 주의**: 이 서비스는 노면 상태(건조·젖음·결빙)를 주지 않는다. 기온으로 결빙을 짐작해 띄우지 말 것(판정 금지). 노면 상태는 기상청 API허브 「도로기상 관측」 쪽 자료 — 나중에 따로.
- 화면 권장: 눈·결빙·안개는 맨 위에 크게, 시각(`time`)과 출처 「기상청 CCTV 도로날씨」 함께. 밤 값은 정확도 낮음 안내.
- 자료 길: 비밀값 `KMA_HUB_KEY`(API허브 `cctv_ana_info.php`, 한 번에 전체 + 위경도)가 있으면 그것, 없으면 `KMA_KEY`(공공데이터포털 `RoadWthrInfoService/getCctvStnRoadWthr`, CCTV 하나씩 — 지점 목록 `data/road-cctv.json` 필요, 지금 비어 있음). 캐시 10분.
- 원본 로직: `server/functions/_shared/roadwx-core.js`·`geo.js`·`dgk.js`(테스트 `test/roadwx.test.mjs`).

## obsnow — 지금 관측(기상청 ASOS) (12-08, 배포 전)
가까운 기상청 지상관측소(ASOS)의 가장 최근 정시 관측값 그대로. 예보가 아니라 실제 측정값 — 「예보 ○° / 지금 관측 ○°」 비교 줄에 씀(골프장·여행지 「지금 실제 날씨」).
- `GET …/obsnow?lat=37.55&lon=127.00[&n=1]` — 가까운 관측소 n곳(1~3, 반경 80 km). 한국 밖이면 `error:'no_station_near'`.

```jsonc
{
  "ok": true, "source": "kma-asos", "source_ko": "기상청 지상관측(ASOS)", "via": "hub",
  "stations": [
    { "stn": 108, "name_ko": "서울", "name_en": "Seoul", "dist_km": 2.4,
      "time": "2026-12-08T14:00+09:00", "age_min": 30,
      "t": -9.0, "rn": null, "ws": 3.1, "wd": 27, "rh": 61, "vis_m": 15000, "cloud": 8,
      "snow_cm": 3.5, "new_snow_3h_cm": 0.4 }            // 없는 값은 null. rn = 1시간 강수(mm)
  ],
  "lag_note": "정시 관측값 — 보통 정시 뒤 수십 분 안에 올라옴. 이 값은 30분 전 관측.",
  "units": { "t": "°C", "rn": "mm/1h", "ws": "m/s", "wd": "deg", "rh": "%", "vis_m": "m", "cloud": "0-10", "snow_cm": "cm" }
}
```
- **늦음 주의**: 공공데이터포털 ASOS 시간자료(`KMA_KEY` 길)는 보통 **전날까지만** 준다 → `age_min`이 하루 넘게 나올 수 있다. 「지금」으로 보여 줄 때는 `age_min ≤ 180`만 쓸 것(RainCatch 기준). 실시간은 `KMA_HUB_KEY`(API허브 `kma_sfctm2.php`) 길.
- `wd`: 공공데이터포털 길은 도(°), API허브 길은 단위 확인 필요(16방위·36방위일 수 있음) — 확인 전에는 화면에 쓰지 말 것.
- 승인 전: `{ok:false, stations:null, error:'not_approved'}` (HTTP 200). 캐시 10분.
- 원본 로직: `server/functions/_shared/obsnow-core.js`·`asos-stations.js`(= `data/asos-stations.json`, 33곳).
