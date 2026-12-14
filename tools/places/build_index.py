#!/usr/bin/env python3
"""RainCatch 장소 검색 색인 만들기 (HS 12-07: 카카오·MapTiler 유료 → OpenStreetMap 색인, 0원)

입력: `osmium export -f geojsonseq -a type,id` 결과(한 줄에 GeoJSON 하나, 줄 앞 RS(0x1e) 있어도 됨)
출력(out 폴더, 예: out/kr):
  meta.json            {v, built, source, attribution, license, count, fields, shards:{열쇠: 개수}}
  ko/<열쇠>.json       한글 단어 첫 글자별 조각
  en/<열쇠>.json       로마자 단어 첫 글자별 조각
  x/x.json             숫자·그 밖의 글자로 시작하는 단어
조각 한 줄 = [이름_ko, 이름_en(없으면 ""), 위도(소수 5자리), 경도, 종류 코드, 높이 m 또는 null, 중요도 0~15]
  조각 안은 중요도 높은 순.

조각 나누기(앱 app/places-index.js 의 keyLevels 와 똑같아야 함 — test/fixtures/places-keys.json 으로 둘 다 검사):
  이름을 띄어쓰기로 나눈 **각 단어의 첫 글자**로 넣는다(「북한산 백운대」는 ㅂ 조각 두 곳 모두에 들어감).
  한글 음절:  0단계 ko/cNN (첫소리 번호, 된소리는 예사소리로 합침: ㄲ→ㄱ ㄸ→ㄷ ㅃ→ㅂ ㅆ→ㅅ ㅉ→ㅈ)
              1단계 ko/cNN-MM (첫소리 + 가운뎃소리 번호)
              2단계 ko/sXXXX (그 음절의 유니코드 16진수)
  로마자:     0단계 en/a  →  1단계 en/ab (두 번째 글자, a-z·0-9 아니면 _). 악센트는 떼고 소문자.
  그 밖:      x/x (한 조각)
  0단계 조각이 LIMIT 바이트를 넘으면 그 묶음만 1단계로, 1단계도 넘으면 2단계로 쪼갠다.
  앱은 검색어 첫 글자로 [2단계, 1단계, 0단계] 열쇠를 만들어 meta.shards 에 있는 첫 열쇠의 조각 하나만 받는다.

외부 패키지 없음(파이썬 표준 라이브러리만). 시험: python3 tools/places/test_build.py
"""
import json, math, os, re, sys, unicodedata
from datetime import datetime, timezone

LIMIT = 250_000  # 조각 하나 목표 크기(바이트) — 300 KB 아래로
ATTRIBUTION = "지도 © OpenStreetMap 기여자"
LICENSE = "ODbL 1.0 (https://www.openstreetmap.org/copyright)"
FIELDS = ["name_ko", "name_en", "lat", "lon", "kind", "ele", "imp"]

# ---------- 종류 ----------
# 코드: 앱 app/places-index.js KIND_GROUP 과 맞춘다(새 코드를 넣으면 앱 쪽 묶음도 추가).
PLACE = {"city": "ci", "town": "tn", "village": "vi", "hamlet": "hm", "suburb": "sb", "quarter": "qt",
         "neighbourhood": "nb", "island": "is", "islet": "il"}
NATURAL = {"peak": "pk", "volcano": "vo", "beach": "be", "cape": "cp", "cliff": "cl", "waterfall": "wf", "bay": "by",
           "ridge": "rg", "saddle": "sd", "hot_spring": "hs", "rock": "rk", "valley": "va"}
TOURISM = {"viewpoint": "vp", "attraction": "at", "museum": "mu", "camp_site": "cs", "picnic_site": "pi",
           "theme_park": "tp", "zoo": "zo"}
LEISURE = {"park": "pa", "nature_reserve": "nr", "garden": "ga", "golf_course": "go", "marina": "ma"}
MAN_MADE = {"lighthouse": "lh", "tower": "tw", "bridge": "br", "pier": "pr"}
WATERWAY = {"dam": "dm", "waterfall": "wf"}
AEROWAY = {"aerodrome": "ap", "heliport": "hp"}

