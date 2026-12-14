# RainCatch 핸드오프 (저장소 hsleedds/polychrome)

> 작업 시작 전에 이 파일을 먼저 읽고, 작업이 끝나거나 중요한 결정을 내리면 갱신한다. 1~2쪽 이내.
> 마지막 갱신: 2026-12-15 (지역 추가에도 장소 색인 검색 — 골프장·산·명소, APK)

## 현재 상태
- **공개(12-09 HS 「올려」)**: 신고 수리(제2144호, 12-08) → 잠금 블록 삭제, 「내 위치」 모두에게(`gps_public` 기본 켬 + 서버 깃발 켬). **첫 화면 = 지금 위치 날씨**(B 첫 장·A 큰 카드, 위치를 못 받으면 대표 도시). 서버로 가는 좌표 5 km 뭉개기는 그대로. 위치정보 이용약관·동의 화면은 아직 없음(HS 결정 필요). APK는 HS가 말하면 다시. 옛 잠금 코드는 가지 `backup-before-lock-20261207`·커밋 3663d42 이력에.
- 사진가 중심 세계 날씨 웹앱. 앱 이름 **RainCatch**(내부 이름 Polychrome). **이름 후보**(확정 전): RainCatch(지금) · **웨더 큐레이터 Weather Curator**(HS 12-08 추가) · 예전 후보 Polychrome·웨더캐치·DeepDawn. 빌드 없는 순수 ES 모듈 + `core/*.js`(UMD).
- 화면: 날씨(A/B 배치) · 출사(출사 예보 · 촬영 라인 · 해·달 맞추기[실루엣/3D/드론뷰] · 오로라[실시간 카메라] · 드론[장소 검색·공역·허가 안내] · 화산·지진) · 설정.
- **언어 6개**(12-06): 한국어·English·日本語·简体中文·Español·Français. 국기 동그라미 버튼(날씨 화면 오른쪽 위 21px + 설정; 한국은 태극 무늬만). 빠진 문구는 영어→한국어 순으로 채움. `_ko/_en` 두 칸 자료는 한국어가 아니면 영어(`dataLang()`).
- **시작 화면**(12-06): 로고·이름을 화면 위쪽 3분의 1 가운데에, 3.5초 + 0.35초 사라짐(HS 12-06), 탭하면 건너뜀, 최대 6초. 로고 = HS가 확정한 「물방울 속 무지개·빛」 이미지(디자인 아티팩트 「Polychrome 아이콘 시안」의 원본 1024px, 수정 없이 사용) → `app/icons/logo-512.jpg`(시작 화면), `apple-touch-icon.png`·`icon-192.png`·`favicon-64.png`. `favicon.svg`는 옛 임시 아이콘(안 씀).
- 서버(Supabase **polychrome**, 서울): `golfwx` 가동(12-05, Roundcast·ShotLab용 골프장 날씨) · `om` 가동(12-07 HS 「배포해」, Open-Meteo 공용 캐시 — 같은 5 km 칸 두 번째 요청 HIT 확인, 지금은 무료 API라 상용 키 전까지 깃발 `om_proxy` 끔, 시험은 주소에 `?om=1`). 12-07 발견·수정: service_role에 서버 전용 표 권한이 없어 golfwx 캐시·호출 제한이 그동안 동작 안 했음 → `sql/07` 권한 추가. 안드로이드 앱 주소(`https://appassets.androidplatform.net`)는 om만 허용 — 다른 함수 배포 때 ORIGINS에 추가. 그 밖의 함수(air·collect·observe·score·aurora·admin·quakes·places)는 아직 배포 전.

- **정확도 수집·채점(12-07, 코드만·배포 전)**: 기상청 중기예보(`kma` 응답 `mid`, `collect?job=mid`) · Open-Meteo/MET 10일 수집(시간별은 72시간까지 `fc_snapshot`, 0~10일은 날 단위 `fc_daily`) · `sql/08`(1시간·1일 단위 채점, 날 칸 오전·오후·하루, 최고·최저 오차, 5묶음 가중치, 화면용 `accuracy_tier`) · 관리자 적중률 화면 5묶음 카드 · 앱 스위치 `kma_mid`(기본 off) 켜면 「기상청 우선」 4~10일 = 기상청 중기. 순수 로직 원본 `server/functions/_shared/`(kma-mid.js·daily-agg.js) → 함수 폴더 복사본.

