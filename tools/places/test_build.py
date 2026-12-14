#!/usr/bin/env python3
"""장소 색인 만들기 시험 (네트워크 없음). 사용: python3 tools/places/test_build.py"""
import json, os, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_index as B

FIX = os.path.join(HERE, "fixture.geojsonseq")
KEYS = os.path.join(HERE, "..", "..", "test", "fixtures", "places-keys.json")
ok = 0


def check(cond, msg):
    global ok
    if not cond: print("FAIL", msg); sys.exit(1)
    ok += 1


# 열쇠 — 앱(app/places-index.js)과 같은 표로 검사
for w, want in json.load(open(KEYS, encoding="utf-8")):
    check(B.key_levels(w) == want, f"key_levels({w!r}) = {B.key_levels(w)} ≠ {want}")

# 종류·이름·중심점
check(B.classify({"natural": "peak"}) == "pk", "peak")
check(B.classify({"amenity": "place_of_worship", "religion": "buddhist"}) == "tb", "temple")
check(B.classify({"man_made": "tower", "tower:type": "observation"}) == "ot", "obs tower")
check(B.classify({"boundary": "protected_area", "protect_class": "2"}) == "np", "protected_area 2")
check(B.classify({"amenity": "cafe"}) is None, "cafe 제외")
check(B.classify({"leisure": "golf_course"}) == "go", "골프장")
check(not B.golf_ok("블루원 스크린") and not B.golf_ok("IN코스") and not B.golf_ok("HILL Course") and not B.golf_ok("게이트볼장"), "골프: 스크린·코스 조각 제외")
check(B.golf_ok("남서울cc") and B.golf_ok("스카이72 골프장 바다코스") and B.golf_ok("Everis Golf & Resort"), "골프: 골프장 유지")
check(B.importance("go", {"name": "남서울cc"}, None) > B.importance("go", {"name": "경원골프연습장"}, None), "골프: 골프장 > 연습장")
check(B.names({"name": "시험공원 (Test Park)"}) == ("시험공원", ""), "괄호 떼기")
check(B.names({"name": "Busan Tower", "name:ko": "부산타워"}) == ("부산타워", "Busan Tower"), "로마자 name → en")
check(B.parse_ele("1,950 m") == 1950 and B.parse_ele("12,7") == 13, "ele 천 단위 쉼표·소수 쉼표")
check(B.parse_ele("836") == 836 and B.parse_ele("x") is None, "ele")
x, y = B.centroid({"type": "Polygon", "coordinates": [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]]})
check(abs(x - 1) < 1e-9 and abs(y - 1) < 1e-9, "면 중심")
x, y = B.centroid({"type": "LineString", "coordinates": [[0, 0], [4, 0]]})
check(abs(x - 2) < 1e-9 and y == 0, "선 가운데")
x, y = B.centroid({"type": "MultiPolygon", "coordinates": [[[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]], [[[10, 10], [10.1, 10], [10.1, 10.1], [10, 10]]]]})
check(abs(x - 0.5) < 1e-9, "여러 면 → 가장 큰 면")

# 전체 만들기
with tempfile.TemporaryDirectory() as d:
    meta, sizes = B.build(FIX, d, "fixture", version="t1")
    check(meta["count"] == 9, f"장소 수 {meta['count']} (이름 없는 산·카페·json 아닌 줄 빼고, 남한산성 겹침 하나로)")
    check(meta["attribution"] == "지도 © OpenStreetMap 기여자" and meta["v"] == "t1", "meta")
    sh = meta["shards"]
    check("ko/c07" in sh and sh["ko/c07"] == 4, f"ㅂ 조각(북한산 백운대·북한마을·봉은사·부산타워) {sh}")
    check("ko/c02" in sh and "en/n" in sh and "x/x" in sh and "en/b" in sh, f"조각 열쇠 {sorted(sh)}")
    rows = json.load(open(os.path.join(d, "ko/c07.json"), encoding="utf-8"))
    check(rows[0][0] == "북한산 백운대" and rows[0][4] == "pk" and rows[0][5] == 836, "중요도 높은 순·높이")
    check(rows[0][6] > rows[-1][6], "정렬")
    nh = json.load(open(os.path.join(d, "ko/c02.json"), encoding="utf-8"))
    check(len(nh) == 1 and nh[0][1] == "Namhansanseong" and nh[0][6] == 3 + 3 + 1, "겹침 → wikidata 쪽 남김")
    hl = [r for r in json.load(open(os.path.join(d, "ko/c18.json"), encoding="utf-8")) if r[4] == "np"][0]
    check(abs(hl[2] - 33.35) < 1e-6 and abs(hl[3] - 126.55) < 1e-6, "국립공원 중심")
    check(all(len(r) == 7 for r in rows), "줄 모양 7칸")

    # 작은 한도로 쪼개기: ㅂ 묶음이 1·2단계로 내려감
    d2 = os.path.join(d, "small")
    meta2, sizes2 = B.build(FIX, d2, "fixture", limit=60)
    keys = sorted(meta2["shards"])
    check("ko/c07" not in keys and any(k.startswith("ko/c07-") or k.startswith("ko/sbd") or k.startswith("ko/sbe") for k in keys), f"쪼개기 {keys}")
    # 한 열쇠 계층에서 겹치지 않음: 어떤 열쇠도 다른 열쇠의 0/1단계가 아님
    for w in ["북한산", "봉은사", "북한마을", "백운대"]:
        lv = B.key_levels(w)
        hit = [k for k in reversed(lv) if k in meta2["shards"]]
        check(len(hit) == 1, f"{w} 열쇠 하나만 {hit}")

print(f"ok {ok}")
