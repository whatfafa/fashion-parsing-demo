"""Crawl the author's public file index and fetch the indexed files in one batch."""
import argparse
import hashlib
import json
import time
import zipfile
from pathlib import Path

import requests

REPO = "bearpaw/clothing-co-parsing"
REVISION = "fe34fb77721a9973fbae92c05f7f12b664d10110"
TREE = f"https://api.github.com/repos/{REPO}/git/trees/{REVISION}?recursive=1"
ARCHIVE = f"https://codeload.github.com/{REPO}/zip/{REVISION}"
DEFAULT_ROOT = Path(__file__).resolve().parent / "data" / "ccp"


def fetch(url, destination):
    partial = destination.with_suffix(".part")
    for attempt in range(6):
        try:
            with requests.Session() as session:
                session.trust_env = attempt % 2 == 0
                session.headers["User-Agent"] = "fashion-parsing-course/1.0"
                with session.get(url, stream=True, timeout=(12, 75)) as response:
                    response.raise_for_status()
                    with partial.open("wb") as out:
                        for chunk in response.iter_content(262144):
                            out.write(chunk)
            partial.replace(destination)
            return
        except requests.RequestException:
            if attempt == 5:
                raise
            time.sleep(1 + attempt)


def collect(root):
    root.mkdir(parents=True, exist_ok=True)
    index = root / "tree.json"
    archive = root / "source.zip"
    if not index.exists():
        fetch(TREE, index)
    tree = json.loads(index.read_text(encoding="utf8"))
    if tree["sha"] != REVISION or tree["truncated"]:
        raise ValueError("Incomplete source index")
    if not zipfile.is_zipfile(archive):
        fetch(ARCHIVE, archive)
    sources = []
    with zipfile.ZipFile(archive) as batch:
        prefix = batch.namelist()[0].split("/")[0]
        for entry in tree["tree"]:
            path = entry["path"]
            if entry["type"] != "blob" or not (
                path.startswith(("photos/", "annotations/")) or path == "label_list.mat"
            ):
                continue
            data = batch.read(prefix + "/" + path)
            blob = hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
            if blob != entry["sha"]:
                raise ValueError(f"Source integrity mismatch: {path}")
            dest = root / "raw" / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            sources.append({"path": path, "git_blob": blob,
                            "url": f"https://raw.githubusercontent.com/{REPO}/{REVISION}/{path}"})
    (root / "sources.json").write_text(json.dumps(sources, indent=2), encoding="utf8")
    print(f"Collected {len(sources)} verified files in {root}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    collect(parser.parse_args().root)
