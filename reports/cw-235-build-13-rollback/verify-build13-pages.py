import argparse
import hashlib
import json
import re
import tarfile
import zipfile
from pathlib import Path, PurePosixPath


ZIP_SHA = "f99282637f21972443b13b85eead1dc703fe8f4dd9484cb5874c5d1d444305ff"
MANIFEST_SHA = "62412e4b563a8435015e129a92885eaaacab2d13a0894a4332f26329de584956"
COMMIT = "f24640fa06935d6d3f53cf3285da0b3323e434c6"
GRAPH = "5045070b8faad2caab781e2981ad3300b7d916016b7a1d354fe59b12a1d1c239"
META = {"BUILD_MANIFEST.json", "release.json", "DEX_BUILD_IDENTITY.json", "CNAME", ".nojekyll"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def inspect(archive_path):
    with archive_path.open("rb") as source:
        require(hashlib.file_digest(source, "sha256").hexdigest() == ZIP_SHA, "Pages ZIP identity differs")
    hashes = {}
    metadata = {}
    total = 0
    with zipfile.ZipFile(archive_path) as bundle:
        entries = bundle.infolist()
        require(len(entries) == 1 and entries[0].filename in {"artifact.tar", "artifact.tar.gz"},
                "Unexpected Pages artifact format")
        require(entries[0].file_size <= 1024**3, "Pages archive exceeds read bound")
        with bundle.open(entries[0]) as stream, tarfile.open(fileobj=stream, mode="r|*") as tree:
            for entry in tree:
                name = entry.name.removeprefix("./")
                path = PurePosixPath(name)
                require(not path.is_absolute() and ".." not in path.parts and "\\" not in name
                        and ":" not in name, "Unsafe Pages member path")
                if entry.isdir():
                    continue
                require(entry.isfile() and name == path.as_posix() and name not in hashes and len(hashes) < 6000,
                        "Unexpected or duplicate Pages member")
                total += entry.size
                require(total <= 1024**3, "Pages tree exceeds read bound")
                member = tree.extractfile(entry)
                if name in META:
                    require(entry.size <= 1024**2, "Pages metadata exceeds read bound")
                    payload = member.read()
                    metadata[name] = payload
                    hashes[name] = hashlib.sha256(payload).hexdigest()
                else:
                    hashes[name] = hashlib.file_digest(member, "sha256").hexdigest()
    require(set(metadata) == META, "Pages metadata is incomplete")
    require(hashes["BUILD_MANIFEST.json"] == MANIFEST_SHA, "Archive manifest differs from the hosted manifest")
    manifest = json.loads(metadata["BUILD_MANIFEST.json"])
    require(manifest["schema"] == "CHECKED_BETA_APP_STATIC_TREE_V1" and manifest["graph"] == GRAPH,
            "Pages manifest identity differs")
    expected = manifest["files"]
    require(len(expected) == 5695, "Hosted file count differs")
    for name, digest in expected.items():
        require(hashes.get(name) == digest, f"Pages manifest member differs: {name}")
    extra = set(hashes) - set(expected)
    require(extra == {"BUILD_MANIFEST.json", "release.json", "CNAME", ".nojekyll"}, "Unexpected Pages files")
    require(hashes["index.html"] == manifest["indexSha256"], "Pages index digest differs")
    require(json.loads(metadata["release.json"]) == {"commit": COMMIT, "network": "coti-testnet"},
            "Pages source identity differs")
    require(json.loads(metadata["DEX_BUILD_IDENTITY.json"]) == {"schema": "CURRENT_DEX_BUILD_V1", "graph": GRAPH},
            "Pages DEX graph differs")
    require(metadata["CNAME"].strip() == b"chainwhisper.app" and not metadata[".nojekyll"],
            "Pages hosting metadata differs")
    return {
        "schema": "CW235_BUILD13_PAGES_ROLLBACK_V1",
        "repository": "RosuLaurentiu/ChainWhisper",
        "workflowRun": 46721065843,
        "workflowArtifact": 15525783756,
        "sourceCommit": COMMIT,
        "dexGraph": GRAPH,
        "zipSha256": ZIP_SHA,
        "zipBytes": archive_path.stat().st_size,
        "hostedManifestSha256": MANIFEST_SHA,
        "hostedIndexSha256": manifest["indexSha256"],
        "verifiedManifestFiles": len(expected),
        "verifiedArchiveFiles": len(hashes),
        "uncompressedSiteBytes": total,
        "archiveLocationFromAppRoot": "reports/cw-235-build-13-rollback/github-pages.zip",
        "restoredToHost": False,
        "browserJournalRead": False,
        "backendOrWorkerRestored": False,
        "releaseAdmission": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Verify the exact hosted Build 13 Pages rollback artifact")
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    print(json.dumps(inspect(args.archive), indent=2))