BASE_IMP = {"ci": 10, "tn": 8, "np": 8, "is": 6, "vo": 6, "vp": 6, "ap": 6, "at": 5, "tb": 5, "be": 5, "wf": 5,
            "tp": 5, "zo": 5, "lh": 5, "ot": 5, "pk": 4, "vi": 4, "sb": 4, "mu": 4, "cp": 4, "by": 4, "hs": 4,
            "nr": 4, "dm": 4, "qt": 3, "il": 3, "hi": 3, "cl": 3, "rg": 3, "sd": 3, "va": 3, "cs": 3, "pa": 3,
            "ga": 3, "go": 3, "ma": 3, "tw": 3, "br": 3, "st": 3, "ps": 3, "nb": 2, "rk": 2, "pi": 2, "pr": 2,
            "hm": 1, "pw": 1, "hp": 1}


def classify(t):
    """태그 → 종류 코드(없으면 None). 앞쪽 규칙이 우선."""
    g = t.get
    if g("boundary") == "national_park" or (g("boundary") == "protected_area" and (g("protect_class") == "2" or str(g("name", "")).endswith("국립공원"))):
        return "np"
    if g("place") in PLACE: return PLACE[g("place")]
    if g("natural") in NATURAL: return NATURAL[g("natural")]
    if g("tourism") in TOURISM: return TOURISM[g("tourism")]
    if g("waterway") in WATERWAY: return WATERWAY[g("waterway")]
    if g("historic"): return "hi"
    if g("mountain_pass") == "yes": return "ps"
    if g("man_made") in MAN_MADE:
        if g("man_made") == "tower" and g("tower:type") == "observation": return "ot"
        return MAN_MADE[g("man_made")]
    if g("aeroway") in AEROWAY: return AEROWAY[g("aeroway")]
    if g("railway") == "station": return "st"
    if g("leisure") in LEISURE: return LEISURE[g("leisure")]
    if g("amenity") == "place_of_worship": return "tb" if g("religion") == "buddhist" else "pw"
    return None


def parse_ele(v):
    if v is None: return None
    s = re.sub(r"(\d),(\d{3})(?!\d)", r"\1\2", str(v)).replace(",", ".")  # 1,950 → 1950 · 12,5 → 12.5
    m = re.match(r"\s*(-?\d+(?:\.\d+)?)", s)
    if not m: return None
    e = float(m.group(1))
    if not (-500 < e < 9000): return None
    return int(round(e))


# 골프장(HS 12-14 「골프장 이름으로도 검색」): 실내·연습 시설과 코스 조각 이름은 빼고, 진짜 골프장은 앞으로
GOLF_SKIP = re.compile(r"스크린|게이트볼|아카데미|시뮬|^[^가-힣]{0,10}\s*course$|^.{1,4}코스$", re.I)
GOLF_MAIN = re.compile(r"(?i)c\.?c\b|g\.?c\b|cc$|gc$|컨트리|골프클럽|골프장|골프\s*(&|앤드?)?\s*리조트|country\s*club|golf\s*(club|resort|links)")
GOLF_PRACTICE = re.compile(r"연습장|골프랜드|range|파크\s?골프", re.I)


def golf_ok(name):
    """골프장 종류(go)로 넣을 이름인지 — 스크린골프·게이트볼·아카데미·「IN코스」 같은 코스 조각은 뺀다"""
    return not GOLF_SKIP.search(name or "")


def importance(kind, t, ele):
    s = BASE_IMP.get(kind, 1)
    if kind == "go":
        nm = t.get("name:ko") or t.get("name") or ""
        if GOLF_PRACTICE.search(nm): s = 1
        elif GOLF_MAIN.search(nm): s += 3
    if t.get("wikidata"): s += 3
    if t.get("wikipedia") or t.get("wikipedia:ko") or t.get("wikipedia:en"): s += 1
    if t.get("name:en"): s += 1
    if kind in ("pk", "vo") and ele is not None:
        s += 2 if ele >= 1000 else 1 if ele >= 500 else 0
    return max(0, min(15, s))


# ---------- 이름 ----------
HANGUL = re.compile(r"[가-힣]")
PAREN = re.compile(r"\s*[\(（][^\)）]*[\)）]\s*")


