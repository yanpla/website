#!/usr/bin/env bash
# Tests the simulation and rebuilds src/assets/mould.wasm, which is committed so that building the
# site doesn't need any of this. Requires Blood 0.0.22 (https://github.com/anomalyco/blood), Clang
# and wasm-ld. With Nix, wrap it in:
#
#   nix shell nixpkgs#llvmPackages.clang-unwrapped nixpkgs#lld -c mould/build.sh
set -euo pipefail
cd "$(dirname "$0")"
blood check
blood lint
blood test --engine vm
blood build mould.root --emit cdylib --target wasm32-unknown-unknown --opt 3 -o ../src/assets/mould.wasm
