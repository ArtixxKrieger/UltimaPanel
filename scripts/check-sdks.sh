#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ALLOW_MISSING=0
if [[ "${1:-}" == "--allow-missing" ]]; then
  ALLOW_MISSING=1
fi

missing=0
require_tool() {
  local name="$1"
  if ! command -v "$name" >/dev/null 2>&1; then
    echo "Missing required tool: $name" >&2
    missing=1
  fi
}

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "== Java SDK =="
require_tool javac
require_tool java
if command -v javac >/dev/null 2>&1 && command -v java >/dev/null 2>&1; then
  mkdir -p "$TMP_DIR/java-classes"
  javac -encoding UTF-8 --release 8 -d "$TMP_DIR/java-classes" \
    "$ROOT/sdk/java/src/main/java/com/ultimapanel/license/UltimaLicenseClient.java" \
    "$ROOT/sdk/java/src/test/java/com/ultimapanel/license/UltimaLicenseClientSelfCheck.java"
  java -cp "$TMP_DIR/java-classes" com.ultimapanel.license.UltimaLicenseClientSelfCheck
fi

echo "== C++ SDK =="
require_tool cmake
require_tool g++
if command -v cmake >/dev/null 2>&1 && command -v g++ >/dev/null 2>&1; then
  cmake -S "$ROOT/sdk/cpp" -B "$TMP_DIR/cpp-build" -DCMAKE_BUILD_TYPE=Release -DULTIMA_LICENSE_BUILD_TESTS=ON
  cmake --build "$TMP_DIR/cpp-build" --parallel
  (cd "$TMP_DIR/cpp-build" && ctest --output-on-failure)

  echo "== C++ example =="
  cmake -S "$ROOT/examples/cpp" -B "$TMP_DIR/example-cpp" -DCMAKE_BUILD_TYPE=Release
  cmake --build "$TMP_DIR/example-cpp" --parallel
fi

if [[ "$missing" -ne 0 ]]; then
  if [[ "$ALLOW_MISSING" -eq 1 ]]; then
    echo "Some tools were missing; skipped those checks." >&2
    exit 0
  fi
  echo "Install the missing tools (see .github/workflows/sdk-check.yml) and re-run." >&2
  exit 1
fi

echo "All SDK checks passed."