def names(t):
    ko = (t.get("name:ko") or "").strip()
    raw = (t.get("name") or "").strip()
    if not ko:
        ko = PAREN.sub(" ", raw).strip() or raw
    en = (t.get("name:en") or "").strip()
    if not en and raw and not HANGUL.search(raw) and raw != ko:
        en = raw
    if en == ko: en = ""
    return ko, en


# ---------- 중심점 ----------
def ring_centroid(r):
    a = cx = cy = 0.0
    for i in range(len(r) - 1):
        x0, y0 = r[i][0], r[i][1]; x1, y1 = r[i + 1][0], r[i + 1][1]
        c = x0 * y1 - x1 * y0
        a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c
    if abs(a) < 1e-14:
        xs = [p[0] for p in r]; ys = [p[1] for p in r]
        return sum(xs) / len(xs), sum(ys) / len(ys), 0.0
    return cx / (3 * a), cy / (3 * a), abs(a) / 2


def centroid(geom):
    """GeoJSON geometry → (lon, lat). 면은 가장 큰 바깥 고리의 면적 중심, 선은 길이 가운데 점."""
    if not geom: return None
    ty, c = geom.get("type"), geom.get("coordinates")
    if not c: return None
    if ty == "Point": return c[0], c[1]
    if ty == "LineString":
        if len(c) == 1: return c[0][0], c[0][1]
        seg = [math.dist(c[i], c[i + 1]) for i in range(len(c) - 1)]
        half, acc = sum(seg) / 2, 0.0
        for i, d in enumerate(seg):
            if acc + d >= half and d > 0:
                f = (half - acc) / d
                return c[i][0] + (c[i + 1][0] - c[i][0]) * f, c[i][1] + (c[i + 1][1] - c[i][1]) * f
            acc += d
        return c[0][0], c[0][1]
    if ty == "MultiLineString":
        return centroid({"type": "LineString", "coordinates": max(c, key=len)})
    if ty == "Polygon":
        x, y, _ = ring_centroid(c[0]); return x, y
    if ty == "MultiPolygon":
        best = max((ring_centroid(p[0]) for p in c if p and p[0]), key=lambda v: v[2], default=None)
        return (best[0], best[1]) if best else None
    return None


# ---------- 조각 열쇠 ----------
DOUBLE = {1: 0, 4: 3, 8: 7, 10: 9, 13: 12}  # ㄲ ㄸ ㅃ ㅆ ㅉ → ㄱ ㄷ ㅂ ㅅ ㅈ


def fold(s):
    """비교용: NFC → 악센트 떼기(로마자) → 소문자. 한글 음절은 그대로."""
    out = []
    for ch in unicodedata.normalize("NFC", s):
        if "가" <= ch <= "힣": out.append(ch); continue
        d = unicodedata.normalize("NFD", ch)
        out.append("".join(x for x in d if not unicodedata.combining(x)))
    return "".join(out).lower()


def key_levels(token):
    """단어 → [0단계, 1단계, (2단계)] 열쇠. 빈 단어는 []."""
    w = fold(token).strip()
    if not w: return []
    ch = w[0]
    if "가" <= ch <= "힣":
        i = ord(ch) - 0xAC00
        cho, jung = i // 588, (i % 588) // 28
        cho = DOUBLE.get(cho, cho)
        return [f"ko/c{cho:02d}", f"ko/c{cho:02d}-{jung:02d}", f"ko/s{ord(ch):04x}"]
    if "a" <= ch <= "z":
        n = w[1] if len(w) > 1 and (w[1].isascii() and w[1].isalnum()) else "_"
        return [f"en/{ch}", f"en/{ch}{n}"]
    return ["x/x"]


TOKEN_SPLIT = re.compile(r"[\s·,/]+")  # 하이픈은 나누지 않음(Sinpyeong-ri → 한 단어)
# 단어 첫머리로 쓰지 않는 흔한 꼬리말(이것만으로 조각이 수십만 바이트가 됨 — 첫 실행 en/ri 870 KB). 이름 첫 단어는 항상 넣는다.
STOP = {"ri", "dong", "do", "gu", "si", "gun", "eup", "myeon", "ga", "ro", "gil", "the", "of", "station", "temple", "park", "san"}