- **기상특보·태풍(12-08, 코드만·배포 전)**: 공용 함수 `alerts`(기상특보 getPwnStatus 현황 + 태풍 getTyphoonInfo/getTyphoonFcst, fn_cache 10분, 모든 앱 ORIGINS, hit_rate). 지점 → 가장 가까운 시·군·구(`data/kma-zones.json` ← `app/data/regions-kr.js`, API에 구역 경계가 없어 **이름으로 짝**: 구역이면 `area`, 같은 시·도 일부면 `province`). 태풍은 기상청 예상 진로 중심과의 가장 가까운 거리·시각(5일). 앱: 깃발 `alerts`(기본 off) → 메인 카드 위 특보 띠 + 500 km 안 태풍 카드, 탭 → 자세히(`app/alerts.js`·`app/ui/alerts.js`). 계약 = `docs/SHARED-WEATHER.md`. 응답 필드 이름은 문서 기준 「확인 필요」(첫 실제 응답과 대조). `quakes`: 모든 앱 주소 허용 + 활용신청 전 `not_approved` 표시.
- **도로날씨·지금 관측(12-08, 코드만·배포 전)**: 공용 함수 `roadwx`(기상청 CCTV 도로날씨 — 눈·안개·비 판독, **노면 결빙 자료는 없음**; 지점 `?lat&lon&radius_km` / 가는 길 `?from=&to=` 직선 3 km 안) · `obsnow`(가까운 ASOS 관측소 정시 값). 둘 다 API허브 키 `KMA_HUB_KEY`가 있으면 그 길(전체 한 번에·실시간), 없으면 `KMA_KEY` 공공데이터포털 길(roadwx는 CCTV 목록 `data/road-cctv.json` 필요 — 지금 비어 있음, obsnow는 **전날까지만** 제공이라 앱은 3시간 넘은 관측을 숨김). 앱: 깃발 `obsnow`(메인 카드 「지금 관측」 줄 + 같은 시각 예보) · `roadwx`(출사 예보 오늘·드론 「가는 길 도로 상태」 카드, 내 위치는 관리자/`gps_public`일 때 버튼으로만) 기본 off. 계약 = `docs/SHARED-WEATHER.md`.

