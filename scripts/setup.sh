#!/bin/sh
# Installs the tools the contract tests and scripts need, outside the repository:
#   forge, anvil, cast  Foundry v1.5.1  https://github.com/foundry-rs/foundry/releases/tag/v1.5.1
#   solc                Solidity 0.8.30 https://github.com/ethereum/solidity/releases/tag/v0.8.30
# into ${OS_TOOLS:-$HOME/.cache-os}. Only github.com release downloads are used (no installer scripts, no
# binaries.soliditylang.org). The Linux x86-64 files are checked against the SHA-256 sums below.
#
#   sh scripts/setup.sh        (or: npm run setup)
#
# Then `npm test`, `npm run build`, `npm run chain` and `npm run gas` find the tools on their own. To use tools
# from somewhere else, set FORGE, ANVIL, CAST and SOLC to full paths, or put them on the PATH.
set -eu

FOUNDRY=v1.5.1
SOLC=0.8.30
DIR="${OS_TOOLS:-$HOME/.cache-os}"
FOUNDRY_LINUX_AMD64_SHA256=73640b01bd9ed29fdb4965085099371f8cf0dbbec3e2086cf54564efc4dcfe88
SOLC_LINUX_SHA256=f3e987dc6ecebd4bd350c48edcbc320b46cf9e3109bd3fc3d88f1acaf4c428f7

os=$(uname -s); arch=$(uname -m)
case "$os-$arch" in
  Linux-x86_64)  ftar="foundry_${FOUNDRY}_linux_amd64.tar.gz";  sbin=solc-static-linux; fsum=$FOUNDRY_LINUX_AMD64_SHA256; ssum=$SOLC_LINUX_SHA256 ;;
  Linux-aarch64) ftar="foundry_${FOUNDRY}_linux_arm64.tar.gz";  sbin=""; fsum=""; ssum="" ;;
  Darwin-arm64)  ftar="foundry_${FOUNDRY}_darwin_arm64.tar.gz"; sbin=solc-macos; fsum=""; ssum="" ;;
  Darwin-x86_64) ftar="foundry_${FOUNDRY}_darwin_amd64.tar.gz"; sbin=solc-macos; fsum=""; ssum="" ;;
  *) echo "Unsupported platform $os-$arch: install Foundry $FOUNDRY and solc $SOLC by hand and set FORGE/ANVIL/CAST/SOLC." >&2; exit 1 ;;
esac

check() { # file expected-sha256 (empty: not pinned for this platform)
  if [ -z "$2" ]; then echo "  note: no pinned checksum for $os-$arch; sha256 is $(shasum -a 256 "$1" 2>/dev/null || sha256sum "$1")"; return 0; fi
  got=$( (sha256sum "$1" 2>/dev/null || shasum -a 256 "$1") | cut -d' ' -f1)
  if [ "$got" != "$2" ]; then echo "Checksum mismatch for $1: got $got, expected $2" >&2; exit 1; fi
}

mkdir -p "$DIR"
if [ ! -x "$DIR/foundry-$FOUNDRY/forge" ]; then
  echo "Downloading Foundry $FOUNDRY ($ftar)"
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/foundry.tgz" "https://github.com/foundry-rs/foundry/releases/download/$FOUNDRY/$ftar"
  check "$tmp/foundry.tgz" "$fsum"
  mkdir -p "$DIR/foundry-$FOUNDRY"
  tar -xzf "$tmp/foundry.tgz" -C "$DIR/foundry-$FOUNDRY"
  rm -rf "$tmp"
fi
if [ ! -x "$DIR/solc-$SOLC/solc" ]; then
  if [ -z "$sbin" ]; then echo "No official solc $SOLC binary for $os-$arch: build it or set SOLC." >&2; exit 1; fi
  echo "Downloading solc $SOLC ($sbin)"
  mkdir -p "$DIR/solc-$SOLC"
  curl -fsSL -o "$DIR/solc-$SOLC/solc.part" "https://github.com/ethereum/solidity/releases/download/v$SOLC/$sbin"
  check "$DIR/solc-$SOLC/solc.part" "$ssum"
  chmod +x "$DIR/solc-$SOLC/solc.part"
  mv "$DIR/solc-$SOLC/solc.part" "$DIR/solc-$SOLC/solc"
fi
"$DIR/foundry-$FOUNDRY/forge" --version | head -1
"$DIR/solc-$SOLC/solc" --version | tail -1
echo "Tools ready in $DIR"
