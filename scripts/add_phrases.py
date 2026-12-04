"""从 ECDICT 提取高频短语动词，补充到离线词典。

用法:
    python scripts/add_phrases.py .tmp_dict/ecdict.csv [--limit 4000]

筛选思路:
- 词条为 2-3 个纯英文单词（含空格）
- 首词必须是动词（从 ECDICT 里释义以 v./vt./vi. 开头的单词构建动词表）
- 末词（或倒数第二词）是常见小品词：up/out/off/on/in/over/...
- 排除医/计/经等专业术语，排除 sb/sth/oneself 占位符搭配
- 排除已在词典中的词条
"""

import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "public" / "data" / "dict-core.json"

WORD_RE = re.compile(r"^[A-Za-z][A-Za-z\-]*$")
PARTICLES = {
    "up", "out", "off", "on", "in", "over", "away", "back", "down", "through",
    "along", "about", "around", "into", "after", "for", "to", "with", "at",
    "by", "forward", "ahead", "aside", "apart", "together", "from", "of",
    "across", "against", "among", "throughout", "toward", "towards", "onto",
}
STOP_WORDS = {"a", "an", "the", "sb", "sth", "oneself", "somebody", "something", "one", "self"}
BAD_TRANS_RE = re.compile(
    r"\[(医|计|经|法|化|生|物|商|农|名|电|机|建|心|统|数|理|宗|军|体|音|美|天|地|水|气|矿|林|渔|交|邮|贸|金|税|会|测|控)\]"
)
VERB_RE = re.compile(r"^(v\.|vt\.|vi\.|beat|was|were|had|did|went|came|took|gave|made|got)")
# ECDICT 里很多常用动词释义是中文（如 give="给"、look="看"），不以 v. 开头，
# 用高频动词白名单兜底，确保 give up / look after / deal with 这类核心短语能收进来。
COMMON_VERBS = set("""
be have do say go can get would make know will think take see come could want look use find give tell work may should
call try ask need feel become leave put mean keep let begin seem help talk turn start might show hear play run move like
live believe hold bring happen must write provide sit stand lose pay meet include continue set learn change lead understand
watch follow stop create speak read allow add spend grow open walk win offer remember love consider appear buy wait serve
die send expect build stay fall cut reach kill remain deal break figure come explain point result search account""".split())


def load_verbs(csv_path):
    verbs = set()
    with csv_path.open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            word = (row.get("word") or "").strip().lower()
            if " " in word or not WORD_RE.match(word):
                continue
            if VERB_RE.match(row.get("translation") or ""):
                verbs.add(word)
    return verbs


def clean_translation(text):
    # ECDICT 里的换行常是字面两字符 "\n"，不是真换行。
    first = re.split(r"\n|\\n", text)[0].strip()
    # 去掉行内专业标注（如 "放弃, [法] 停止"），只保留普通释义。
    first = re.sub(r"\[(?:医|计|经|法|化|生|物|商|农|名|电|机|建|心|统|数|理|宗|军|体|音|美|天|地|水|气|矿|林|渔|交|邮|贸|金|税|会|测|控)\][^,，;；]*[,，;；]?", "", first)
    return first.strip(" ,，;；")[:120]


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/add_phrases.py <ecdict.csv> [--limit 4000]")
        sys.exit(1)
    csv_path = Path(sys.argv[1])
    if not csv_path.exists():
        print(f"错误: 找不到 {csv_path}")
        sys.exit(1)
    limit = 4000
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])

    core = json.loads(CORE.read_text(encoding="utf-8"))
    existing = {w[0].lower() for w in core["words"]}

    print("构建动词表...")
    verbs = load_verbs(csv_path) | COMMON_VERBS
    print(f"动词数: {len(verbs)}")

    candidates = []
    with csv_path.open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            word = (row.get("word") or "").strip().lower()
            parts = word.split()
            if len(parts) not in (2, 3):
                continue
            if parts[0] in STOP_WORDS or parts[0] not in verbs:
                continue
            if not all(WORD_RE.match(p) for p in parts):
                continue
            if not (5 <= len(word) <= 28) or word in existing:
                continue
            if any(p in STOP_WORDS for p in parts):
                continue
            trans = clean_translation(row.get("translation") or "")
            if not trans or BAD_TRANS_RE.search(trans):
                continue
            # 清洗后若是纯专业术语（翻译本身很短且只剩标注），跳过。
            if len(trans) < 2:
                continue
            if parts[-1] in PARTICLES or (len(parts) == 3 and parts[-2] in PARTICLES):
                phonetic = (row.get("phonetic") or "").strip()
                # 与其他词条保持一致：音标用斜杠包裹。
                if phonetic and not (phonetic.startswith("/") or phonetic.startswith("[")):
                    phonetic = "/" + phonetic + "/"
                candidates.append((word, word, phonetic, trans))

    candidates.sort(key=lambda x: x[0])
    chosen = candidates[:limit]
    for _, word, phonetic, trans in chosen:
        core["words"].append([word, phonetic, trans])

    core["meta"]["count"] = len(core["words"])
    core["meta"]["version"] = 3
    with CORE.open("w", encoding="utf-8") as f:
        json.dump(core, f, ensure_ascii=False, separators=(",", ":"))

    print(f"新增 {len(chosen)} 个词组，总计 {len(core['words'])} 词")
    print("示例:", ", ".join(c[0] for c in chosen[:20]))


if __name__ == "__main__":
    main()
