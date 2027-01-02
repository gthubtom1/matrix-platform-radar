# Kettu 端配置（雷达的另一半）

本文说明 `matrix-platform-radar` 在 Kettu 这一侧的运行方式。Muse 侧见 `prompts/muse.md`。

## 一、职责分工

| 端 | 谁 | 做什么 | 自动化程度 |
|---|---|---|---|
| 上游探测 | Muse | 每天 03:00 探测、快照、比对、写报告与心跳、推仓库 | 全自动 |
| 日检与整理 | Kettu Bot `@radar` | 每天 07:00 拉仓库、读心跳判定「真没变 / 有变化 / 没跑成」、整理待处理清单 | 全自动（只出清单与告警） |
| 拍板 | 人 | 决定是否适配、优先级、是否顺带补功能 | 人工 |
| 实施 | 被指派的产品项目会话（由运行方指定，当前是 `crebee-mirror`） | 按工作单改那一个平台目录、跑冒烟、合 main | 人工批准后执行 |

**闸门位置**：在「Kettu Bot 出清单 → 人点头 → 转工作单」之间。Bot 不会自己派工。

## 一之二、不写死身份，只认「被指派的目录」

本仓库与提示词、Bot 角色都是**矩阵系统的上游雷达组件**，不绑定任何具体产品或仓库。理由：运行方启动 Bot 时可以指定工作文件夹与项目，换产品时不应该还要改一堆文档。整套东西的换机重建步骤见 `docs/kettu-deploy.md`。

所以文档里统一用两个中性说法：

- **被指派的产品项目**：运行方指定的那个工程仓库与项目会话（不是雷达自己选的，也不是写死的）。
- **工作单目录**：工作单里必须写产品项目会话的**实际工作目录**，不得假设某个固定仓库名。

当前绑定的实施方只有一个地方维护，换项目只改这一行：

```
当前实施方：crebee-mirror（D:\DevProjects\crebee-mirror）
```

历史上曾指向 `crebee-multipost`；2027-01-02 切到 `crebee-mirror`。两者不应同时出现在任何提示词里——提示词里只该出现中性词。

## 二、Kettu 端已有的事实

- 提示词：`prompts/kettu.md`（本仓库内，Bot 日检时按其规则执行）。
- 定时任务：**规格见 `docs/kettu-deploy.md` 第三节**（名称、cron、权限、回执、prompt 全文都在那里）。本机历史上是 `r-5df15652558c`，2027-01-02 被人手动删除；换机或重建时照规格新建即可，ID 不同不影响任何逻辑。
- 运行目录：该 Bot 工作区下的 `repos/matrix-platform-radar`，运行前先 `git pull --ff-only origin main`。
- 首次运行只记录基线并报告各源当前版本，不生成待处理清单；之后按心跳判三种状态。

## 二之二、心跳：为什么无变化也必须提交

Kettu 端不探测，只看仓库。如果 Muse 只在有变化时提交，那么「今天没有新提交」有两种完全不同的含义，读的一侧无法分辨：

| 仓库现象 | 可能是 | 后果 |
|---|---|---|
| 无变化、无提交 | 上游真没发版（正常） | 没事 |
| 无变化、无提交 | Muse 没跑 / 跑挂了（故障） | **链路断了也不会有人知道** |

所以每次运行都必须留两个痕迹，**与有无变化无关**：

- `state/heartbeat.json` — 机器读。末轮字段：`date`（北京时间日期）、`checkedAt`、`status`（`ok`/`error`）、`changed`（`true`/`false`/`null`）、`levels`、`report`、各源 `prevVersion → version` 与 `prevHash → hash`、`note`。保留最近 30 轮。
- `reports/latest.md` — 人读。**永远是最后一轮的结论**：有变化是清单，没变化是 `状态: no-change` + 检查时间 + 各源是否未变。`reports/<date>.md` 只在真变化时写，避免攒一年空文件。

判变化看**版本 + 响应体哈希**，不只看版本号——上游可能版本号不动而内容变了。

Kettu 端的读法见 `prompts/kettu.md`：心跳 `date` 是今天且 `changed:false` 才允许静默；心跳缺失、`error`、或日期不是今天，一律告警。

## 三、日常节奏

```
03:00  Muse：探测 → 快照 → 比对 → 覆盖 latest.md → 追加 heartbeat → commit & push（无变化也提交）
07:00  Kettu Bot：git pull → 读 heartbeat 末条
         changed=false 且是今天  → 回一句 no-change
         changed=true            → 出待处理清单
         error / 日期不是今天    → 告警「Muse 没跑成」
  ??:?? 人：看清单，决定做不做、先做哪个
  ??:?? Bot：把批准项写成工作单，发给被指派的产品项目会话（用它的实际工作目录）
  ??:?? 主对话：只改该平台目录 + 跑冒烟 → 合 main → 报提交号
```

## 四、Muse 的推送凭据

- 方式：GitHub **deploy key**（只对本仓库 read-write），不是账号 token。
- 标题：`muse-radar-write`，ID `175071818`。
- 吊销入口：仓库 Settings → Deploy keys。

## 五、出问题时先看哪里

| 现象 | 先查 |
|---|---|
| 几天没有新提交 | `state/heartbeat.json` 末轮的 `at` / `date`。没有心跳 = Muse 没跑，不是「无变化」 |
| 心跳有，但 `status: error` | 同轮 `note` 里写的失败原因 |
| 心跳说没变，但上游确实发版了 | 对比同轮 `sources.*.hash` 与上游响应体实际哈希；只比版本号会漏「版本没动、内容变了」 |
| 心跳有、`latest.md` 却是旧内容 | 两文件不在同一轮（`checkedAt` 对不上），按「需人工判断」查 |
| 报告里有变化但我方未动 | 是否人未点头（这是设计如此，不是故障） |
| 报告把自定义建议掉了 | 检查该平台在 `watchlist.json` 的 `ourCustomizations` 是否漏写 |
| 某平台永远无报告 | 检查它的 `sources` 是否为空（10 家西方平台三家上游都不覆盖，只能靠我方冒烟） |
| 蚁小二 RPA / DESKTOP 从不进基线 | 这两类当前只做版本探活，靠 `node scripts/heartbeat.mjs --extra tmp/rpa.json` 记账，不出快照、不进 diff（已知限制） |
