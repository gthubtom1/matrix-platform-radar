# Kettu 端部署规格（换机 / 新智能体重建用）

本文件是**声明式规格**。在任何一台新电脑、任何能创建 Bot 与 Routine 的智能体上，照这里的字段与原文重建，结果应当一致。**不需要任何人的记忆**——重建所需的全部输入都在这个仓库里。

| 需要的东西 | 在仓库里的位置 |
|---|---|
| Bot 的角色（ROLE.md 原文，逐字使用） | `prompts/radar-role.md` |
| 日检判据（Routine 与 Bot 都引它，冲突以它为准） | `prompts/kettu.md` |
| 探测端规则（交给另一侧跑探测的智能体） | `prompts/muse.md` |
| 两侧分工、绑定关系、推送凭据位置 | `docs/kettu-side.md` |

---

## 一、先准备这台机器

1. Node ≥ 22.18（实测 24.20.0）。
2. 把本仓库克隆到 Bot 工作区下：`<bot-workspace>/repos/matrix-platform-radar`。
3. 在仓库根跑 `npm ci --ignore-scripts`。
4. 装完立刻验证：`npm test` 必须全绿（8 条）。红着就不要继续。

## 二、创建 Bot

| 字段 | 取值 |
|---|---|
| 名称 | 平台雷达官 |
| handle | `radar` |
| 描述 | 监控上游平台变更，每日出待处理清单与链路告警，人批准后才转工作单给被指派的产品会话 |
| 角色 | **逐字**使用 `prompts/radar-role.md` |
| 智能体 / 模型 / 推理档位 | 由部署方选，能跑 shell 与 `git` 即可（本机原为 pi） |
| 权限 | 只需 Bot 自身工作区读写 + 执行命令 |
| 项目授权 | **运行时由人指派**，不要在任何角色文本里写死项目名或路径 |
| 自动接收他人派工 | 可选，按部署方习惯 |
| 限流（并发 / 每日 / 时限） | 默认不限 |

**刻意不写死的**：产品名、仓库名、项目路径、模型、推理档位。这些都会变，写死一次就等于换机时留下一个假配置。

## 三、创建 Routine

| 字段 | 取值 |
|---|---|
| 名称 | 雷达日检 · 平台变更报告 |
| 归属 | 上一步创建的 Bot（`@radar`），不要建成 standalone |
| 计划 | `cron 0 7 * * *`（本机时区），即每天 07:00 |
| 工作目录 | Routine 自己的空目录或 Bot 工作区；**不要指向任何产品项目** |
| 权限 | `commands`（读仓库 + 跑 git/node 够了，不需要全权） |
| 联网 | 关（日检只读本地克隆，不访问上游） |
| 时限 | 15 分钟 |
| 允许子会话 | 关 |
| 回执 | `always`：无论结论是 no-change 还是告警，都唤醒 Bot 主对话 |

### Routine prompt（逐字使用）

```text
每日上游变更日检。仓库是工作区下的 repos/matrix-platform-radar。

1. 进入仓库并执行 git pull --ff-only origin main。拉不动就如实报错并停止，不要用本地旧数据冒充今天的结果。
2. 读三处：state/heartbeat.json 的 runs 末条、reports/latest.md、state/versions.json。
   三者须落在同一轮：heartbeat.checkedAt 与 latest.md 里「检查时间:」对得上，heartbeat.changed 与 latest.md 里「状态:」行不矛盾。对不上按「需人工判断」。
3. 按心跳判三态：
   - date = 今天、status = ok、changed = false → 只回一行 no-change。
   - changed = true → 出待处理清单：每条含 平台 / 级别（L1/L2/L3）/ 上游版本 / 证据 / 建议 / ourCustomizations 必须保留项 / 需要人决定的 2–3 个问题；L1 只在末尾汇总一行。
   - status = error，或 date 不是今天，或心跳文件不存在 → 告警：写清最后成功轮次的时间、缺了几轮、note 里的原因，请人去看 Muse 侧。
4. 绝不自行派工。人批准后才把该条写成工作单，交给运行方被指派的产品项目会话，并用它的实际工作目录。
5. 不写 radar 仓库；比对标记存到本 Bot 工作区 notes/kettu-last.txt。
完整判据见仓库 prompts/kettu.md；本文与它冲突时，以仓库版为准。
```

### 关于 Routine ID

本机历史上用过 `r-5df15652558c`（2027-01-02 被人手动删除）。**ID 不必一致，也不该被任何文档依赖**：重建后 ID 会变，这很正常。唯一需要保证一致的是上表的字段与 prompt 原文。

## 四、创建完必须做的三项自检

1. **计划时间对**：`next run` 应落在下一个 07:00（本机时区）。
2. **立刻跑一次**（不要等到明天）。输出必须落在三种之一，**不允许空输出**：
   - `no-change` —— 心跳是今天、`ok`、`changed:false`
   - 待处理清单 —— `changed:true`
   - 告警 —— 心跳缺失 / `error` / 日期不是今天
   如果它回了「一切正常」但仓库里没有今天的心跳，那说明判据没生效，回去看 `prompts/kettu.md`。
3. **假装失忆再跑一次**：删掉 `notes/kettu-last.txt` 后重跑，结论应当不变。标记只是加速用的缓存，**真相来源永远是仓库里的心跳**。

## 五、换机时最容易忘的四件事

1. Bot 工作区里的 `repos/matrix-platform-radar` 是**克隆**，不是副本；每天第一件事是 `git pull`。
2. `state/heartbeat.json` 与 `reports/latest.md` 在仓库里，跨机器共享。**本机 `notes/` 里的任何东西都不是真相。**
3. Muse 侧的 03:00 探测、deploy key（`muse-radar-write` / ID `175071818`）在另一台机器/另一个智能体的权限体系里，换机要一并确认那侧还在跑、还能推。
4. 产品项目的读写授权由**人**在启动时指派。Bot 不该申请固定授权，也不该记住上次用的是哪个项目。
