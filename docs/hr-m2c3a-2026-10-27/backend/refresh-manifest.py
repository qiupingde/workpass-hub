"""Verify evidence bytes, or explicitly refresh hashes after reviewed formatting.

This never runs tests and never upgrades a test outcome. Source-byte changes
require a separate flag and retain the originally captured test-source hash.
"""

from pathlib import Path
import argparse
import datetime
import hashlib
import json


parser = argparse.ArgumentParser()
parser.add_argument("--refresh", action="store_true")
parser.add_argument("--accept-source-byte-change", action="store_true")
args = parser.parse_args()
repo = Path(__file__).resolve().parents[3]
manifest_path = repo / "docs/hr-m2c3a-2026-10-27/backend-results.json"
data = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
changed = []
for group in ("runtimeAndMigrationFiles", "testFiles", "evidenceFiles", "documentFiles"):
    for item in data.get(group, []):
        path = repo / item["path"]
        raw = path.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        source = group in ("runtimeAndMigrationFiles", "testFiles")
        if source:
            item.setdefault("testCaptureSha256", item["sha256"])
        if digest != item["sha256"] or len(raw) != item["bytes"]:
            changed.append(item["path"])
            if args.refresh:
                if source and not args.accept_source_byte_change:
                    raise SystemExit("Refusing to replace a tested-source hash: " + item["path"])
                item["sha256"] = digest
                item["bytes"] = len(raw)
        if source:
            item["changedSinceTestCapture"] = digest != item["testCaptureSha256"]
if args.refresh:
    data["manifestRefreshedAtUtc"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    manifest_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"refreshedFiles": changed, "testsRerun": False}))
else:
    print(json.dumps({"status": "mismatch" if changed else "verified", "changedFiles": changed}))
    raise SystemExit(1 if changed else 0)
