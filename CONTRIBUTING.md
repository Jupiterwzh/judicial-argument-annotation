# 贡献指南

读写文件前，查阅[仓库约束](AGENTS.md)和目标路径上的各级 `AGENTS.md`。修改文档前，查阅[文档规范](docs/AGENTS.md)。

修改 Markdown 后运行 [doccheck](tools/doccheck/README.md#运行)。

## 从任务到合并

1. 用 Issue 说明目标和验收条件。涉及产品行为时，以 [产品规格](docs/spec/) 为准，先澄清歧义。
2. 从最新 `origin/main` 创建短期分支。成员和 Agent 统一用 `类型/英文短描述`，如 `feat/graph-selection`。类型取自提交信息表，描述用小写连字符分词。每个分支解决一个问题，每个有效步骤独立提交，禁止直接推送到 `main`。
3. 将分支推送到自己的远端，向 `main` 开草稿 PR。标题沿用提交信息格式，正文关联 Issue，说明验证结果和风险。完成相关检查后转为待评审并邀请一名其他成员。
4. 评审者对照验收条件检查行为、测试和回归风险。作者修正后重新请求评审。若有冲突，将自己的分支变基到最新 `origin/main`，解决冲突并验证，确认远端没有他人改动再用 `git push --force-with-lease` 更新。
5. 最新改动获至少一名其他成员批准、必需检查通过且讨论已解决后，由有权限的成员选择 Rebase and merge，合并后删除短期分支。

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

## 本地检查

安装 Python 3.12 和独立的 Lefthook（`npm install -g lefthook@2.3.3`），在根目录执行 `lefthook install`。提交前只检查暂存差异的空白错误和提交标题格式，不自动改写文件。中文动宾表达由评审者确认。

## 持续集成

PR 和推送到 `main` 时按改动路径检查。手动运行 CI 可勾选浏览器验收。管理员为 `main` 启用 PR 合并、一次批准、推送后撤销旧批准、解决所有讨论、线性历史和必需检查 `CI Gate`，仓库仅允许变基合并。

## 验证命题标注

按[本机演示](README.md#启动本机演示)准备工具和前端依赖。

- 在 `backend` 运行 `mvn -B -ntp verify`。集成测试使用临时 PostgreSQL。用 `mvn spotless:apply` 格式化。
- 在 `frontend` 依次运行 `npm run lint`、`npm run format:check`、`npm test`、`npm run build`。

### 浏览器验收

测试会写入标注。仅使用空白临时实例，禁止连接已有草稿或用户实例。Windows 使用本机 Edge，其他平台先在 `frontend` 运行 `npx playwright install chromium`。

1. 在 `backend` 运行 `mvn spring-boot:run "-Dspring-boot.run.arguments=--demo.temporary=true --server.port=18080"`，将临时后端与演示实例隔离。
2. 确认临时后端启动成功后，在另一终端的 `frontend` 运行 `npm run e2e`。Playwright 自动启动端口 5183 的测试前端。
3. 测试结束后，在后端终端按 `Ctrl+C` 停止临时实例。
