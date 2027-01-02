# Matrix 平台变更雷达

本仓库是**矩阵系统的通用上游雷达组件**：盯竞品上游更新，产出变更清单与链路存证。它**不绑定任何具体产品或工程仓库**，实施方由运行方在会话里指派（绑定关系只在 `docs/kettu-side.md` 的一行维护）。

换机或新机器重建（Bot + 每日定时 Routine 的完整字段与 prompt 原文）见 **`docs/kettu-deploy.md`**；两侧分工见 `docs/kettu-side.md`。

用 Node.js 22.18+（本次验证用 24.20.0）。在本仓库根目录运行 `npm ci --ignore-scripts`。所有下载落在 `tmp/`，纳入 Git 的只有：清单、`state/` 下的版本与心跳记录、`reports/latest.md`（每轮覆盖）和真有变化当天的日报。CRAWLER 仅作静态解析，脚本不会执行下载物，也不会访问提取出的端点或签名服务。

## 跑一次

下面的 PowerShell 命令取三源记录。下载开关只保存 CRAWLER 和 CreBee 的 latest.yml。MultiPost 标记为 skipped，不发请求。每步需确认成功后再继续。

```powershell
node scripts/probe.mjs --download --out state/probes.json
$records = Get-Content state/probes.json -Raw -Encoding UTF8 | ConvertFrom-Json
$yx = $records | Where-Object source -eq 'yixiaoer'
$cb = $records | Where-Object source -eq 'crebee'
$crawler = "snapshots/yixiaoer/CRAWLER-$($yx.version).json"
$crebee = "snapshots/crebee/latest-$($cb.version).json"
$before = $crawler
if (Test-Path state/versions.json) {
  $old = Get-Content state/versions.json -Raw -Encoding UTF8 | ConvertFrom-Json
  $before = "snapshots/yixiaoer/CRAWLER-$($old.yixiaoer.version).json"
  if ($before -eq $crawler) {
    Copy-Item -LiteralPath $crawler -Destination tmp/before.json
    $before = 'tmp/before.json'
  }
}
node scripts/snapshot.mjs $yx.file --probes state/probes.json --out $crawler
node scripts/snapshot.mjs $cb.file --probes state/probes.json --out $crebee
```

首次建立基线时清单自比。后续自动选择上次探测的版本，同版本会先保留旧清单。报告以北京时间确定日期。比较两份 CreBee 清单时，给报告命令加 `--source crebee`。

```powershell
node scripts/diff.mjs $before $crawler --out tmp/diff.json
node scripts/report.mjs tmp/diff.json
node scripts/heartbeat.mjs
npm test
```

- 只查版本可运行 `node scripts/probe.mjs --source yixiaoer --type RPA`，类型也可选 DESKTOP 或 CRAWLER。参数 `--out` 另存 UTF-8 JSON，避免旧版 PowerShell 重定向改变编码。探测耗时只计元数据请求。hash 是响应体 SHA-256，fileHash 是临时文件 SHA-256。
- 快照也可直接传入 index.js 和 `--version`，或传入 latest.yml 和可选的 `--preload 目录`。清单 sha256 按去掉顶层 sha256 后、保留原键序的紧凑 JSON 的 UTF-8 字节计算。探测时间单独记在 state。传入 `--probes` 时会交叉核验包哈希。
- CRAWLER 导出按入口可达的重导出表去重。端点统计去重后的绝对 HTTP(S) 主机和路径，动态段用 `:param` 代替，去掉查询串与片段，排除纯域名、静态资源、文档站和疑似标识符。相对路径和运行时拼接地址不计。端口按 switch 平台键计数。
- diff 比较 signPort、injectUrl、endpoint、fieldNames、statusWords、exports、platforms。端点和导出集合忽略顺序。injectUrl、fieldNames、statusWords 等按平台 ID 键控。范围外的哈希或文案变动不生成差异条目。枚举变动或 injectUrl 登记增删为 L3，其他契约变化为 L2，仅导出名变化为 L1。
- 报告读取 state/probes.json 和匹配的两份清单，核对哈希后更新 state/versions.json。按 enabled、sources 和 watch 过滤，无法确定平台的条目只留在原始 diff。没有可报条目时只在 stdout 输出 `no-change`，但仍会把 `reports/latest.md` 覆盖为「今天查过、结论是没变」的记录；`reports/<date>.md` 只在此次有变化时写。这样 `latest.md` 永远是最后一轮的真实结论，不会烂在旧内容上。用 `--root` 可指定包含同样输入的测试目录。
- 心跳 `scripts/heartbeat.mjs` 每轮追加一条到 `state/heartbeat.json`（保留最近 30 轮），字段含 `date` / `checkedAt` / `status` / `changed` / `levels` / `report` 与各源 `prevVersion → version`、`prevHash → hash`。判变化看**版本 + 响应体哈希**，不只看版本号。整轮没跑完时用 `--error "原因"` 记为 `status: error`、`changed: null`，不猜当前版本；只做版本探活的源用 `--extra tmp/rpa.json` 单独记账。
- 本轮仅提取 CreBee 的更新元数据和可选文件哈希，文件内容变更仍需人工判断。MultiPost 包下载和 injectUrl 提取留待后续。蚁小二 RPA / DESKTOP 目前只做版本探活（靠心跳 `--extra` 记账），不出快照、不进 diff。定时与推送分别由 Muse（03:00 探测并提交）和 Kettu Routine（07:00 读心跳）承担，两边都不需要在本仓库里写调度代码。
