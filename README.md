# 法律论证标注与教学支持系统

系统面向研究团队和教学班级，用于对裁判文书的说理部分开展正式标注和教学练习。

- [产品需求规格说明](docs/spec/产品需求规格说明.md)
- [总体架构设计与技术栈](docs/architecture/总体架构设计.md)
- [贡献指南](CONTRIBUTING.md)

## 启动本机演示

使用 JDK 25、Maven 3.9 和 Node.js 24（含 npm）。确认本机端口 8080 和 5173 空闲，在仓库根目录打开两个终端。首次启动需要联网下载依赖。

第一个终端启动后端，等待日志显示 `Started Application`。

```powershell
cd backend
mvn spring-boot:run
```

第二个终端安装依赖并启动前端。依赖未变时可跳过 `npm ci`。

```powershell
cd frontend
npm ci
npm run dev
```

打开[命题标注](http://127.0.0.1:5173/)或[关系标注](http://127.0.0.1:5173/?stage=relations)，确认示例文书正常加载。点击工作台顶部的“帮助”阅读对应的操作指南。

前端将接口请求转发到 `127.0.0.1:8080`。演示固定使用同一标注者身份，无需登录。仅在可信的本机环境使用示例数据。

## 停止与恢复

在两个终端分别按 `Ctrl+C` 停止服务。后端自动启停独立的 PostgreSQL，数据默认保存在 `backend/.demo/postgres/`。使用相同的存储格式和数据目录重新启动即可继续处理已保存的工作。

存储格式变更后，保留原目录，在 `backend/` 下指定一个未使用的目录启动新库。后续启动沿用同一命令。

```powershell
mvn spring-boot:run "-Dspring-boot.run.arguments=--demo.directory=.demo/fresh"
```
