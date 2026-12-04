# golfwx — 골프장 날씨 API (RainCatch → Roundcast · ShotLab)

RainCatch 서버(Supabase `polychrome`)가 골프장 좌표별 날씨를 **기관 값 그대로, 출처를 붙여** 돌려준다(SPEC §11 A 방식 — 우리 예측·가중 합성 없음, `own_forecast` 꺼짐).
코드: `server/functions/golfwx/index.ts`(배포 파일) · 순수 로직 `core.js` → `node tools/build-golfwx.mjs`로 끼워 넣음 · 표 `sql/06_golfwx.sql`.

## 호출
```
POST https://wyeailynedvmxzwffuas.supabase.co/functions/v1/golfwx
apikey: <publishable key>
Content-Type: application/json

{ "sites": [ {"id":"skyhill-jeju","lat":33.3846,"lon":126.4042}, {"id":"c2","lat":37.41,"lon":127.25} ],
  "parts": ["now","hourly","daily"] }
```
- GET도 됨: `…/golfwx?sites=id:lat:lon,id:lat:lon&parts=now,daily` (id에 `:` `,` 금지)
- `parts` 생략 = 셋 다. **한 번에 최대 20곳**(넘으면 400 `too_many_sites`).
- 함수의 Verify JWT는 **OFF**. 비밀값 `SB_PUBLISHABLE_KEY`가 설정돼 있으면 `apikey` 헤더가 그 값과 같아야 함(다르면 401), 없으면 검사 생략.
- 웹 허용 Origin: `https://roundcast.kr`, `https://www.roundcast.kr`, `https://hsleedds.github.io`, `localhost`. Origin 헤더가 없는 요청(ShotLab 네이티브)은 허용. 그 밖의 Origin은 403.
- **보내는 좌표는 골프장 좌표만.** 사용자 현재 위치를 넣지 말 것. 서버는 좌표를 로그에 남기지 않고, Open-Meteo에는 0.05°(약 5 km)로 반올림한 칸 좌표만 보낸다.

## 응답
```json
{ "v": 1, "generated": "2026-12-04T15:20:31+09:00",
  "sites": [ { "id": "c2", "lat": 37.41, "lon": 127.25, "tz": "Asia/Seoul",
      "src": { "region": "kr", "kma": {"nx":63,"ny":124,"base":{…}}, "om": {"cell":"37.40_127.25"} },
      "now":    { "time":"2026-12-04T15:00:00+09:00", "t":4.2, "feels":1.1, "ws":2.1, "gust":6.4, "wd":250, "rh":55, "p":1021.3, "psfc":1015.2,
                  "pr":0, "pop":20, "lt":false, "code":0, "src":"kma-ncst", "sx":{"feels":"om","gust":"om","p":"om","psfc":"om","pop":"kma-vilage","lt":"kma-ultra","code":"kma-ultra"} },
      "hourly": [ { "time":"2026-12-04T15:00:00+09:00", "t":5, "feels":6, "ws":3, "gust":8, "wd":270, "rh":60, "p":1020, "psfc":1010,
                    "pop":20, "pr":0, "lt":false, "code":0, "src":"kma-ultra", "sx":{"pop":"kma-vilage","feels":"om","gust":"om","p":"om","psfc":"om"} }, … 72칸 ],
      "daily":  [ { "date":"2026-12-04", "tmin":5, "tmax":10, "pop":20, "pr":1, "ws_max":3, "gust_max":12, "lt":true,
                    "sunrise":"07:30", "sunset":"17:14", "src":"kma", "partial":true, "from":"15:00", "sx":{…} }, … 7일 ],
      "sun": { "sunrise":"07:30", "sunset":"17:14", "src":"calc" } } ],
  "sources": { "kma-ncst":"기상청 초단기실황", … },
  "attribution": [ {"id":"kma","name":"기상청",…}, {"id":"om","name":"Open-Meteo","text":"Weather data by Open-Meteo.com (CC BY 4.0)",…} ] }
```
- 실패는 **코스별**: 한 출처가 실패하면 그 코스에 `"error":"kma_ultra:kma_03;…"`이 붙고 나머지 출처 값은 그대로 온다. 배치 전체는 실패하지 않음.
- 오류 응답: 400(`bad_json`·`no_sites`·`too_many_sites`·`bad_id`·`bad_lat`·`bad_lon`·`bad_parts`), 401 `bad_apikey`, 403 `origin_not_allowed`, 429 `rate_limited`(`Retry-After: 60`).

