# Kettu 端配置（雷达的另一半）

本文说明 `matrix-platform-radar` 在 Kettu 这一侧的运行方式。Muse 侧见 `prompts/muse.md`。

## 一、职责分工

| 端 | 谁 | 做什么 | 自动化程度 |
|---|---|---|---|
| 上游探测 | Muse | 每天 03:00 探测、快照、比对、出报告、推仓库 | 全自动 |
| 日检与整理 | Kettu Bot `@ag-director` | 每天 07:00 拉仓库、整理待处理清单、通知人 | 全自动（只出清单） |
| 拍板 | 人 | 决定是否适配、优先级、是否顺带补功能 | 人工 |
| 实施 | crebee-multipost 项目会话（主对话） | 按工作单改那一个平台目录、跑冒烟、合 main | 人工批准后执行 |

**闸门位置**：在「Kettu Bot 出清单 → 人点头 → 转工作单」之间。Bot 不会自己派工。

## 二、Kettu 端已有的事实

- 提示词：`prompts/kettu.md`（本仓库内，Bot 日检时按其规则执行）。
- 定时任务：Kettu Routine `r-5df15652558c`「雷达日检 · 平台变更报告」，cron `0 7 * * *`（本机时区），归属 Bot `@ag-director`，权限 `commands`，时限 15 分钟，项目为本 Bot 工作区。
- 运行目录：该 Bot 工作区下的 `repos/matrix-platform-radar`，运行前先 `git pull --ff-only origin main`。
- 首次运行只记录基线标记并报告各源当前版本，不生成待处理清单；之后只在有变化时出清单。

## 三、日常节奏

```
03:00  Muse：探测 → 有变化才写报告 → commit & push
07:00  Kettu Bot：git pull → 读 latest.md → 无变化回一句 no-change；有变化出待处理清单
  ??:?? 人：看清单，决定做不做、先做哪个
  ??:?? Bot：把批准项写成工作单，发给 crebee-multipost 项目会话
  ??:?? 主对话：只改该平台目录 + 跑冒烟 → 合 main → 报提交号
```

## 四、Muse 的推送凭据

- 方式：GitHub **deploy key**（只对本仓库 read-write），不是账号 token。
- 标题：`muse-radar-write`，ID `175071818`。
- 吊销入口：仓库 Settings → Deploy keys。

## 五、出问题时先看哪里

| 现象 | 先查 |
|---|---|
| 几天没报告 | Muse 的 03:00 任务是否成功；`state/versions.json` 的 `fetchedAt` 是否更新 |
| 报告里有变化但我方未动 | 是否人未点头（这是设计如此，不是故障） |
| 报告把自定义建议掉了 | 检查该平台在 `watchlist.json` 的 `ourCustomizations` 是否漏写 |
| 某平台永远无报告 | 检查它的 `sources` 是否为空（10 家西方平台三家上游都不覆盖，只能靠我方冒烟） |