def tokens(e):
    seen = []
    for nm in (e[0], e[1]):
        for i, w in enumerate(TOKEN_SPLIT.split(nm or "")):
            w = w.strip("()[]'\"")
            if not w or w in seen: continue
            if i > 0 and fold(w) in STOP: continue
            seen.append(w)
    return seen


# ---------- 읽기 ----------
def read_features(path):
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip().lstrip("\x1e").strip()
            if not line: continue
            try: yield json.loads(line)
            except json.JSONDecodeError: continue


def entries_from(features):
    out, seen = [], {}
    for ft in features:
        t = ft.get("properties") or {}
        if not t.get("name") and not t.get("name:ko"): continue
        kind = classify(t)
        if not kind: continue
        c = centroid(ft.get("geometry"))
        if not c: continue
        lon, lat = c
        if not (-90 <= lat <= 90 and -180 <= lon <= 180): continue
        ko, en = names(t)
        if not ko: continue
        if kind == "go" and not golf_ok(ko): continue
        ele = parse_ele(t.get("ele"))
        e = [ko, en, round(lat, 5), round(lon, 5), kind, ele, importance(kind, t, ele)]
        # 같은 이름이 약 1 km 안에 겹치면(노드+면 둘 다 있는 산·절 등) 중요도 높은 하나만
        k = (ko, round(lat, 2), round(lon, 2))
        if k in seen:
            j = seen[k]
            if e[6] > out[j][6] or (e[6] == out[j][6] and e[5] is not None and out[j][5] is None): out[j] = e
            continue
        seen[k] = len(out); out.append(e)
    return out


def dump(rows):
    return json.dumps(rows, ensure_ascii=False, separators=(",", ":"))


def shard(entries, limit=LIMIT):
    """{열쇠: [줄...]} — 0단계에서 시작해 limit 넘는 묶음만 다음 단계로."""
    def group(items, level):
        g = {}
        for e, lv in items:
            k = lv[min(level, len(lv) - 1)]
            g.setdefault(k, []).append((e, lv))
        return g

    items = []
    for e in entries:
        for w in tokens(e):
            lv = key_levels(w)
            if lv: items.append((e, lv))
    out = {}

    def place(groups, level):
        for k, its in groups.items():
            rows = list({id(e): e for e, _ in its}.values())
            maxlv = max(len(lv) for _, lv in its) - 1
            if len(dump(rows).encode()) > limit and level < maxlv:
                place(group(its, level + 1), level + 1)
            else:
                rows.sort(key=lambda r: (-r[6], r[0]))
                out[k] = rows
    place(group(items, 0), 0)
    return out


def build(src, outdir, source="OpenStreetMap", version=None, limit=LIMIT):
    entries = entries_from(read_features(src))
    shards = shard(entries, limit)
    os.makedirs(outdir, exist_ok=True)
    sizes = {}
    for k, rows in shards.items():
        p = os.path.join(outdir, k + ".json")
        os.makedirs(os.path.dirname(p), exist_ok=True)
        s = dump(rows)
        with open(p, "w", encoding="utf-8") as f: f.write(s)
        sizes[k] = len(s.encode())
    now = datetime.now(timezone.utc)
    meta = {
        "v": version or now.strftime("%Y%m%d"), "built": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": source, "attribution": ATTRIBUTION, "license": LICENSE, "count": len(entries),
        "fields": FIELDS, "shards": {k: len(v) for k, v in sorted(shards.items())},
    }
    with open(os.path.join(outdir, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    return meta, sizes


def main(argv):
    if len(argv) < 3:
        print("사용: build_index.py <places.geojsonseq> <out/kr> [출처 설명]"); return 2
    meta, sizes = build(argv[1], argv[2], argv[3] if len(argv) > 3 else "OpenStreetMap")
    big = sorted(sizes.items(), key=lambda x: -x[1])[:5]
    print(f"장소 {meta['count']}개 · 조각 {len(sizes)}개 · 합계 {sum(sizes.values()) // 1024} KB")
    print("큰 조각:", ", ".join(f"{k} {v // 1024} KB" for k, v in big))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
