# Build 13 App rollback evidence

The ZIP is the exact GitHub Pages artifact for Build 13 from workflow run
46721065843. The hosted release reports source commit
`f24640fa06935d6d3f53cf3285da0b3323e434c6`. The original App repository
keeps the ZIP at `reports/cw-235-build-13-rollback/github-pages.zip`.
The verifier and result stay in Git.

Run this check against the retained ZIP with Python 3.11 or later.

```text
python -B verify-build13-pages.py <path-to-github-pages.zip>
```

The verifier reads the archive without extracting it. It checks the ZIP
digest, the exact hosted manifest and index, the source commit, the DEX
graph, and every file listed in the hosted manifest.

## If hosted verification fails after cutover

1. Hold new release activity and record which App, worker and Chat backend
   versions are active. Preserve the current and original transaction
   journals, receipts and funded positions. Keep uncertain sends on hold
   under their original contract and wallet.
2. Verify this archive again and use the reviewed rollback under the
   required host and service approvals. Restore the original App on the
   same origin to retain access to its browser records. Keep the candidate
   artifacts and any hash-named files still in use by open tabs.
3. Check the original hosted release marker, the DEX, P2P and Chat
   bindings, and the worker and backend state independently. Keep pending
   Chat confirmations attached to the deployment that admitted the
   upload. Resume only after those checks pass.

The archive covers the App files. The browser journals, worker state, backend
configuration, and chain assets require separate verification. The original
Book exit remains a cutover gate.


The [local browser rehearsal](../cw-235-predecessor-recovery/browser-current-rollback-continuity.json)
restored Build 13 at the same origin and then reopened the candidate. Both
releases kept their pending DEX and P2P records, including a Direct refund. The candidate entry asset
remained available during the restore. The rehearsal used synthetic records.

The [current Pool build rehearsal](../cw-235-predecessor-recovery/active-pool-rollback-continuity.json)
repeated the browser check with the byte-verified replacement App. It also
verified the local rollback package and reproduced all 5,750 replacement
files on reinstall. The current harness reads the checked Pages package
and the extracted Build 13 archive.


## Exact rollback package rehearsal

The rollback package keeps every verified Build 13 file and restores its
original release marker, entry and manifest. The same package adds the 55
immutable replacement assets that open tabs can still request. Each of those
assets has a separate SHA-256 entry in the [package evidence](rollback-package-reinstall.json).
The replacement App can be reinstalled from this rollback package. The normal
strict Pages preparation reproduced all 5,750 files in its manifest.

1. Extract the verified Build 13 Pages archive into a new local directory.
   Use that directory as `build` and the archived graph as `graph` in
   `prepareStaticSite` from `scripts/prepare-pages-static-site.cjs`. Set
   `previous` to the verified replacement Pages manifest and a reader for its
   local immutable assets. Use a new directory as `output`.
2. Verify each archived file in the output and each added asset against its
   recorded SHA-256. Keep the archived `BUILD_MANIFEST.json` byte for byte
   inside the output. The strict reinstall uses this manifest to admit
   Build 13 as the predecessor. Keep the added asset inventory with the
   release evidence.
3. Before any authorized restore, check that the active replacement still
   matches the reviewed evidence. During and after the restore, preserve both
   releases' pending records and follow the worker and backend checks above.