## 필드
| 필드 | 뜻 | 단위 | 국내 출처 | 해외 |
|---|---|---|---|---|
| `t` | 기온 | °C | 지금 실황 T1H · 0–6h 초단기 T1H · ~3일 단기 TMP | Open-Meteo |
| `feels` | 체감온도 | °C | Open-Meteo apparent_temperature | 〃 |
| `ws` | 풍속 | m/s | 실황·초단기·단기 WSD | 〃 |
| `gust` | 돌풍 | m/s | Open-Meteo wind_gusts_10m | 〃 |
| `wd` | 풍향(불어오는 쪽) | ° | VEC | 〃 |
| `rh` | 습도 | % | REH | 〃 |
| `p` / `psfc` | 해면기압 / 지상기압 | hPa | Open-Meteo pressure_msl / surface_pressure | 〃 |
| `pop` | 강수확률 | % | 단기 POP (초단기엔 없음 → 같은 시각 단기 값) | 〃 |
| `pr` | 시간 강수량 | mm/h | 실황·초단기 RN1, 단기 PCP(「30~50mm」 같은 범주는 가운데 값) | 〃 |
| `lt` | 낙뢰 | true/false | 0–6h 초단기 LGT>0 · 그 뒤 Open-Meteo 날씨코드 95–99(`om-code`) | `om-code` |
| `code` | 날씨 코드(아이콘용, WMO) | — | 기상청 SKY·PTY를 WMO로 옮김 | Open-Meteo |
| `sun` / `sunrise`·`sunset` | 해 뜨고 짐 | HH:mm KST | 천문 계산(`calc`) | 〃 |
| 날별 `tmin`·`tmax`·`pop`·`pr`·`ws_max`·`gust_max`·`lt` | 최저·최고·확률 최대·강수 합·최대 풍속·최대 돌풍·낙뢰 여부 | | 1–3일: 기상청 시간값 요약(`kma`, 최저·최고는 기상청 TMN/TMX가 있으면 그 값) · 4–7일: Open-Meteo daily (기상청 중기예보는 활용신청 후 연결 예정) | Open-Meteo daily |

- 모든 시각은 **KST**(`+09:00`), 해외 코스도 KST. `hourly`는 지금 시각(정시 내림)부터 72칸, `daily`는 오늘부터 7일(오늘은 남은 시간만 요약 → `partial:true`, `from`).
- 출처 표시: 각 칸의 `src` = 주 출처, `sx` = 주 출처와 다른 필드만 `{필드: 출처}`. 값이 없으면 `null`. 출처 코드: `kma-ncst`(초단기실황) · `kma-ultra`(초단기예보) · `kma-vilage`(단기예보) · `kma`(기상청 시간값 요약) · `om`(Open-Meteo) · `om-code`(Open-Meteo 날씨코드) · `calc`(천문 계산).

## 갱신 주기 (서버 캐시)
실황 10분 · 초단기 10분 · 단기 30분 · Open-Meteo 60분. 같은 기상청 5 km 격자/Open-Meteo 칸의 코스들은 캐시를 함께 쓴다. Roundcast는 **10분보다 자주 부를 필요 없음**(응답 `Cache-Control: private, max-age=300`).

## 한도
- 요청당 20곳. 호출 수: (Origin 또는 네이티브) + IP 해시 기준 **분당 120회**, 전체 하루 30,000회 → 넘으면 429.

## Roundcast·ShotLab이 반드시 보여 줄 출처 표기
- 값 옆이나 화면 아래에 **「기상청」**(국내 값), **「Open-Meteo (CC BY 4.0)」**(체감·돌풍·기압·해외·4일 이후 등) — 응답 `attribution`의 문구·링크 사용. Open-Meteo는 CC BY 4.0이라 출처 링크 표기가 조건.
- 값을 섞거나 보정해 「Roundcast 예보」처럼 내지 말 것(기상예보업 미등록, SPEC §11). 출처가 바뀌는 지점(`src`)을 표시하면 좋음.