## 확정 결정과 이유
- **⭐ 이 날씨 서버는 라운드캐스트 모든 앱의 공용(HS 12-08, 잊지 말 것)**: Supabase polychrome의 날씨 자료·함수(kma·om·golfwx·air·중기·정확도 등)는 RainCatch(사진가)만이 아니라 골프 앱(Roundcast·Control·캐디·코치)과 앞으로의 모든 앱이 함께 씀. → 함수·자료 형식은 특정 앱 화면에 묶지 말고 공용으로, 다른 앱 주소(ORIGINS)·호출 제한·비용 장치·위치 원칙(5 km)도 공용 기준으로. 활용신청·키 설명도 「라운드캐스트 앱들의 날씨」로.
- **출사 이용권(HS 12-06)**: 처음 쓰는 날부터 7일 무료(로그인 없이, 기기 기준) → 회원 가입하면 가입 시점부터 다시 7일(계정당 1번) → 비회원은 기능마다 광고 1번 = 그 기능 24시간(본 시점부터), 회원은 광고 1번 = 모든 출사 기능 24시간(다른 기기도). 화산·지진은 항상 무료. 관리자는 항상 열림. `app/access.js`(판정) · `app/ui/adgate.js`(잠금 화면·광고) · 깃발 `ad_gate`. 광고는 지금 시험용 5초 화면 → 출시 때 AdMob/Ad Manager 보상형. 회원 가입·계정 동기화는 아직(Supabase 인증 = HS 확인 필요). 가입 방식(HS 12-06 11:50 확정): **이메일 가입(확인 메일) + 구글 + 애플**, 카카오는 넣지 않음. 중복 혜택 막기 = ② 기기당 1번(앱: 애플 DeviceCheck·Play Integrity / 웹은 브라우저 기록 기준이라 약함) + ④ 일회용 메일 도메인 차단·Gmail 변형(+, 점) 묶기. 가입 혜택 7일은 계정당 1번이면서 기기당 1번. 앱 안 탈퇴 필수(애플 연결 해제 포함). 휴대폰 본인인증은 악용이 보이면 그때.
- **건당 비용 제한(HS 12-06)**: ① Open-Meteo는 서버 공용 캐시(Edge Function `om`, 5 km 칸·30분, 대기질 60분, 지명 하루)로 — 깃발 `om_proxy`(함수 배포·OPEN_METEO_KEY 뒤 켬), 상용 키는 서버에만. ② 장소 검색 상한은 Open-Meteo 지명 검색만 기기당 하루 100회(`SEARCH_DAILY_MAX`, 관리자 무제한) — 정적 OSM 색인·우리 자료는 건당 비용이 없어 상한 없음(12-07).
- 사용자에게 **우리 예측은 당분간 안 보여 줌**. 예보 출처는 사용자가 리드타임 단계별로 고름 → 기상예보업 등록 불필요(HS 12-05).
- **정확도 묶음(HS 12-07 「더 합리적인 걸로」)**: 계산·저장은 1일(6시간까지는 1시간) 단위, 화면·가중치는 **예보 출처가 바뀌는 지점에 맞춘 5묶음** — 몇 시간 전(0~6h, 초단기) · 전날(6h 넘고 다음 날까지, 「전날 저녁」 조각 따로) · 2~3일 전(단기 끝) · 4~7일 전(중기 오전·오후) · 8~10일 전(중기 하루). 묶음 안 비교가 공정하도록. 리드 일수 = 대상 날짜 − 발표 날짜(KST).
- **⭐ 정확도 비교 가동(12-13 23:40, HS 「빨리 진행」)**: sql/04·08 적용(08은 4조각 마이그레이션) · 함수 collect v2(동시 3곳)·observe·score 배포 · cron 7개(수집 kma 매시·global 3시간·mid 06:40/18:40, 관측 10:20, 채점 11:00 KST, 정리 2개). cron 인증 = DB `private_config.cron_token`(서버 안에서 만든 값, 아무도 안 봄) 또는 ADMIN_TOKEN. 첫 실행: kma 36행·global 15,768행(일부 429)·mid 198행·ASOS 2일 1,584행 OK. 키: 중기·관측은 `KMA_MID_KEY`(HS 계정) 먼저. 가중치는 14일·비 200시간 뒤부터(그 전엔 같은 무게). Open-Meteo `kma_seamless`는 중단돼 수집 목록에서 빠짐. **다음: 한국 완료 뒤 일본(JMA 관측) 붙이기(HS 12-13).** aurora 함수·로그는 아직 배포 안 함.
- **⭐ 람스·아이브 원칙은 모든 화면(HS 12-13 23:39)**: 첫 화면만이 아니라 RainCatch 모든 메뉴(출사·촬영 라인·해달·오로라·드론·화산지진·설정·자세히)를 「단순하지만 설명이 필요 없는」 디자인으로.
- **기상청 중기예보 받기 성공(12-13 22:59, kma v15)**: Supabase Secret `KMA_MID_KEY`(HS 계정 일반 인증키 — 같은 계정에 단기도 12-13 승인)로 서울 18시 발표 5~10일 응답 확인. 4일째는 중기 API에 없어서 다른 예보로 채움. 12-14 깃발 `kma_mid` 켬(앱은 깃발 캐시 60분 뒤 반영). 12-14 진단(kma v17·collect v3 배포): 기상청 중기는 이제 **하루 한 번 18시 발표**(06시 tmFc는 늘 NO_DATA, 날씨누리 안내도 「매일 18시」) → `latestTmFc`는 18시만, 그 전 발표 = 하루 전 18시. 응답 `midTried`는 대체 발표를 썼을 때만 나오는 진단. cron 06:40 수집은 같은 발표라 중복 무시(지워도 됨, HS 확인) · 나중에 `KMA_KEY`도 이 계정 키로 맞출지 HS 결정(지금 KMA_KEY 출처 불명).
- **광고 끔·모든 기능 열기(HS 12-13)**: 서버 깃발 `ad_gate`=false(바로 적용) + 기본값 false. 한 달 뒤(2027-01-13쯤) 다시 켤지 HS가 결정.
- **날씨 아이콘 규칙(HS 12-14)**: 구름 아래 점 = 눈, 짧은 빗금 = 이슬비, 빗금 3·4줄 = 비·강한 비, 구름 안 눈 결정 = 눈 섞임(눈·진눈깨비), 진눈깨비 = 결정 + 빗금·점.
- **화면 밝기 선택(HS 12-13)**: 설정 「화면 밝기」 폰 설정 따름·밝게·어둡게(`app/theme.js` — dark 미디어 규칙 조건을 바꿈).
- **람스식 화면(12-14 HS 「올려」로 main에 합침, 1aa2156)**: 메인 카드 바탕·무지개·그림자 없앰, 기온 막대 한 색, 출처 카드 아래 한 줄, 시스템 글꼴(Google Fonts 뺌), 날씨 화면 국기 버튼 뺌(언어는 설정), 비 확률 10% 미만은 「—」, 큰 기온 보통 굵기, 밝은 바탕 #F7F6F2 / 어두운 #0E0F11. `kma-wait`·`theme-preview` 포함.
- **디자인 = 디터 람스·조너선 아이브식 단순함(HS 12-08, 모든 앱)**: 꼭 필요한 것만, 장식(그림자·그라데이션·두꺼운 테두리·이모지) 빼기, 기능에 필요한 몇 가지 색, 얇은 선 아이콘, 시스템 글꼴 몇 가지 크기, 넉넉한 여백·정렬. 큰 글자·단추도 투박하지 않게. 지금 화면 정리는 하던 작업(키·배포) 끝난 뒤.
- 기관 값은 **출처와 함께 그대로**(판정 없음, SPEC §11 A). 대화창·뜨는 창 배경 = 앱 바탕색 30%, 화면 속 칸(카드·메뉴·타일·메인 카드) 배경 = 칸 색 30%(`--panel`), 국기 진하기 70%(`--flag-alpha`) — HS 12-06.
- **카카오·MapTiler 안 씀(HS 12-07)**: 카카오 무료 한도는 계정당 앱 하나뿐이라 RainCatch는 유료 → 무료 방식으로. **장소 검색** 순서 = ① 우리 자료(시·군·구 목록 + `data/landmarks.json`) ② 한국 OSM 색인(`app/places-index.js`) ③ 도로명·지번 주소(서버 함수 `juso` = 정부 도로명주소 API, 깃발 `juso` 기본 꺼짐, 주소처럼 보일 때만, UTM-K→WGS84 `juso/utmk.js`) ④ Open-Meteo 지명(한국에서 같은 이름·주소가 없을 때, `viaOm`). 지도 링크(카카오·네이버·구글·애플·geo:) 붙여넣기 = `app/map-link.js`(서버 없이 주소에서 좌표·이름, 짧은 링크는 「전체 링크를 붙여 주세요」). 검색어·위치는 서버에 저장 안 함. OSM 색인 = Actions `places-index`가 매달 Geofabrik 한국 자료를 이름 첫 글자별 조각으로 잘라 `places-data` 가지에 올림 → jsDelivr로 필요한 조각 하나만 받음(0원). 색인이 없거나 못 받으면 조용히 ①·③만. ODbL 표시 「지도 © OpenStreetMap 기여자」(검색 결과 + 설정 출처). OSM 자료는 우리 DB(landmarks 등)와 섞지 않음. Nominatim은 깃발 `nominatim_dev`(기본 꺼짐)일 때만. **골프장 이름 검색(HS 12-14 「올려」, 색인 20261214 다시 만듦)**: OSM 골프장(go, 약 500곳)을 「골프장」 묶음으로, CC·GC·골프장·컨트리클럽·골프클럽 꼬리말을 떼고 비교(`golfCore`), 검색어에 골프 말이 있으면 골프장 먼저. 색인은 스크린골프·아카데미·게이트볼·코스 조각 이름을 빼고 연습장은 뒤로(`build_index.py golf_ok`). **장소 색인은 드론 검색과 날씨 「지역 추가」(`app/ui/search.js` osmToCities, 12-15) 둘 다에서 씀** — 새 검색 화면을 만들면 꼭 연결하고 화면에서 확인할 것. 서버 함수 `places`(카카오)는 쓰지 않음.
- **지도 바탕(계획만, 12-07)**: 한국 = 브이월드 배경지도, 해외 = OSM 기반 자체 지도 조각(Protomaps). 지금 타일은 개발용 OSM. 구글 지도 계산 안 씀 — 자체 지형(Terrarium)·랜드마크 엔진.

