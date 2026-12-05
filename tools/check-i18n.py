"""번역 파일 검사: 키가 en.json과 같은지, {자리표시}가 같은지. 사용: python3 tools/check-i18n.py ja zh es fr"""
import json, re, sys
base = json.load(open("app/i18n/en.json"))
ko = json.load(open("app/i18n/ko.json"))
ph = lambda s: sorted(re.findall(r"\{(\w+)\}", s)) if isinstance(s, str) else []
bad = 0
for l in sys.argv[1:]:
    try: d = json.load(open(f"app/i18n/{l}.json"))
    except Exception as e: print(l, "읽기 실패", e); bad += 1; continue
    miss = [k for k in base if k not in d]; extra = [k for k in d if k not in base and k not in ko]
    phb = [k for k in base if k in d and ph(base[k]) != ph(d[k])]
    hangul = [k for k, v in d.items() if isinstance(v, str) and re.search(r"[가-힣]", v)]
    print(f"{l}: {len(d)} 키 · 빠짐 {len(miss)} · 남는 키 {len(extra)} · 자리표시 다름 {len(phb)} · 한글 남음 {len(hangul)}")
    for k in (miss + phb + hangul)[:15]: print("   ", k)
    bad += len(miss) + len(phb)
sys.exit(1 if bad else 0)
