# Packaging and release qualification

## Current packaging inputs

The Tauri v2 config builds the web bundle from `app/dist`; all web assets must be local. The icon set lives in `app/src-tauri/icons`. The standalone web manifest and service worker are in `app/public` and `app/src/offline`. The app entry point still needs to call `registerOfflineCache()` for browser builds. Run `node app/scripts/write-offline-assets.mjs` after the production web build to copy the service worker to the web root and generate the full precache list. Cache publication is transactional: a failed first install leaves the online app usable, and a failed update leaves the last completed cache selected.

## Platform build prerequisites

| Target | Build host and signing prerequisite | Evidence to attach |
| --- | --- | --- |
| Android APK/AAB | Android SDK, platform tools, JDK and Rust Android targets. Release signing keystore and passwords come from the harness secret store; never commit them. | Install and launch APK on a physical Android device; capture permission prompt behavior; record AAB/APK SHA-256 and signing certificate fingerprint. |
| iOS | macOS, Xcode, Apple development team and signing identity/profile. Tauri iOS project must be initialized and provisioned by the harness. | Install on a physical iPhone/iPad; verify camera prompt and file picker; record archive/IPA checksum and team/profile identity. |
| macOS | macOS, Apple Developer signing identity; notarization credentials for distribution outside the App Store. | Launch signed app, test file access, and record DMG/app checksum, signing identity and notarization result. |
| Windows | Windows toolchain and a trusted code-signing certificate for public distribution. | Install and launch installer on a clean Windows machine; record installer checksum and signer identity. |
| Linux desktop | Linux build dependencies for Tauri/WebKitGTK and the Rust target. | Install and launch the selected AppImage/deb/rpm artifact; record checksum. |

Signing material must be injected only in CI/harness secrets. Release builds fail closed when signing material is missing; do not publish unsigned production installers under a release label. Android/iOS platform projects are generated with the pinned Tauri CLI in the harness checkout after dependencies are installed. Regenerate them from the app root; retain only source project files and platform permission descriptions, not build outputs or secrets.

## Permission descriptions

Camera access is requested only when the user chooses Take photo. File and photo-library access is requested only through the operating system picker after Choose image. Explain that selected images are processed on-device and are not uploaded. The web build uses browser camera permission after a user gesture and the browser file picker; no background camera access is needed. The Tauri capability set should expose only the required picker/camera commands and app-owned storage paths. Do not grant shell, arbitrary filesystem, updater, or remote URL access as a convenience. Android should declare camera access only for camera capture, not broad media reads when the platform picker suffices. iOS requires `NSCameraUsageDescription` with the same user-facing explanation. Keep those declarations in the generated platform projects and confirm them in the final built package.

## Harness release handoff

The harness owns CI, SAST, repository publication, tags and web hosting. Test a single immutable commit, then publish the same revision. The hosted site must expose `/release-manifest.json` with this shape:

```json
{
  "revision": "full-tested-git-commit",
  "repository": "https://public-repository-url",
  "artifacts": [
    { "target": "android-apk", "name": "reader.apk", "url": "https://download-url", "sha256": "64-lowercase-hex-digits" }
  ]
}
```

After publication run `node app/scripts/qualify-release.mjs --site https://published-site --revision FULL_COMMIT`. It verifies the hosted manifest revision, public commit page, and downloads every listed artifact to calculate SHA-256. Save its output with the CI run. The harness must also check that the repository tag resolves to the same commit, and compare the manifest's artifact inventory with the actual platform build outputs. This lane cannot attest publication, signing, or physical-device results; report each as missing until the harness supplies evidence.

## Artifact inventory

Expected downloadable targets are Android APK and AAB, iOS IPA or signed distribution archive, macOS DMG (and app archive if the harness publishes it), Windows MSI and/or NSIS installer, plus the standalone web deployment. List exact filenames, target, tested commit, signing identity, and SHA-256 in the release manifest. Do not describe a source archive as a platform installer.