- **모든 앱 기본 원칙(HS 12-10)**: ① 단순·기능적 디자인(람스·아이브) ② 데이터 최소(폰 안 계산·캐시 우선) ③ 네이버·카카오·구글 등 외부 회사 도움 최소(끊겨도 앱이 돌아가게). 지금 쓰는 외부 회사와 계획:
  | 외부 회사 | 쓰는 곳 | 계획 |
  |---|---|---|
  | Google Fonts(Noto Sans KR) | 글꼴(index.html) | 시스템 글꼴로 바꾸기(큰 교체 아님, 다음 화면 정리 때) |
  | YouTube(nocookie) | 오로라 실시간 카메라 | 누를 때만 불러옴, 없어도 앱 동작 — 유지 |
  | Amazon S3(Terrarium 지형) | 3D·실루엣 지형 | 공개 오픈 자료, 끊기면 평지로 — 장기적으로 국토정보 DEM 자체 조각(HS 결정 필요) |
  | GitHub Pages·jsDelivr | 앱·OSM 색인 배포 | 정적 파일이라 다른 곳으로 옮기기 쉬움 — 유지(출시 때 roundcast.kr로) |
  | Supabase | 공용 날씨 서버 | 유지(표준 Postgres라 이전 가능) |
  | Kakao | 없음(places 함수 안 씀) | 서버 함수 places 지우기는 HS 확인 |
  | 구글·네이버 | 드론 「검색」 바깥 링크만 | 링크라 유지 |
