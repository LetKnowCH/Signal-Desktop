# LetKnow Desktop Staging

This fork links to a registered LetKnow staging phone. It uses a separate desktop profile and the LetKnow staging chat service. Wallet requests, invoice creation, and contact linking use https://wallet.stage.letknow.info.

## Build on Apple Silicon

Use Node 24.22.0 and the pnpm version in package.json. Install the Rust toolchain selected by the libsignal checkout, plus its normal native build dependencies. From the desktop repository, run the following commands.

```sh
pnpm install --frozen-lockfile
bash scripts/letknow/build-native.sh
pnpm run generate
pnpm start
```

The native script pins libsignal v0.106.0 and applies the bundled network patch. Set LETKNOW_LIBSIGNAL_DIR to reuse a checkout at that revision. Run the script again after reinstalling the JavaScript dependencies. The application checks the native staging host at startup.

Link the app from the phone's linked device screen. Select Wallet on Desktop and sign in with a merchant test account. Enter the authenticator code if requested. Wallet links created with the old local directory must be linked again in Wallet account.

The app uses the macOS proxy decision for the staging chat and wallet hosts. HTTPS_PROXY can override the chat proxy. LETKNOW_PAYMENT_PROXY can override the wallet proxy.

## Check and package

```sh
pnpm exec tsc --noEmit
node --experimental-test-module-mocks --experimental-transform-types --test scripts/letknow/wallet-test.mjs
SIGNAL_ENV=production SKIP_SIGNING_SCRIPT=1 CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac dir --arm64 --publish never -c.electronDist=node_modules/electron/dist -c.directories.output=release
codesign --force --deep --sign - --entitlements build/entitlements.mac.plist 'release/mac-arm64/LetKnow Desktop Staging.app'
codesign --verify --deep --strict 'release/mac-arm64/LetKnow Desktop Staging.app'
```

The resulting bundle has a local ad hoc signature. The default build target is macOS ARM64. Wallet tests use simulated merchant responses and cannot move money.
