import json
from pathlib import Path


def test_release_metadata():
    root = Path(__file__).resolve().parents[1]
    info = (root / "app_info.txt").read_text(encoding="utf-8")
    current = info.split("[CHANGELOG]", 1)[1].strip().split("\n\n", 1)[0]
    header, notes = current.split("\n", 1)
    version, date, title = header.removeprefix("### ").split(" | ")
    assert f"VERSION = {version}" in info.splitlines()
    readme = (root / "README.md").read_text(encoding="utf-8")
    latest = readme.split("## 🆕 Последние изменения", 1)[1].split("> Полная история", 1)[0]
    assert latest.strip() == f"### v{version} — {title} *({date})*\n{notes}"
    for directory in (root, root / "frontend"):
        package = json.loads((directory / "package.json").read_text(encoding="utf-8"))
        lock = json.loads((directory / "package-lock.json").read_text(encoding="utf-8"))
        assert version == package["version"] == lock["version"] == lock["packages"][""]["version"]
