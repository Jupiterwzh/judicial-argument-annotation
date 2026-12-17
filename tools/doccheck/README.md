# doccheck

检查仓库内 Markdown 文档的字数、相对链接、用词和重复句。

## 运行

```bash
python tools/doccheck/check.py
```

在仓库任意位置执行都可以，脚本按自身位置定位仓库根。Python 3（CI 用 3.12），只用标准库。

## 配置

[`budget.json`](budget.json) 中的 `default` 适用于未单列的目录。其余键是仓库相对路径，取最长匹配。调整上限按[字数预算](../../.agents/skills/write-project-docs/SKILL.md#字数预算)执行。

## 输出

- `::error file=…,line=…::`：字数超限、相对链接指向不存在的文件、指代无法在 HEAD 定位。有错误时退出码为 1。
- `::warning file=…,line=…::`：历史叙述、推导过程、跨文档重复的句子。不改变退出码。

GitHub Actions 在改动 Markdown 的 PR 上运行同一条命令。

## 限制

- 只检查 `.md` 文件。
- `docs/archive/` 下的历史资料只检查相对文件链接。各级 `AGENTS.md` 接受完整检查。
- 代码块不计入词表检查与重复检查，仍计入字数。
- 中文引号包住的词不触发词表检查，供文档引用禁用词时使用。
