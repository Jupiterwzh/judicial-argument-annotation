# 贡献指南

读写文件前，查阅[仓库约束](AGENTS.md)和目标路径上的各级 `AGENTS.md`。修改文档前，查阅[文档规范](docs/AGENTS.md)。

修改 Markdown 文档后，按 [doccheck 运行说明](tools/doccheck/README.md#运行)在本地检查。涉及 Markdown 的拉取请求也会运行同一检查。

## 提交信息

手写的 Git 提交信息采用 [Conventional Commits 1.0.0](https://www.conventionalcommits.org/zh-hans/v1.0.0/) 格式。标题写作 `类型(范围): 摘要`，范围可省略，冒号用半角并紧跟一个空格。摘要用中文动宾短语说明具体改动。

按提交的主要目的选择小写英文类型。

| 类型 | 用途 |
|---|---|
| `feat` | 添加功能 |
| `fix` | 修复缺陷 |
| `docs` | 更新文档 |
| `refactor` | 调整代码结构且保持外部行为 |
| `test` | 添加或调整测试 |
| `ci` | 调整持续集成流程 |
| `chore` | 维护依赖或仓库工具 |

需要补充背景时，在标题后空一行写正文。破坏性变更必须在冒号前加 `!`，并在正文或 `BREAKING CHANGE:` 脚注中说明兼容性影响。

```text
docs: 明确正式任务的草稿保存规则
feat(标注工作台): 添加论证关系预览
```
