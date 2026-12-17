#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
module_root="$(cd "$script_dir/.." && pwd)"
dice_source=""
output_dir="$script_dir/build"

while (($# > 0)); do
  case "$1" in
    --dice-source|-s)
      dice_source="${2:?Missing value for $1}"
      shift 2
      ;;
    --output|-o)
      output_dir="${2:?Missing value for $1}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--output DIR] [--dice-source DIR]"
      echo "Builds the Linux native DiceDriver host (dice-host) and copies the runtime kit."
      echo "Requires g++ (or \$CXX) and either system nlohmann/json.hpp or --dice-source with Dice/json.hpp."
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

cxx="${CXX:-g++}"
if ! command -v "$cxx" >/dev/null 2>&1; then
  echo "A C++17 compiler (such as g++) is required." >&2
  exit 1
fi

include_args=()
if [[ -n "$dice_source" ]]; then
  include_dir="$(cd "$dice_source/Dice" && pwd)"
  if [[ ! -f "$include_dir/json.hpp" ]]; then
    echo "Dice source must contain Dice/json.hpp" >&2
    exit 1
  fi
  include_args+=("-I$include_dir")
elif [[ ! -f /usr/include/nlohmann/json.hpp && ! -f /usr/local/include/nlohmann/json.hpp ]]; then
  echo "Install nlohmann-json3-dev or pass --dice-source pointing to a Dice! source directory with Dice/json.hpp." >&2
  exit 1
fi

mkdir -p "$output_dir/runtime"
dest="$(cd "$output_dir" && pwd)"

"$cxx" -O2 -std=c++17 -Wall -Wextra \
  "${include_args[@]}" \
  -o "$dest/dice-host" \
  "$script_dir/host.cpp" \
  -ldl -pthread

cp "$script_dir/server.mjs" "$script_dir/setup.mjs" "$dest/runtime/"
cp "$module_root/dice-bridge-connector.mjs" \
  "$module_root/DICE-BRIDGE-README.md" \
  "$module_root/DICE-BRIDGE-README.zh-CN.md" \
  "$dest/"

echo "$dest/dice-host"
