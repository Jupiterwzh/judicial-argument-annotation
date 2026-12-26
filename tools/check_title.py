"""Validate handwritten commit subjects and pull request titles."""

import argparse
import re
from pathlib import Path


TITLE = re.compile(
    r"(?:feat|fix|docs|refactor|test|ci|chore)"
    r"(?:\((?!\s)[^()\r\n]+(?<!\s)\))?!?: "
    r"(?=\S)(?=.*[\u3400-\u9fff]).+(?<!\s)"
)


def main():
    parser = argparse.ArgumentParser()
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--file", type=Path)
    source.add_argument("--title")
    args = parser.parse_args()
    if args.file:
        title = args.file.read_text(encoding="utf-8").partition("\n")[0]
        if title.startswith(("Merge ", 'Revert "', "fixup! ", "squash! ", "amend! ")):
            return
    else:
        title = args.title
    if not TITLE.fullmatch(title):
        raise SystemExit("请使用类型(可选范围): 中文摘要，例如 fix(工作台): 修复标签显示")


if __name__ == "__main__":
    main()
