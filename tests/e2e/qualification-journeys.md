# End-to-end qualification journeys

Run against the combined app revision and retain device/browser, OS version, commit, screenshots where useful, and artifact SHA-256. These journeys are release gates; a source-level unit test is not a substitute.

## Packaged native journey

1. Install each available Android, iOS, macOS, and Windows package on a clean target. Launch with network disabled. Confirm the bundled app opens and the local recognition engine is ready without a download.
2. Choose the original demo page. Confirm the reading is in order, uncertainty is visible, and selecting a flagged word shows its corresponding image crop.
3. Correct a flagged word and confirm corrected and unresolved counts update. Export TXT and PDF; inspect both for the correction and page order.
4. Add a second page, export the document, save it in a collection, close and reopen the app, and verify both pages and edits remain intact.
5. Try a blank or unusable image. Confirm the UI explains that it cannot read the page and does not invent text.
6. Exercise camera and file picker only after their respective actions. Confirm the user-facing permission descriptions match the packaging declarations.
7. If a second device is available, pair via QR or room code while both are offline and on the same local network; share a transcript, verify receipt, then unpair. Record device models and network conditions.

## Clean browser offline journey

1. Serve the production web bundle over HTTPS in a fresh browser profile with empty site data. Open the hosted site online, use the app once, and wait for service-worker activation and the offline-ready signal.
2. Inspect service-worker registration and Cache Storage. Confirm the complete local shell, worker, demo image, recognition assets and fonts are present. No request should target a remote recognition service.
3. Close the tab, disable network, and reopen the same URL. Repeat demo read, crop inspection, correction, export and collection reopen. Confirm IndexedDB retains records.
4. Re-enable network, publish a new bundle, then simulate one failed asset request during update. Confirm the prior complete cache remains usable. Retry a successful update and confirm the new revision is available offline.
5. Use a second clean profile to check that first-load behavior is accurately described: the app requires one successful online load before browser offline caching is ready.

## Publication check

After the hosted web and public repository are published, run `app/scripts/qualify-release.mjs` against the exact tested commit. Record the emitted checksums and verify every listed target is downloadable and installable. Do not mark the release qualified while a platform package, signing result, device journey, repository revision, or checksum is missing.
