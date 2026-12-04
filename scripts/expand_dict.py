"""从 ECDICT 完整词库筛选高质量新词，扩充离线词典。

用法:
    python scripts/expand_dict.py /path/to/ecdict.csv [--limit 30000]

筛选标准（目标是补充常用词，不塞入乱码/极生僻词）:
- 必须有中文释义 translation
- 词条为纯英文字母/连字符/撇号（排除缩写乱码、带空格短语另计）
- 长度 2-24 字符
- 排除已有词条
- 按 ECDICT 的 frq（词频排名，越小越常用）优先，其次 bnc
输出:
- public/data/dict-core.json（追加新词，保留现有例句/rich）
"""

import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "public" / "data" / "dict-core.json"

WORD_RE = re.compile(r"^[A-Za-z][A-Za-z\-']*$")
PHONETIC_RE = re.compile(r"^[/\[].*[/\]]$")
# 排除残缺缩写（n't、's 等）和纯大写缩写（BBC、USA 等已有专门词库）。
BAD_WORD_RE = re.compile(r"(^n't$|^'s$|^'re$|^'ve$|^'ll$|^'d$|^'m$)|^[A-Z]{2,}$")
# 人名/地名/药学元素名等不适合做学习词。
BAD_TRANS_RE = re.compile(r"(男子名|女子名|姓氏|人名|地名|[（(][^)]*名[）)]|\[医\]|\[化\]|元素)")


def parse_int(value):
    try:
        n = int(value)
        return n if n > 0 else 10**9
    except (TypeError, ValueError):
        return 10**9


def clean_translation(text):
    if not text:
        return ""
    # 只保留第一行主释义，去掉冗长的网络释义。
    first = text.split("\n")[0].strip()
    first = re.sub(r"\[网络\].*$", "", first).strip()
    return first[:120]


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/expand_dict.py <ecdict.csv> [--limit 30000]")
        sys.exit(1)
    csv_path = Path(sys.argv[1])
    if not csv_path.exists():
        print(f"错误: 找不到 {csv_path}")
        sys.exit(1)
    limit = 30000
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])

    core = json.loads(CORE.read_text(encoding="utf-8"))
    existing = {w[0].lower() for w in core["words"]}
    print(f"现有词条: {len(existing)}")

    candidates = []
    with csv_path.open(encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            word = (row.get("word") or "").strip()
            key = word.lower()
            if not key or key in existing:
                continue
            if not WORD_RE.match(word) or not (2 <= len(word) <= 24) or BAD_WORD_RE.match(word):
                continue
            trans = clean_translation(row.get("translation") or "")
            if not trans or BAD_TRANS_RE.search(trans):
                continue
            phonetic = (row.get("phonetic") or "").strip()
            if phonetic and not PHONETIC_RE.match(phonetic):
                phonetic = "/" + phonetic + "/"
            # 只收 frq>0 的词（ECDICT 的高频词标记）：
            # frq=0 但 bnc 高的多是人名/专有名词，会污染学习词库。
            frq = parse_int(row.get("frq"))
            if frq >= 10**9:
                continue
            candidates.append((frq, key, word, phonetic, trans))

    print(f"候选新词: {len(candidates)}")
    candidates.sort(key=lambda x: (x[0], x[1]))
    chosen = candidates[:limit]

    # 追加到 words，例句/rich 保持原样（新词暂无例句，但释义可查）。
    for _, key, word, phonetic, trans in chosen:
        core["words"].append([word, phonetic, trans])
        existing.add(key)

    core["meta"]["count"] = len(core["words"])
    core["meta"]["version"] = 2
    core["meta"]["source"] = "ECDICT open corpus (expanded)"

    with CORE.open("w", encoding="utf-8") as f:
        json.dump(core, f, ensure_ascii=False, separators=(",", ":"))

    print(f"完成: 新增 {len(chosen)} 词，总计 {len(core['words'])} 词")
    print("新词示例:", ", ".join(c[2] for c in chosen[:15]))


if __name__ == "__main__":
    main()
