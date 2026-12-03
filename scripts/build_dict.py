"""Build compact offline dictionary assets for the web app.

Sources (all open data):
- ECDICT-derived lexicon payload from WRM-FW/VOCA (MIT)
- ECDICT resemble.txt / wordroot.txt / lemma.en.txt (MIT)

Outputs:
- public/data/dict-core.json   words + examples + rich entries
- public/data/dict-rel.json    confusable groups + roots + word families
"""

import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
DATA.mkdir(parents=True, exist_ok=True)


def load_payload():
    with open(ROOT / "scripts" / "v103_lexicon_payload.json", encoding="utf-8") as f:
        return json.load(f)


def build_core(payload):
    words = [[w[0], w[1], w[2]] for w in payload["words"]]
    core = {
        "meta": {
            "source": "ECDICT open corpus",
            "count": len(words),
            "version": 1,
        },
        "words": words,
        "examples": payload["examples"],
        "rich": payload["rich"],
        "books": payload["books"],
    }
    path = DATA / "dict-core.json"
    with open(path, "w", encoding="utf-8") as f:
        json.dump(core, f, ensure_ascii=False, separators=(",", ":"))
    return path


def parse_resemble(path):
    groups = []
    current = None
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if line.startswith("% "):
                if current:
                    groups.append(current)
                names = [x.strip() for x in line[2:].split(",") if x.strip()]
                current = {"words": names, "note": ""}
            elif current is not None:
                current["note"] += line + "\n"
    if current:
        groups.append(current)
    return groups


def parse_roots(path):
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    roots = {}
    for key, value in raw.items():
        roots[key] = {
            "meaning": value.get("meaning", ""),
            "origin": value.get("origin", ""),
            "words": value.get("example", []),
        }
    return roots


def parse_families(path, vocabulary):
    groups = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line or line.startswith(";"):
                continue
            if "->" not in line:
                continue
            head, tail = line.split("->", 1)
            lemma = head.split("/")[0].strip()
            forms = [x.strip() for x in tail.split(",") if x.strip()]
            all_forms = [lemma] + forms
            hits = [w for w in all_forms if w in vocabulary]
            if lemma in vocabulary and len(hits) > 1:
                groups.append(hits)
    return groups


def build_rel():
    vocabulary = {w[0] for w in load_payload()["words"]}
    resemble = parse_resemble(ROOT / "scripts" / "resemble.txt")
    roots = parse_roots(ROOT / "scripts" / "wordroot.txt")
    families = parse_families(ROOT / "scripts" / "lemma.en.txt", vocabulary)

    rel = {
        "meta": {
            "resembleGroups": len(resemble),
            "roots": len(roots),
            "families": len(families),
        },
        "resemble": resemble,
        "roots": roots,
        "families": families,
    }
    path = DATA / "dict-rel.json"
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rel, f, ensure_ascii=False, separators=(",", ":"))
    return path


if __name__ == "__main__":
    payload = load_payload()
    p1 = build_core(payload)
    p2 = build_rel()
    for p in (p1, p2):
        print(p.name, f"{p.stat().st_size / 1024 / 1024:.2f} MB")
