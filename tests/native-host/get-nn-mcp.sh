#!/usr/bin/env bash
# Puts the published nn_mcp of NN_Analysis and a picture with a person into a folder, for
# agent.test.js and TC-EXT-25 (docs/ai-requests/TC.md): get-nn-mcp.sh <linux|windows> <folder>
# The sums are those of the release page; a new version changes the three lines.
set -euo pipefail
VERSION=v0.1.1
LINUX=c952b67354ceb9b14786fbee6c17c75d6a5dc026dd72e822e9113dc2d48f319c
WINDOWS=c9c19c3877da5c82efd63a2d407bd73d8ca63642b508cb63c70c36d1dcfe7ebc

sum=$LINUX
if [ "$1" = windows ]; then sum=$WINDOWS; fi
get() { # address, file, sha256
  curl -fsSL --retry 3 -o "$2" "$1"
  echo "$3 *$2" | sha256sum -c -
}
mkdir -p "$2/program"
cd "$2"
get "https://github.com/melchi45/NN_Analysis/releases/download/$VERSION/nn_mcp-$1-x64.zip" nn_mcp.zip "$sum"
if [ "$1" = windows ]; then
  7z x -bd -y -oprogram nn_mcp.zip > /dev/null # Git Bash has no unzip
else
  unzip -q -o nn_mcp.zip -d program
  chmod +x program/nn_mcp
fi
# Of darknet, which is in the public domain: a person, a dog and a horse.
get https://raw.githubusercontent.com/pjreddie/darknet/f6afaabcdf85f77e7aff2ec55c020c0e297c77f9/data/person.jpg person.jpg cdcbab947e46110fc2b77784ac54ddbbab2640f1e44cb5e91fc8984a9793a7d1