- **개인정보 보호기준 v1(HS 12-10, 허브 약속/개인정보_보호기준_v1.md)** — RainCatch는 거의 「해당 없음」(모으지 않음):
  | 항목 | 판단 |
  |---|---|
  | 1~4 저장(이름·연락처·자유 입력) | 해당 없음 — 서버에 개인정보 안 모음. 회원 가입 만들 때 이메일만, 따로 잠금 |
  | 5 위치 | 해당 — 서버로 가는 좌표는 5 km로 뭉개고 저장 안 함(캐시 키만). **위치 이용 사실 기록**은 아직 없음 → HS 결정 필요(서버가 정확한 위치를 안 받으므로 기록 대상인지 행정 창 확인) |
  | 6 보관 기간 | 해당 — 캐시 표는 시간 지나면 삭제(wx_cache·fn_cache), hit_rate는 IP 들어감 → 해시로 바꾸기(할 일) |
  | 7 국내 서버 | 해당 — Supabase 서울. Open-Meteo·MET·NOAA는 폰에서 바로(뭉갠 좌표 아님, 개인 식별 정보 없음) |
  | 8~12 화면 가림 | 해당 없음 — 다른 사람 정보를 보여 주는 화면 없음 |
  | 13~17 권한·내보내기 | 관리자 화면만 해당 — 관리자 토큰, 2단계 인증은 Supabase 인증 만들 때 |
  | 18~20 기기 | 해당 — 이 기기에만 저장(내 촬영지·설정·오류 기록), 다른 사람 정보 없음 |
  | 21~24 우리 쪽 | 해당 — 2단계 인증·키는 Secrets에만·배포는 HS 「올려」 뒤 |
  | 6절 사진 공유 위치 제거 | 지금 사진 공유 기능 없음 — 만들 때 EXIF 위치 지우기 |

