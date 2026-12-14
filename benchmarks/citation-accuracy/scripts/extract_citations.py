#!/usr/bin/env python3
"""Extract KDS/KCS citations from answers.

Python port of the citation pattern in src/core/citations.ts (CODE_PATTERN + CLAUSE_PATTERN),
so the benchmark counts citations the same way `verify_citation` does. Duplicate (code, clause)
pairs inside one answer are counted once, as the tool does.

Usage: extract_citations.py ANSWERS_DIR OUT_JSONL
ANSWERS_DIR holds {condition}_{batch}.json files: [{"id": ..., "answer": ...}, ...].
"""
import json
import re
import sys
from pathlib import Path

CODE = r"\b(KDS|KCS|EXCS|KRACS|KRCCS|KWCS|LHCS|NHCS|SMCS)\s*[-_]?\s*(\d{2})\s*[-_]?\s*(\d{2})\s*[-_]?\s*(\d{2})\b"
NOT_A_QUANTITY = r"(?![\d.]*\s*(?:배|이상|이하|미만|초과|kN|kPa|MPa|mm|cm|m\b|%|°))(?!\d)"
CLAUSE = (r"(?:\s*(?:의|,|:)?\s*(?:조항|항목)?\s*\(?\s*(?:(표|그림)\s*(\d{1,2}(?:\.\d{1,2})*-\d{1,2})"
          r"|(\d{1,2}(?:\.\d{1,2})+)(?:\s*\((\d{1,2})\))?" + NOT_A_QUANTITY + r"))?")
# Answers often put the standard's name between the code and the clause, e.g.
# "KDS 11 50 15(깊은기초 설계기준) 4.1.1.4". The tool's own pattern would read that as a code-only
# citation, so the benchmark also accepts one short parenthetical name there (one nested pair of
# parentheses allowed, as in "(얕은기초 설계기준(일반설계법), 2025)") and records it.
NAME = r"(?:\s*\(\s*((?:[^()\n]|\([^()\n]{0,30}\)){1,60}?)\s*\))?"
PATTERN = re.compile(CODE + NAME + CLAUSE, re.IGNORECASE)


def extract(text: str):
    seen, out = set(), []
    for m in PATTERN.finditer(text):
        ctype = m.group(1).upper()
        api = m.group(2) + m.group(3) + m.group(4)
        code = f"{ctype} {api[0:2]} {api[2:4]} {api[4:6]}"
        name = (m.group(5) or "").strip()
        if m.group(6) and m.group(7):
            label, kind = f"{m.group(6)} {m.group(7)}", "table" if m.group(6) == "표" else "figure"
        elif m.group(8):
            label = f"{m.group(8)} ({m.group(9)})" if m.group(9) else m.group(8)
            kind = "clause"
        else:
            label, kind = "", "none"
        key = f"{code}|{label}"
        if key in seen:
            continue
        seen.add(key)
        out.append({"code": code, "clause": label, "kind": kind, "name_given": name, "key": key})
    return out


def main(answers_dir: str, out_path: str) -> None:
    rows = []
    for f in sorted(Path(answers_dir).glob("*.json")):
        condition = f.stem.split("_")[0]
        for item in json.loads(f.read_text(encoding="utf-8")):
            for c in extract(item["answer"]):
                rows.append({"condition": condition, "id": item["id"], **c})
    with open(out_path, "w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"{len(rows)} citations -> {out_path}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
