"""Reject tracked files and evidence artifacts that exceed repository size policy."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from collections.abc import Iterable
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
MAX_TRACKED_FILE_BYTES = 500 * 1024
MAX_EVIDENCE_FILE_BYTES = 200 * 1024
SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _load_manifest_entries(
    root: Path,
    manifest_path: str,
    collection: str,
    path_field: str,
    base_path: str,
) -> tuple[dict[Path, tuple[str, str]], list[str]]:
    manifest = root / manifest_path
    issues: list[str] = []
    registrations: dict[Path, tuple[str, str]] = {}
    if not manifest.is_file():
        return registrations, [f"missing manifest: {manifest_path}"]
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return registrations, [f"invalid manifest {manifest_path}: {exc}"]
    entries = data.get(collection, []) if isinstance(data, dict) else []
    if not isinstance(entries, list):
        return registrations, [f"invalid {collection} list in {manifest_path}"]
    base = (root / base_path).resolve()
    for index, entry in enumerate(entries):
        label = f"{manifest_path}:{collection}[{index}]"
        if not isinstance(entry, dict):
            issues.append(f"invalid manifest entry: {label}")
            continue
        relative = entry.get(path_field)
        digest = entry.get("sha256")
        if not isinstance(relative, str) or not relative:
            issues.append(f"missing {path_field}: {label}")
            continue
        if not isinstance(digest, str) or not SHA256_RE.fullmatch(digest):
            issues.append(f"missing or invalid sha256: {label}")
            continue
        registered_path = (base / relative).resolve()
        if not registered_path.is_relative_to(root.resolve()):
            issues.append(f"manifest path escapes repository: {label}")
            continue
        registrations[registered_path] = (digest.lower(), manifest_path)
    return registrations, issues


def _manifest_registry(root: Path) -> tuple[dict[Path, tuple[str, str]], list[str]]:
    fonts, font_issues = _load_manifest_entries(
        root,
        "resources/fonts/bundle.json",
        "fonts",
        "file",
        "resources/fonts",
    )
    components, component_issues = _load_manifest_entries(
        root,
        "resources/manifests/components.json",
        "components",
        "path",
        "resources",
    )
    return {**fonts, **components}, [*font_issues, *component_issues]


def audit_repository(root: Path, tracked_paths: Iterable[str]) -> list[str]:
    """Return repository hygiene violations for tracked files and all evidence artifacts."""
    root = root.resolve()
    registrations, issues = _manifest_registry(root)
    for relative in tracked_paths:
        path = root / relative
        if not path.is_file() or path.stat().st_size <= MAX_TRACKED_FILE_BYTES:
            continue
        registration = registrations.get(path.resolve())
        if registration is None:
            issues.append(
                "tracked file exceeds 500 KiB without a manifest entry: "
                f"{relative} ({path.stat().st_size} bytes)"
            )
            continue
        expected, manifest_path = registration
        actual = _sha256(path)
        if actual != expected:
            issues.append(
                f"SHA-256 mismatch for {relative}: {manifest_path} "
                f"declares {expected}, actual {actual}"
            )

    evidence = root / "evidence"
    if evidence.is_dir():
        for path in sorted(evidence.rglob("*")):
            if path.is_file() and path.stat().st_size > MAX_EVIDENCE_FILE_BYTES:
                relative = path.relative_to(root).as_posix()
                issues.append(
                    f"evidence file exceeds 200 KiB: {relative} ({path.stat().st_size} bytes)"
                )
    return issues


def main() -> int:
    try:
        result = subprocess.run(
            [
                "git",
                "-C",
                str(REPO_ROOT),
                "ls-files",
                "--cached",
                "--others",
                "--exclude-standard",
                "-z",
            ],
            check=True,
            capture_output=True,
        )
    except (OSError, subprocess.CalledProcessError) as exc:
        print(f"[repo-hygiene] FAIL cannot enumerate tracked files: {exc}", file=sys.stderr)
        return 1
    tracked = [
        item.decode("utf-8", errors="surrogateescape")
        for item in result.stdout.split(b"\0")
        if item
    ]
    issues = audit_repository(REPO_ROOT, tracked)
    if issues:
        print("[repo-hygiene] FAIL", file=sys.stderr)
        for issue in issues:
            print(f"  - {issue}", file=sys.stderr)
        return 1
    print(
        "[repo-hygiene] PASS: tracked files <= 500 KiB are manifest-registered; "
        "evidence files <= 200 KiB; font bundle SHA-256 entries valid"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