## 원칙 (HS 12-07, 이쪽이에요 앱에서 배운 것)
- **정확한 좌표는 기능이 좋아질 때만(HS 12-12)**: 신고 수리 뒤에도 서버로 정확한 좌표를 보내는 건 결과가 실제로 좋아지는 기능에만. 기본은 「후보를 넉넉히 받아 폰이 정확한 위치로 고르기」(정확도는 같고 서버엔 위치가 안 남음). 기능별:
  | 기능 | 정확한 좌표 필요? | 방식 |
  |---|---|---|
  | 기상청 예보(kma) | 아니오 | 폰에서 기상청 격자 칸을 계산해 **칸 가운데 좌표**를 보냄 → 언제나 같은 칸(예전엔 가끔 옆 칸) — 가지 `loc-precise` |
  | Open-Meteo(om)·대기질·오로라·지진 | 아니오 | 5 km 칸 그대로(모델 격자가 더 큼) |
  | 드론 공역 | 아니오 | 이미 칸 둘레까지 받아 폰에서 정확히 판정 |
  | 지금 관측(obsnow)·대기질 측정소(air)·특보 구역(alerts) | 아니오(같은 방식으로 개선) | 서버가 가까운 후보 몇 개를 주고 폰이 정확한 위치로 가장 가까운 것을 고름 — 함수 배포 때 함께 |
  | 가는 길 도로 상태(roadwx) | 아니오(같은 방식) | 서버가 칸 크기만큼 넓힌 띠로 주고 폰이 3 km 안만 남김 — 배포 때 함께 |
  | 정확한 좌표가 꼭 필요한 새 기능 | 예 | 그때 위치 동의 화면 + 위치 이용 기록을 먼저 만들고 HS 확인 |
- **위치는 폰 안에서만**: 우리 서버(om·kma·air·aurora·drone-zones 등)로 보내는 좌표는 폰에서 0.05°(약 5 km) 칸으로 뭉갠 뒤 보냄(`app/privacy.js` roundForServer, weather-core의 kma도 같은 식). 서버는 위치를 저장하지 않음(캐시 키 = 5 km 칸·격자 번호). → 위치기반서비스 신고가 필요 없는 방향, **출시 전 전문가 확인**. 폰에서 외부 기관으로 바로 가는 호출(Open-Meteo 직접·MET·NOAA)은 해당 없음. 새 서버 호출을 만들면 꼭 이 함수를 거칠 것.
- **데이터**: 기본은 「수집하는 데이터 없음」(스토어 데이터 안전 표시). 무언가 모으게 되면 HS 확인 먼저.
- **나침반을 만들 때**(해·달 방향 나침반·AR 예정): 공통 규칙 = 메모 허브 `약속/나침반_v1.md`(ShotLab 기준 코드·공용 시험 `golden/ocr.json` 통과할 것). 방위 = 화면 위쪽(y) + 뒤 카메라(−z)의 수평 성분 합(getOrientation 방위만 쓰면 폰을 세우거나 젖힐 때 180° 뒤집힘) · 자편각 보정(한국 약 −8°) · 화면 회전 보정 · 정확도 낮으면 「8자로 돌려 주세요」. 참고 = 이쪽이에요 `TiltHeading.kt`·`headingFromEuler`.
- **시험판 오류 기록**: 화면 오류·Promise 오류 → 이 기기 localStorage(`rc.errlog.v1`, 최근 20개, `app/errlog.js`), 안드로이드 앱이 죽으면 `files/crash.txt` → 다음 실행 때 같은 기록으로 옮김. 어디로도 보내지 않음. 설정 → 「최근 오류」(기록이 있거나 관리자일 때) 복사·지우기 → HS가 작업 창에 붙여 넣음.

