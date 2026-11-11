#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$PWD
src=${LETKNOW_LIBSIGNAL_DIR:-"$root/.letknow-build/libsignal"}
if [[ ! -d "$src/.git" ]]; then
  git clone --depth 1 --branch v0.106.0 https://github.com/signalapp/libsignal.git "$src"
fi
cd "$src"
[[ "$(git rev-parse HEAD)" == fc90b90fa2b9c37822fa47ba0e0dcdf387a0c071 ]]
if ! git apply --reverse --check "$root/scripts/letknow/network.patch" 2>/dev/null; then
  git apply "$root/scripts/letknow/network.patch"
fi
cp "$root/scripts/letknow/letknow-stage.cer" rust/net/res/
export RUSTFLAGS='--cfg tokio_unstable --cfg aes_armv8'
export CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0
cargo build --locked -p libsignal-node --features log/release_max_level_info
platform=$(node -p 'process.platform + "-" + process.arch')
case "$platform" in
  darwin-*) library=libsignal_node.dylib ;;
  linux-*) library=libsignal_node.so ;;
  *) echo "Unsupported native build host: $platform" >&2; exit 1 ;;
esac
dst="$root/node_modules/@signalapp/libsignal-client/prebuilds/$platform/@signalapp+libsignal-client.node"
# Replace the project copy atomically without writing through a package-store hard link.
cp "target/debug/$library" "$dst.tmp"
mv "$dst.tmp" "$dst"
node -e 'if(require(process.argv[1]).LetKnow_StagingChatHost() !== "chat.stage.letknow.info") process.exit(1)' "$dst"
