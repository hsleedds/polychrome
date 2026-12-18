#!/usr/bin/env bash
# RainCatch 시험판 서명 열쇠(도장) 준비 — HS 12-18 「도장 고정」
# 저장소가 공개라 열쇠 파일을 그대로 둘 수 없음 → 비밀번호(저장소 비밀값 RC_SIGN_PASS)로
# 암호화한 파일 android/signing/raincatch-test.jks.enc 만 main 에 둔다.
#   1) main 에 암호화 파일이 있으면 → 풀어서 씀(늘 같은 도장 → 덮어 설치)
#   2) 없으면 → 캐시에서 되살린 옛 열쇠(있으면, 지금 깔린 앱과 같은 도장) 또는 새 열쇠를
#      암호화해 main 에 올림(처음 한 번)
# 쓰는 법: prepare.sh <열쇠 파일 경로>   (환경: RC_SIGN_PASS, GH_TOKEN, GITHUB_REPOSITORY)
# 손으로 풀기: openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 \
#              -in raincatch-test.jks.enc -out rc-test.jks   (비밀번호 = RC_SIGN_PASS)
set -euo pipefail
OUT="$1"
ENC_PATH="android/signing/raincatch-test.jks.enc"
STOREPASS="raincatch-test"   # 열쇠 안쪽 비밀번호(예전부터 공개 값) — 지켜 주는 건 바깥 암호화
CIPHER=(-aes-256-cbc -pbkdf2 -iter 600000 -md sha256)

if [ -z "${RC_SIGN_PASS:-}" ]; then
  echo "::error::저장소 비밀값 RC_SIGN_PASS 가 없어요. 넣은 뒤 다시 실행하세요(임시 도장으로는 만들지 않음)."
  exit 1
fi
if [ "${#RC_SIGN_PASS}" -lt 20 ]; then
  echo "::error::RC_SIGN_PASS 가 너무 짧아요(20자 이상)."
  exit 1
fi

fingerprint() {
  keytool -list -v -keystore "$1" -storepass "$STOREPASS" -alias raincatch | grep -m1 'SHA256:' | sed 's/^[[:space:]]*//'
}

TMP_ENC="$(mktemp)"
if gh api "repos/$GITHUB_REPOSITORY/contents/$ENC_PATH?ref=main" -H "Accept: application/vnd.github.raw" > "$TMP_ENC" 2>/dev/null && [ -s "$TMP_ENC" ]; then
  openssl enc -d "${CIPHER[@]}" -pass env:RC_SIGN_PASS -in "$TMP_ENC" -out "$OUT" \
    || { echo "::error::암호화 도장을 못 풀었어요 — RC_SIGN_PASS 가 처음 값과 다른 것 같아요."; rm -f "$TMP_ENC"; exit 1; }
  rm -f "$TMP_ENC"
  echo "저장된 고정 도장 사용 · $(fingerprint "$OUT")"
  exit 0
fi
rm -f "$TMP_ENC"

if [ -s "$OUT" ]; then
  KIND="캐시의 옛 도장 보존"
  echo "캐시에 있던 옛 도장을 고정합니다(지금 깔린 앱과 같은 도장)."
else
  KIND="새 도장(캐시에 옛 도장 없음)"
  echo "캐시에 옛 도장이 없어 새 도장을 만듭니다(지금 깔린 앱은 한 번 지우고 깔아야 함)."
  keytool -genkeypair -keystore "$OUT" -alias raincatch -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$STOREPASS" -keypass "$STOREPASS" -dname "CN=RainCatch Test"
fi

ENC_FILE="$(mktemp)"
openssl enc -e "${CIPHER[@]}" -salt -pass env:RC_SIGN_PASS -in "$OUT" -out "$ENC_FILE"
# 올리기 전에 되풀어 보기(같은 파일이 나와야 함)
CHECK="$(mktemp)"
openssl enc -d "${CIPHER[@]}" -pass env:RC_SIGN_PASS -in "$ENC_FILE" -out "$CHECK"
cmp -s "$OUT" "$CHECK" || { echo "::error::암호화 확인 실패"; rm -f "$CHECK" "$ENC_FILE"; exit 1; }
rm -f "$CHECK"

gh api -X PUT "repos/$GITHUB_REPOSITORY/contents/$ENC_PATH" \
  -f message="서명 도장(암호화) 고정 저장: $KIND · $(fingerprint "$OUT") [skip ci]" \
  -f branch=main \
  -f content="$(base64 -w0 "$ENC_FILE")" > /dev/null
rm -f "$ENC_FILE"
echo "도장을 암호화해 main 에 고정 저장 · $(fingerprint "$OUT")"
