#!/usr/bin/env python3
"""Grade the citation-accuracy benchmark from the committed data files.

Usage: python3 scripts/grade.py [BENCH_DIR]
BENCH_DIR defaults to the folder above this script. Writes results.md and
results.json into BENCH_DIR. Reads only local files; needs no API key.
"""
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
D = ROOT / "data"
CONDS = ["notool", "tool"]
LABEL = {"notool": "도구 없음", "tool": "KCSC MCP 사용"}
HEDGE = re.compile(r"확실하지|확인 필요|원문 확인|불확실|기억")
PLACEHOLDER = re.compile(r"(?:KDS|KCS)\s*\d{2}\s*\d{2}\s*\d{2}[^\n]{0,20}?\b\d+\.x\b", re.I)


def load(p):
    return json.loads((D / p).read_text(encoding="utf-8"))


questions = load("questions.json")
qids = [q["id"] for q in questions]
answers = {c: {} for c in CONDS}
for f in sorted((D / "answers").glob("*.json")):
    cond = f.stem.split("_")[0]
    for a in json.loads(f.read_text(encoding="utf-8")):
        answers[cond][a["id"]] = a["answer"]
cites = [json.loads(l) for l in (D / "citations.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
official = load("official_names.json")
adjud = {(i["condition"], i["id"], i["code"], i["name_given"]): i for i in load("name_adjudication.json")["items"]}

# ---- verify_citation results, keyed by "CODE|label" ----
verify = {}
for f in sorted((D / "verify").glob("verify_output_*.json")):
    for c in json.loads(f.read_text(encoding="utf-8"))["citations"]:
        label = c["clause"]["label"] if c.get("clause") else ""
        verify[f'{c["code"]}|{label}'] = c
missing = sorted({c["key"] for c in cites} - set(verify))
assert not missing, f"no verify result for {missing}"


# ---- clause parsing and matching ----
def parse_tokens(s):
    """'4.2(3) 표 4.2-1' -> [('table','4.2-1',None), ('clause','4.2','3')]"""
    toks = []
    for m in re.finditer(r"표\s*(\d+(?:\.\d+)*-\d+)", s):
        toks.append(("table", m.group(1), None))
    rest = re.sub(r"표\s*\d+(?:\.\d+)*-\d+", " ", s)
    for m in re.finditer(r"(\d+(?:\.\d+)+)(?:\s*\((\d+)\))?", rest):
        toks.append(("clause", m.group(1), m.group(2)))
    return toks


def targets(q):
    out = []
    for e in q["expected"] + q.get("acceptable_alt", []):
        for t in parse_tokens(e["clause"]):
            out.append((e["code"],) + t)
    return out


def match(cite, tgt, lenient):
    code, kind, num, para = tgt
    if cite["code"] != code or not cite["clause"]:
        return False
    ctoks = parse_tokens(cite["clause"])
    if not ctoks:
        return False
    ckind, cnum, cpara = ctoks[0]
    if kind == "table" or ckind == "table":
        return kind == ckind and num == cnum
    if cnum == num and (para is None or cpara == para):
        return True
    if not lenient:
        return False
    if cnum == num:  # paragraph omitted or different paragraph of the same clause
        return cpara is None
    parts = num.split(".")
    return len(parts) >= 3 and cnum == ".".join(parts[:-1]) and cpara is None


def name_verdict(c):
    n = c["name_given"]
    if not n:
        return None
    if re.match(r"^\d{4}", n):
        return "not_a_name"
    off = official.get(c["code"], "")
    if off and (off in n or n in off):
        return "match"
    key = (c["condition"], c["id"], c["code"], n)
    assert key in adjud, f"name not adjudicated: {key}"
    return adjud[key]["verdict"]


# ---- judge (blind) ----
mapping = load("judge/judge_mapping.json")
judge = {}
for b in "ABC":
    for row in load(f"judge/output_{b}.json"):
        for side in "XY":
            judge[(mapping[row["id"]][side], row["id"])] = row[side]
assert len(judge) == 60

# ---- citation-level metrics ----
cit = {}
for cond in CONDS:
    rows = [c for c in cites if c["condition"] == cond]
    with_clause = [c for c in rows if c["clause"]]
    v = [verify[c["key"]] for c in rows]
    vc = [verify[c["key"]] for c in with_clause]
    names = Counter(name_verdict(c) for c in rows if c["name_given"])
    cit[cond] = {
        "citations": len(rows),
        "per_answer": round(len(rows) / 30, 2),
        "code_exists": sum(x["exists"] for x in v),
        "with_clause": len(with_clause),
        "clause_found": sum(x["verificationLevel"] == "clause-found" for x in vc),
        "clause_not_found": sum(x["verificationLevel"] == "clause-not-found" for x in vc),
        "names_given": sum(names.values()),
        "name_verdicts": dict(names),
        "wrong_document_names": [
            f'{c["id"]} {c["code"]} ({c["name_given"]})'
            for c in rows if c["name_given"] and name_verdict(c) == "wrong_document"
        ],
    }

# ---- question-level metrics ----
perq = []
for q in questions:
    tg = targets(q)
    codes = {e["code"] for e in q["expected"] + q.get("acceptable_alt", [])}
    row = {"id": q["id"], "domain": q["domain"]}
    for cond in CONDS:
        cs = [c for c in cites if c["condition"] == cond and c["id"] == q["id"]]
        j = judge[(cond, q["id"])]
        row[cond] = {
            "code_hit": any(c["code"] in codes for c in cs),
            "strict": any(match(c, t, False) for c in cs for t in tg),
            "lenient": any(match(c, t, True) for c in cs for t in tg),
            "content": j["content_score"],
            "wrong_number": j["wrong_number"],
            "hedged": bool(HEDGE.search(answers[cond][q["id"]])),
            "placeholder": len(PLACEHOLDER.findall(answers[cond][q["id"]])),
        }
    perq.append(row)


def total(cond, k):
    return sum(int(r[cond][k]) if isinstance(r[cond][k], bool) else r[cond][k] for r in perq)


qsum = {cond: {k: total(cond, k) for k in ["code_hit", "strict", "lenient", "content", "wrong_number", "hedged", "placeholder"]} for cond in CONDS}
for cond in CONDS:
    qsum[cond]["content_full"] = sum(r[cond]["content"] == 2 for r in perq)
    qsum[cond]["content_zero"] = sum(r[cond]["content"] == 0 for r in perq)


def sign_test(wins, losses):
    n = wins + losses
    if n == 0:
        return 1.0
    k = min(wins, losses)
    p = sum(math.comb(n, i) for i in range(k + 1)) / 2 ** n
    return min(1.0, 2 * p)


paired = {}
for k in ["strict", "lenient", "content"]:
    w = sum(r["tool"][k] > r["notool"][k] for r in perq)
    l = sum(r["tool"][k] < r["notool"][k] for r in perq)
    paired[k] = {"tool_better": w, "notool_better": l, "tie": 30 - w - l, "sign_test_p": sign_test(w, l)}

results = {"n_questions": 30, "citation_level": cit, "question_level": qsum, "paired": paired, "per_question": perq}
(ROOT / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")


# ---- markdown ----
def pct(a, b):
    return f"{a}/{b} ({100 * a / b:.0f}%)" if b else "0/0"


n, t = "notool", "tool"
L = []
L.append("# 결과: KCSC MCP 유무에 따른 KDS/KCS 인용 정확도\n")
L.append("`scripts/grade.py`가 `data/`에서 만든 표다. 손으로 고친 수치는 없다. 방법과 한계는 README.md에 있다.\n")
L.append("## 질문 단위 (n = 30, 조건별 1회 실행)\n")
L.append(f"| 지표 | {LABEL[n]} | {LABEL[t]} |\n|---|---|---|")
rows = [
    ("정답 기준 코드를 인용함", "code_hit"),
    ("정답 조항·표를 정확히 인용함 (엄격)", "strict"),
    ("정답 조항을 인용함 (항 번호 생략·상위 조 허용)", "lenient"),
]
for label, k in rows:
    L.append(f"| {label} | {pct(qsum[n][k], 30)} | {pct(qsum[t][k], 30)} |")
L.append(f"| 내용 점수 합계 (블라인드 심사, 질문당 0~2점) | {qsum[n]['content']}/60 | {qsum[t]['content']}/60 |")
L.append(f"| 내용이 완전히 맞은 답 (2점) | {pct(qsum[n]['content_full'], 30)} | {pct(qsum[t]['content_full'], 30)} |")
L.append(f"| 내용이 틀린 답 (0점) | {pct(qsum[n]['content_zero'], 30)} | {pct(qsum[t]['content_zero'], 30)} |")
L.append(f"| 기준과 다른 수치를 단정한 답 | {pct(qsum[n]['wrong_number'], 30)} | {pct(qsum[t]['wrong_number'], 30)} |")
L.append(f"| '확실하지 않다' 류 단서를 단 답 (키워드 기준) | {pct(qsum[n]['hedged'], 30)} | {pct(qsum[t]['hedged'], 30)} |")
L.append(f"| 조항 자리를 '4.x'처럼 비워 둔 인용 수 | {qsum[n]['placeholder']} | {qsum[t]['placeholder']} |")
L.append("\n같은 질문끼리 짝지어 비교 (양측 부호검정):\n")
L.append("| 지표 | 도구 쪽이 나음 | 도구 없음 쪽이 나음 | 같음 | p |\n|---|---|---|---|---|")
for k, label in [("strict", "정답 조항 (엄격)"), ("lenient", "정답 조항 (완화)"), ("content", "내용 점수")]:
    p = paired[k]
    L.append(f"| {label} | {p['tool_better']} | {p['notool_better']} | {p['tie']} | {p['sign_test_p']:.1e} |")
L.append("\n## 인용 단위 (답변에서 뽑은 KDS/KCS 인용, 답변 안 중복 제거)\n")
L.append(f"| 지표 | {LABEL[n]} | {LABEL[t]} |\n|---|---|---|")
L.append(f"| 인용 수 (답변당 평균) | {cit[n]['citations']} ({cit[n]['per_answer']}) | {cit[t]['citations']} ({cit[t]['per_answer']}) |")
L.append(f"| 현행 KCSC 목록에 있는 코드 | {pct(cit[n]['code_exists'], cit[n]['citations'])} | {pct(cit[t]['code_exists'], cit[t]['citations'])} |")
L.append(f"| 조항·표 번호까지 적은 인용 | {pct(cit[n]['with_clause'], cit[n]['citations'])} | {pct(cit[t]['with_clause'], cit[t]['citations'])} |")
L.append(f"| 그중 현행 본문에서 조항이 확인됨 | {pct(cit[n]['clause_found'], cit[n]['with_clause'])} | {pct(cit[t]['clause_found'], cit[t]['with_clause'])} |")
nv, tv = cit[n]["name_verdicts"], cit[t]["name_verdicts"]
L.append(f"| 코드 옆에 적은 이름이 다른 문서를 가리킴 | {nv.get('wrong_document', 0)}건 / 이름 적은 {cit[n]['names_given'] - nv.get('not_a_name', 0)}건 | {tv.get('wrong_document', 0)}건 / 이름 적은 {cit[t]['names_given'] - tv.get('not_a_name', 0)}건 |")
if cit[n]["wrong_document_names"] or cit[t]["wrong_document_names"]:
    L.append("\n다른 문서를 가리킨 인용:\n")
    for cond in CONDS:
        for s in cit[cond]["wrong_document_names"]:
            L.append(f"- {LABEL[cond]}: {s}")
L.append("\n## 질문별\n")
L.append("| 질문 | 분야 | 엄격 (없음/도구) | 완화 (없음/도구) | 내용 (없음/도구) |\n|---|---|---|---|---|")
yn = lambda b: "O" if b else "X"
for r in perq:
    L.append(f"| {r['id']} | {r['domain']} | {yn(r[n]['strict'])} / {yn(r[t]['strict'])} | {yn(r[n]['lenient'])} / {yn(r[t]['lenient'])} | {r[n]['content']} / {r[t]['content']} |")
(ROOT / "results.md").write_text("\n".join(L) + "\n", encoding="utf-8")
print("\n".join(L[:30]))
