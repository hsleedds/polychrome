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