## 실행·시험·배포
- **안드로이드 시험판(12-06)**: `android/`(WebView 껍데기, 웹앱을 앱 안에 넣어 `https://appassets.androidplatform.net/`로 엶, 바깥 링크는 휴대폰 브라우저). **APK는 HS가 만들라고 할 때만(HS 12-07)** — 커밋을 `apk-build` 가지로 올리면(`git push -f origin HEAD:apk-build`) GitHub Actions `android-test`가 APK를 만들어 시험판 릴리스 `android-test`에 올림(`RainCatch-test.apk`, 앱 이름은 휴대폰 언어 따라 「RainCatch 시험판」/「RainCatch Test」(`res/values*/strings.xml`), 적응형 아이콘(바탕 #01051A + 로고), id `net.raincatch.app.test`). 서명 열쇠는 Actions 캐시에만(7일 안 쓰면 사라짐 → 그때는 지우고 다시 설치). targetSdk 34(출시 때 35 + 화면 가장자리 확인).
- 시험: `node test/run.mjs`(전부 통과해야 커밋) · 장소 색인 스크립트 `python3 tools/places/test_build.py`. 번역 검사: `python3 tools/check-i18n.py ja zh es fr`. golfwx: `node tools/build-golfwx.mjs --check`. 공용 파일: `node tools/sync-shared.mjs`(테스트가 복사본 일치 확인).
- 미리보기: `https://raw.githack.com/hsleedds/polychrome/<커밋>/index.html`(손님에게 안 보이는 시험판).
- **가상 시험대(12-15)**: `node tools/qa/run.mjs shots <폴더>` = 실제 크롬(Playwright)으로 13개 화면 × 갤럭시·아이폰 × 밝게·어둡게 찍고 오류 모음. 바깥 서비스는 `tools/qa/mock.mjs` 가짜 응답(작업 공간은 바깥 접속이 막힘), 장소 색인은 `places-data` 가지 kr/를 `/home/claude/qa/places`에 받아 두고 씀(`QA_PLACES`). 직접 조작은 `open()/go()` import. 한계: 지도(leaflet)·3D·met.no·aurora 함수는 못 띄움. 12-15 가상 시험 46건 → 가지 `qa-fixes`에서 모두 고침(지도·3D는 폰 확인 필요). 보안 남은 것: 관리자 여부가 기기 저장값(admin.mark)만 봄 → admin 함수 배포 뒤 서버 확인으로(광고 다시 켜기 전 필수, HS 결정).
- 배포: **HS가 시험판을 써 보고 「올려」라고 할 때만**(허브 규칙 12-05 09:22). 배포 전 시험판 링크 + 확인할 것 3~7줄을 먼저 드림.
- **백업 2중(HS 12-12)**: 1차 = GitHub(고칠 때마다 push), 2차 = 구글 드라이브 `라운드캐스트 백업/RainCatch/`에 `git bundle create RainCatch_<YYYYMMDD>.bundle --all`(작업한 날·큰 변경 뒤, 최근 7개만 남김). 비밀 키는 넣지 않음.
- Supabase: 표·함수 **추가**는 apply_migration으로 바로, 삭제·변경·Edge Function 배포는 HS 확인 먼저. 비밀 키는 대시보드 Secrets에만.

## 다음 할 일
1. 앱 설치 아이콘(manifest)·스토어용 크기는 출시 때.
2. 대화창 흐림(14px) 결정 · Open-Meteo 상용 구독(출시 전 필수).
3. 키 받으면: VWorld(배경지도·공역) · GIS건물통합정보 · API허브(과거 예보로 정확도 학습). 지도 바탕 만들기(브이월드 + Protomaps).
4. Open-Meteo 상용 키(OPEN_METEO_KEY) 넣으면 깃발 `om_proxy` 켜기. 남은 서버 함수 배포(HS 승인): air · collect · observe · score · aurora · admin. `juso`(코드만): 도로명주소 API 승인키(검색 + 좌표제공 따로) 받으면 Secrets `JUSO_KEY`·`JUSO_COORD_KEY` → 배포(index.ts+shape.js+utmk.js) → 깃발 `juso` 켜기.
5. **특보·태풍·지진 켜기(HS 승인 필요)**: 공공데이터포털 기상특보·태풍정보·예보구역정보·지진정보 승인 확인 → 배포 `alerts`(index.ts + kma-alerts.js + kma-mid.js + kma-zones-data.js) · `quakes`(index.ts) → `…/alerts?lat=37.55&lon=127.00` 응답에서 필드 이름 대조(t6 글 모양·태풍 필드, 다르면 `_shared/kma-alerts.js`만 고치고 `node tools/sync-shared.mjs`) → 깃발 `alerts`·`quakes` 켜기.
5-1. **도로날씨·지금 관측 켜기(HS 승인 필요)**: 공공데이터포털 「CCTV 기반 도로날씨정보」·「지상(종관, ASOS) 시간자료」 승인 확인(가능하면 API허브 키도 → Secret `KMA_HUB_KEY`) → 배포 `roadwx`(index.ts + roadwx-core.js + geo.js + dgk.js + stations.js) · `obsnow`(index.ts + obsnow-core.js + geo.js + dgk.js + asos-stations.js) → 첫 응답으로 칸 이름 대조(「확인 필요」: weatherNm 글자·코드 칸, sfctm2 칸 순서·WD 단위, ASOS 오늘 자료 여부) → 깃발 `roadwx`·`obsnow` 켜기. API허브 키가 없으면 roadwx용 CCTV 목록을 `node tools/build-road-cctv.mjs <CSV>`로 채울 것.
6. **중기 기온 도시 코드 확인**(키가 있는 곳에서): `ALERTS_URL=…/functions/v1/alerts ADMIN_TOKEN=… node tools/verify-mid-codes.mjs`(alerts 배포 뒤 `?job=verify`) 또는 `KMA_KEY=… node tools/verify-mid-codes.mjs`. 맞은 「확인 필요」 도시는 `TA_CITIES`로 옮기기. 같은 방법으로 `node tools/fetch-kma-zones.mjs` → `data/kma-zones.json`에 예보구역 목록 저장(서울 권역 `SEOUL_GWON`은 2026-06 특보구역 세분화 뒤 확인 필요).
7. **정확도 켜기(HS 필요)**: ① 공공데이터포털 「기상청_중기예보 조회서비스」 활용신청(KMA_KEY와 같은 키) ② ADMIN_TOKEN Secret + `private_config.cron_token` ③ HS 승인 뒤: `sql/03`·`04`·`08` 적용(08은 BEGIN…ROLLBACK 시험 먼저) → 함수 배포 `kma`(index.ts+kma-mid.js) · `collect`(index.ts+kma-mid.js+daily-agg.js) · `observe` · `score` → cron(sql/03 + 08의 `polychrome-collect-mid` 06:40·18:40 KST, `polychrome-fc-daily-clean`) → 중기 응답 확인 뒤 앱 스위치 `kma_mid` 켜기.
8. 확인할 것: 단기 PCP 시간 해석(`KMA_PCP_HOUR_ENDING`, 첫 실측 비교).
9. ⏳ 지켜볼 것(HS 12-07 「굿」): Seoul World Model 2(KAIST·네이버, arXiv 2612.05086, 서울 지도 기반 가상 날씨 영상) — 코드 공개되면 ① 상업 이용 라이선스 ② GPU·건당 비용 ③ 서울 밖 지원 확인 → 「이 날씨에 이 장소는 이렇게 보여요」 미리 보기로 쓸지 HS에게 질문.
10. 일본어·중국어 등 지역 이름은 지금 영어 — 필요하면 지오코딩 언어 추가.

## 주의할 점
- `app/i18n/*.json` 새 키는 **ko·en에 먼저**, 다른 4개 언어도 같은 키로(검사기 통과).
- OSM 타일은 개발용 정책 — 출시 전 브이월드/Protomaps로. 색인 조각 규칙을 바꾸면 `tools/places/build_index.py`·`app/places-index.js`·`test/fixtures/places-keys.json` 셋을 같이.
- `server/functions/roadwx|obsnow/`의 `*-core.js`·`geo.js`·`dgk.js`·`asos-stations.js`도 복사본(원본 `_shared/`), `roadwx/stations.js`는 `node tools/build-road-cctv.mjs`가 만듦.
- `server/functions/kma|collect|alerts/kma-*.js`·`daily-agg.js`는 복사본 — `_shared/` 원본만 고치고 `node tools/sync-shared.mjs`. `kma-zones-data.js`는 `node tools/fetch-kma-zones.mjs`가 `data/kma-zones.json`에서 만듦.
- 드론 규정·허가 안내(`data/drone/*.json`)는 확인 날짜를 꼭 갱신.
- 비밀 키·개인 위치를 저장소·허브에 적지 않는다.

## 연동
- **Roundcast**: `golfwx` 함수로 골프장 날씨 제공(docs/GOLFWX.md). 다른 앱도 쓰는 `alerts`·`quakes`·`roadwx`(골프장 가는 길)·`obsnow` 계약 = docs/SHARED-WEATHER.md. 연락은 메모 허브(hsleedds/hs-memo-hub) `받은편지/raincatch.md`, 하루 2번 확인(짧은 간격 규칙 CLAUDE.md 참고).

## 아이폰 대응
- 사파리 기준 확인 항목: `-webkit-backdrop-filter`, `env(safe-area-inset-*)`, 유튜브 `playsinline`, 날짜 입력, 국기는 SVG(이모지 아님 → 기기 무관). 실기기 확인은 HS 아이폰 프로 도착 후.
