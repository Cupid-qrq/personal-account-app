# Ledger Atlas 4.1.1

在本机记账、查账和回顾一年。Windows 桌面版、React 界面和 FastAPI 服务共用一个账本。钱迹 CSV、XLSX、XLS 文件可先预览再合并，账单变更可以追溯到原记录。

![四季画册中的秋季版画，山间列车](frontend/public/assets/editions/autumn.webp)

[桌面版使用与迁移](docs/桌面版使用.md) · [统计口径与接口](docs/架构说明.md) · [设计系统](docs/设计系统.md) · [插画制作](docs/插画制作.md)

## 打开账本

- **本机升级**　完全退出旧程序，打开 `release/LedgerAtlas/LedgerAtlas.exe`。保留原来的 `data/` 和同级账号文件，已有账本无需重新导入。
- **便携版**　解压完整的 Windows x64 发行包，双击 `LedgerAtlas/LedgerAtlas.exe`。需要 Windows 10/11、Edge WebView2 和非 C 盘的数据目录。独立安装时选新建账本或迁移已有账本。
- **从源码启动**　在非 C 盘检出仓库，准备 Python 3.13、Node.js 24 和 npm。在项目根目录的 PowerShell 中运行 `.\scripts\run_app.ps1`。首次启动会创建本地虚拟环境、安装依赖并构建界面。
- **日常使用**　默认以家人身份浏览。点击「记一笔」或「导入账单」，按提示设置或登录 Cupid 管理员。账户菜单可修改密码、退出管理身份。

> **旧版仓库升级提醒**　从曾经跟踪账本文件的旧版本更新之前，请先退出应用，将 `data/`、同级的 `data.accounts.json` 和 `data.desktop-state.json` 完整备份到仓库之外，并确认备份可用。拉取更新可能移除旧版曾经跟踪的文件。当前版本的源码和新发行包均不附带账本。Git 历史仍然包含旧版本的内容。

## 4.1 的工作区

| 页面 | 可以直接做的事 |
| --- | --- |
| 月度总览 | 点击插画翻阅四季。月初记录较少时参考近半年，随时在每日与累计之间切换。设置月预算、分配分类额度、沿用上月计划，写下月度手记。 |
| 账单明细 | 组合筛选日期、星期、金额、分类、收支和标签，按日折叠账单。连续翻看详情、复用一笔记录、用算式填写金额、批量预览并整理支出分类。 |
| 消费分析 | 按星期查看总额和日均，追踪分类金额与笔数，对照两个月的同一时段或全部记录，在年度记录中筛出超预算月份。 |
| 年度回顾 | 按月、按季查看收支和累计结余，逐日查看全年支出。点图表和日历回到账单，返回时保留先前的选项。 |
| 数据管理 | 查看年度归档和月度笔数，找出缺少二级分类或带标签的账单。管理员可核对导入差异、备份、预览和恢复历史版本。 |

按 `?` 查看键盘操作。`Ctrl K` 跨月搜索，`/` 聚焦搜索，`N` 新建账单，`[` 和 `]` 切换有记录的月份或年份。点击动效按钮可以减弱动态效果，系统设置优先。月报和年报均支持 PDF、PNG、CSV。

## 项目结构

| 路径 | 用途 |
| --- | --- |
| `backend/`、`frontend/` | 数据接口、分析、报表、React 源码和本地字体插画 |
| `desktop.py`、`LedgerAtlas.spec`、`desktop-assets/` | WebView2 窗口、PyInstaller 构建和应用图标 |
| `scripts/`、`tests/`、`.github/workflows/` | 数据校验、备份、基准测试、浏览器回归和持续集成 |
| `data/`、`*.accounts.json`、`*.desktop-state.json` | 本机来源文件、数据库、归档、设置、凭据和启动登记 |
| `backups/`、`导出月报/` | 本机备份和导出的报表，可能包含私人信息 |
| `release/`、`archive/` | 当前程序、便携包与旧版回退包 |
| `output/`、`.runtime/` | 构建中间件、测试结果和运行日志 |

## 开发与验证

桌面构建使用 `requirements-desktop-lock.txt` 和 `frontend/package-lock.json`。使用 `-Stage` 将候选版放入 `output/candidate`，不会替换已安装的程序。仅在依赖已安装且锁文件未变化时使用 `-SkipInstall`。

```powershell
.\scripts\build_desktop.ps1 -Stage
$python = '.\.venv-desktop\Scripts\python.exe'
& $python -m pip install -r requirements-dev.txt
& $python -m ruff check app.py desktop.py server.py backend scripts tests
& $python -m ruff format --check app.py desktop.py server.py backend scripts tests
& $python -m unittest discover -s tests -q
npm run format:check --prefix frontend
npm run build --prefix frontend
node --test tests/amount.test.mjs
& $python scripts/qa_sandbox.py --suite experience
& $python scripts/qa_sandbox.py --suite family
```

浏览器回归使用本机 Chrome。每套测试创建独立的临时账本，在本机随机端口运行，完成后关闭。`scripts/benchmark_atlas.py` 仅用合成记录计时。持续集成还会用合成来源重建并校验归档，详见[完整流程](.github/workflows/ci.yml)。

用一个新的目录验证候选程序，检查身份、权限和静态资源。有账单的库还会校验月报、年报的 PDF 与 PNG。

```powershell
$probe = Join-Path $PWD ('output\smoke-' + [guid]::NewGuid().ToString('N'))
$process = Start-Process -FilePath .\output\candidate\LedgerAtlas\LedgerAtlas.exe -ArgumentList @('--smoke-test','--new-ledger','--data-dir',('"' + $probe + '\data"')) -WindowStyle Hidden -PassThru -Wait
if ($process.ExitCode) { throw '桌面自检失败' }
Get-Content -LiteralPath "$probe\.runtime\desktop-smoke.json"
```

完全退出程序，保留旧版回退包，将验证后的候选目录放到 `release/LedgerAtlas`，运行 `& $python scripts/package_desktop.py`。脚本会校验文件、移除本机路径绑定、写入说明和 SHA-256 校验文件，已有 ZIP 不会被覆盖。

Linux 使用 `LEDGER_DATA_DIR` 指定可写目录。Docker 的默认路径是 `/app/data`。单独持久化同级账号文件，只在可信的本机环境开放服务。
