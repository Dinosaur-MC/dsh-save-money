# dsh-save-money

**在高峰时段或自定义时段暂停 AI 请求，同时保留任务进度。**

为 **DeepSeek Harness（DSH）** 安排「暂停 / 恢复」窗口。窗口内正在运行的任务会被暂停（不是停止），不会向模型服务发送新请求；窗口结束后自动恢复。适用于大模型 API 峰谷价（如 DeepSeek 高峰 09:00–12:00、14:00–18:00 北京时间）、分时电价、带宽错峰，或任何「这段时间先别让机器干活」的场景。

[English](./README.md) | 简体中文

> **兼容性**：DSH `>=0.2.2-alpha.3` · **版本**：1.7.0 · **许可**：MIT

## 亮点

- **到点自动暂停，不丢进度** — 支持多组暂停/恢复窗口、跨午夜、按窗口过滤星期、IANA 时区。到点时运行中的任务会被冻结（现场原样保留），不会打断或丢失。
- **内置中国法定节假日** — 2025–2099 年的法定节日日期由农历与清明节气公式计算；每年的放假调休区间与调休上班日从官方年度安排动态同步。自定义日期优先，内置 2025–2027 数据作为兜底。按北京时间，法定节假日和周末全天不暂停（含周末补班）。
- **按模型档位控制** — 分为 **官方 API**（DeepSeek）与 **其他 API**（所有非官方 provider）两组，每组各有 **flash / pro / vision** 开关。勾选 = 窗口内暂停（省钱），不勾选 = 豁免；未标记档位的模型始终豁免。
- **一键预设 + 一次性结束** — 一键加入 DeepSeek 高峰窗口（08:58–12:02、13:58–18:02，提前暂停 2 分钟、延后恢复 2 分钟）。**结束本次省钱模式** 只结束当前窗口，不会关闭「启用」，也不影响后续窗口。
- **可选的余额与消费洞察** — 显示 DeepSeek 官方余额，悬停查看 10 分钟 / 1 小时 / 24 小时消费，点击展开最近 8 小时柱形图。历史按 API key 指纹持久化；外部消费与充值有明确标注。
- **轻量、不打扰** — 不锁屏、不遮挡操作，手动交互始终可用。所有运行时设置都是 volatile：修改即时生效且不重挂插件，并持久化到当前 DSH profile 的 patch。

## 界面截图

![省钱插件设置浮层](./screenshot.zh.png)

点击会话头部右上角的彩色状态徽标打开设置浮层；也可以在 **侧栏 → 设置 → 省钱插件** 打开同一套设置。即将暂停和已暂停时，顶部浮动横幅会提供 **【结束本次省钱模式】** 按钮。

![余额与消费柱形图](./screenshot-balance.zh.png)

开启 **显示余额** 后，官方 DeepSeek 余额会显示在状态徽标旁。悬停查看近期消费明细，点击打开最近 8 小时、每 10 分钟一根柱的图表。警示色柱子表示本环境无模型活动但余额下降；充值/退款不会画成柱子，也不会拉伸 Y 轴。

## 快速上手

1. 安装插件（见[安装](#安装)），然后 **完全重启 DSH** 并 **强制刷新浏览器**（Ctrl+Shift+R）。
2. 点击会话头部右上角的 **省钱 · 🟢 工作中** 状态徽标，或打开 **侧栏 → 设置 → 省钱插件**。
3. 点击 **【一键 DeepSeek 分时计价省钱策略】**，自动加入两个高峰窗口。
4. 勾选 **启用**，按需调整窗口、模型档位、星期或节假日选项，然后点击 **保存**。

## 安装

任意目录都可以使用 `npx @deepseek-ai/dsh ...`。如果 DSH 从源码运行，请在 `deepseek-harness` 目录内使用 `pnpm dsh ...`（那里 `dsh` 不在 PATH 上）。如果你的 profile 名不是 `web`，替换即可。

### 从 npm 安装（推荐）

```sh
npx @deepseek-ai/dsh plugin --profile web add dsh-save-money
```

卸载：

```sh
npx @deepseek-ai/dsh plugin --profile web remove dsh-save-money
```

安装后 **完全重启 DSH**（Ctrl+C 停掉再启动）并 **强制刷新浏览器**，会话头部会出现 **省钱** 状态徽标。

### 从源码构建（bundle 包）

前置条件：Node.js、npm，以及可运行的 DSH。

```sh
git clone https://github.com/Dinosaur-MC/dsh-save-money.git
cd dsh-save-money
npm install
cd plugin
npm pack                         # 产出 dsh-save-money-1.7.0.tgz
npx @deepseek-ai/dsh plugin --profile web add ./dsh-save-money-1.7.0.tgz
```

如果某个 profile 已经装过本插件，先卸载（或直接按下面的升级流程操作）。**源码方式运行 DSH 时，在 `deepseek-harness` 目录内执行 `pnpm dsh plugin --profile web add <tgz 的绝对路径>`。**

拉取新版本后的升级流程：

```sh
cd dsh-save-money && git pull && cd plugin && npm pack
npx @deepseek-ai/dsh plugin --profile web remove dsh-save-money
npx @deepseek-ai/dsh plugin --profile web add ./dsh-save-money-1.7.0.tgz
```

重启 DSH 并强制刷新浏览器。配置保存在当前 profile 的 patch 中，只要该配置行还在，卸载/重装不会丢失。插件包同时包含 Host 半边（调度、请求闸门、目标冻结/恢复、工具、HTTP 端点）与浏览器界面（状态徽标、横幅、设置）。

也支持从 git 安装：`npx @deepseek-ai/dsh plugin --profile web add github:Dinosaur-MC/dsh-save-money#<sha>`（需要 `prepare` 构建与 `allowBuilds` 放行，见 [DSH 发布教程](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/user/develop/basic/publish.md)）。

### 用 `--patch` 快速试用

适合不装进 profile、直接试用本地仓库。

1. 构建：`npm install && npm run prepare`。
2. 编辑 `cordis.patch.yml`，把 `<REPO_ROOT>` 换成仓库的绝对路径：

   ```yaml
   - insert:
       - id: save-money
         name: '<REPO_ROOT>/plugin/index.js'
   ```

3. 带 overlay 启动：`npx @deepseek-ai/dsh web --patch ./cordis.patch.yml`。

如果插件已经通过 bundle 或 `link:` 装进 profile，跳过这种方式——叠加会重复注册。

### 开发：link 安装 + HMR

link 安装是开发调试流程。先卸载已有的 bundle 安装，然后：

```sh
npm run prepare
npx @deepseek-ai/dsh plugin --profile web add link:<ABS_PATH>/plugin
```

需要 DSH 自动热重载构建产物时，在 `~/.dsh/profiles/web/cordis.patch.yml` 加入（把 `<ABS_PATH>` 换成绝对路径）：

```yaml
- insert:
    - id: save-money-hmr
      name: '@deepseek-ai/cordis-plugin-hmr'
      config:
        root: ['<ABS_PATH>/plugin']
        ignored: ['**/node_modules', '**/.*']
        debounce: 100
```

修改 `src/*.ts` 后执行 `npm run prepare`；DSH 会在约 0.1 秒内热替换插件（看 `[hmr]` 日志）。界面改动需要强制刷新浏览器。新克隆的仓库首次还要先 `npm install`。

## 配置

### 配置字段

所有运行时设置都是 volatile，`save_money_configure` 支持按字段部分更新。默认值：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `false` | 总开关。 |
| `timezone` | `Asia/Shanghai` | 墙上时间调度与显示使用的 IANA 时区。 |
| `warnMinutes` | `5` | 窗口开始前多少分钟显示黄色提醒横幅。 |
| `windows` | `[]` | `{ pauseAt, resumeAt, days?, timezone? }` 数组；时间为 `HH:mm`，`days` 为 ISO 星期 1–7，支持跨午夜窗口。 |
| `reconcileOnStart` | `true` | 启动时核对并恢复暂停中的目标。 |
| `lang` | `auto` | 界面语言：`auto`、`zh`、`zh-TW`、`en`、`de`、`fr`、`es`、`it`、`pt`、`ja`、`ko`。 |
| `showBalance` | `false` | 在会话头部显示 DeepSeek 官方账户余额并采样消费历史。 |
| `modelApply` | 官方三档 `true`，其他三档 `false` | `official-flash`、`official-pro`、`official-vision`、`other-flash`、`other-pro`、`other-vision` 的映射；勾选 = 窗口内暂停该档位。 |
| `activeDays` | `[1,2,3,4,5]` | 全局星期开关（ISO 1–7）；空数组表示普通日期不暂停（显式自定义工作日除外）。与每个窗口的 `days` 叠加，两者都满足才生效。 |
| `holidayCalendar` | `"CN"` | `"CN"` 按北京时间跳过中国法定节假日及周末（含补班）；`"none"` 关闭该自动规则。 |
| `customHolidays` | `[]` | 额外 `YYYY-MM-DD` 节假日；当天不暂停，且优先于其他来源。 |
| `customWorkdays` | `[]` | 额外 `YYYY-MM-DD` 调休上班日；显式允许当天进入暂停窗口，覆盖自动节假日规则、`activeDays` 与窗口自带的 `days`。 |
| `holidayAutoUpdate` | `true` | 联网下载年度官方节假日安排并缓存。 |
| `holidayUpdateUrl` | `""` | 可选的 holiday-cn 风格 JSON 的 http(s) 模板，使用 `{year}`；留空使用内置镜像。不含 `{year}` 的 URL 只用于当年。 |

非法日期、同时出现在两个自定义列表里的日期、非法 URL、错误时区和格式不正确的窗口都会被校验拒绝。

### 法定节假日

在 `holidayCalendar: "CN"`（默认）下：

- **计算得到的法定节日**（2025–2099）：元旦、春节除夕 + 农历正月初一至初三、清明、劳动节（5 月 1–2 日）、端午（农历五月初五）、中秋（农历八月十五）、国庆（10 月 1–3 日）。
- **优先级**（从高到低）：自定义日期 > 下载的官方安排 > 内置 2025–2027 数据 > 计算的法定节日。
- 按 [DeepSeek 官方峰谷规则](https://api-docs.deepseek.com/zh-cn/quick_start/pricing)，以北京时间判断：法定节假日和周末（**包括补班周末**）全天为谷时，不自动暂停或预警，即使星期已勾选。暂停窗口的时间和时区仍由用户设置。
- 自定义日期优先于一切；同一日期同时出现在自定义节假日和调休上班日会被校验拒绝。

在线同步（`holidayAutoUpdate`，默认开启）：

- 数据来自 holiday-cn JSON 镜像；可用 `holidayUpdateUrl` 指定自己的 `{year}` 模板。
- 缓存位置：`~/.dsh/dsh-save-money-holidays.json`。最多只保留最近 **两年**，加载/合并时裁剪旧年份并回写。
- 已缓存的年份不会重复抓取。当年数据缺失时立即抓取；次年数据只在每年 **12 月 21–31 日** 请求。失败后间隔 **24 小时 + 0–6 小时随机抖动** 重试，每次插件运行内每年最多 **7 次**。启动同步延迟 **0–30 秒**，每轮 60 秒检查最多抓取一个到期年份。
- 同步状态显示在设置面板和 `save_money_status.holidaySync`（`status`、`years`、`updatedAt`、`source`、`error`）。同步失败时继续使用内置数据和计算的法定节日。

### 持久化与本地数据

- **配置** 保存在当前 profile 的 DSH patch——即 `~/.dsh/profiles/<profile>/cordis.patch.yml` 里本插件的配置行（若由 home 覆盖层接管，则在 `~/.dsh/cordis.patch.yml`）。界面会立即应用变更、合并连续快速修改，并通过 DSH 的 `configEditor` 写盘。所有字段都是 volatile，更新不会重挂插件——定时器、路由和内存中的暂停状态都能保留。失败时界面回滚到 Host 状态并显示错误。
- **没有 configEditor 时**：插件仍可按行配置/默认值运行（`configEditorAvailable: false`、`configPath: null`），但配置写入会返回 `{ ok: false, error }`。
- **旧文件** `save-money.config.json` 与 `~/.dsh/save-money-config-path.json` 不再读写；请在界面或 `save_money_configure` 中重新应用一次设置。
- **由 home patch 或命令行 overlay 添加的行** 无法通过 `configEditor` 编辑（DSH 限制）；编辑器会返回错误且不改动 patch。
- **余额历史**：`~/.dsh/dsh-save-money-balance.json`——账户级、跨项目共享，以 API key 指纹标识（更换 key 会作废旧历史）；每 5 分钟采样一次（288 个点覆盖 24 小时）。

## 工作原理

```mermaid
stateDiagram-v2
    direction TB
    [*] --> 未启用

    未启用 : 未启用 ⚪ — 不暂停、不省钱
    工作中 : 工作中 🟢 — 正常使用，请求畅通
    即将暂停 : 即将暂停 🟡 — 顶部黄色提醒
    已暂停 : 已暂停 🔴 — 请求挂起，不产生费用

    未启用 --> 工作中 : 勾选「启用」
    工作中 --> 即将暂停 : 窗口临近（5 分钟内开始）
    即将暂停 --> 已暂停 : 暂停时刻到达
    已暂停 --> 工作中 : 窗口结束，自动恢复
    已暂停 --> 工作中 : 点「结束本次省钱模式」立即恢复
    即将暂停 --> 工作中 : 点「结束本次省钱模式」取消本次暂停
    工作中 --> 未启用 : 取消勾选「启用」
    即将暂停 --> 未启用 : 取消勾选「启用」
    已暂停 --> 未启用 : 取消勾选「启用」
```

- 暂停窗口开始时，运行中的任务会被冻结（进度保留），AI 停止回复。**窗口内不会发送新的模型请求**，因此不会产生费用——这是预期行为，窗口结束自动恢复。
- 想立刻继续？点击横幅或设置浮层里的 **【结束本次省钱模式】**（对应 `save_money_end_window`），只结束/取消当前这个窗口，不改动持久化的「启用」开关，下一个窗口仍照常生效。
- 没有任务在运行时不会暂停任何东西；手动交互始终畅通——只暂停目标的自动续跑。

## 工具（Host）

| 工具 | 用途 |
| --- | --- |
| `save_money_status` | 查询当前状态、闸门状态、窗口、暂停记录、UTC 投影、节假日同步状态和完整配置。 |
| `save_money_configure` | 按字段部分更新配置（见[配置字段](#配置字段)）；校验后通过 `configEditor` 持久化。 |
| `save_money_end_window` | 一次性、内存态地结束当前窗口：立即恢复或取消即将到来的暂停；后续窗口仍生效。 |
| `save_money_debug_tick` | 开发工具：手动推进状态机一个 tick。 |

## 故障排查

| 现象 | 原因与解决 |
| --- | --- |
| 窗口内 AI 不回复 | 预期行为：省钱期间请求会被拦截。点击 **【结束本次省钱模式】** 立即恢复，或等待窗口结束。 |
| 安装后看不到 **省钱** 徽标 | 完全重启 DSH（不是只刷新页面）并强制刷新浏览器；确认版本是 v1.7.0+；可在对话中调用 `save_money_status` 检查。 |
| 设置保存不了 / 控件没效果 | 查看 `save_money_status`：`configEditorAvailable` 必须为 true，且该配置行可编辑（home patch 或 `--patch` overlay 添加的行不可编辑）。升级到 v1.7.0+；旧版本不支持 profile `configEditor` 写入。 |
| `dsh: command not found` | 你正在从源码运行 DSH。请在 `deepseek-harness` 目录内用 `pnpm dsh ...`（或 `./node_modules/.bin/dsh ...`），或改用 `npx @deepseek-ai/dsh ...`。 |
| 配置文件在哪？ | 在当前 profile 的 patch 里；`save_money_status` 会返回真实的 `configPath` / `configDir`。旧的 `save-money.config.json` / 指针文件已忽略。 |
| 节假日安排没有更新 | 检查网络/代理、`holidayAutoUpdate`、`holidayUpdateUrl` 以及 `save_money_status.holidaySync.error`。内置 2025–2027 数据和计算的法定节日仍可离线使用。 |

## 开发

前置条件：Node.js 20+ 与 npm。

```sh
npm install
npm run typecheck       # 类型检查 src/*.ts
npm test                # 构建 plugin/ 并运行单元测试
npm run prepare         # src/*.ts -> dist/*.js -> plugin/index.js + plugin/client.js
```

项目结构：

| 路径 | 内容 |
| --- | --- |
| `src/` | TypeScript 插件源码：`core.ts` / `state.ts` / `config.ts`（纯逻辑）、`holidays.ts` / `holiday-sync.ts`（节假日计算与同步）、余额相关模块、`host*.ts`、`client.ts`、`i18n/*`（10 种语言与自动探测）、`ui/*`（设置、顶栏弹层、横幅、图表）。 |
| `tests/` | Node 测试套件（`node --test`）。 |
| `scripts/` | `build.js`（TS → 插件函数体）、`typecheck.js`、`make-plugin.js`（官方 bundle）、`release.js`。 |
| `plugin/` | 可分发 bundle：`package.json`、`cordis.patch.yml`、生成的 `index.js`、`client.js`、`schema.js`。 |
| `dist/` | 构建产物，gitignored。 |

配置保存在当前 profile 的 patch 中，不使用工作区 JSON 文件。UI 文案位于 `src/i18n/*.ts`；新增 key 时同步更新 `types.ts` 和所有语言字典。

## 致谢与许可

- **原项目**：[zhu168/dsh-save-money](https://github.com/zhu168/dsh-save-money)，作者 happy.cat。**本 fork**：[Dinosaur-MC/dsh-save-money](https://github.com/Dinosaur-MC/dsh-save-money)。
- **节假日数据**：农历月长表来自 [solarlunar](https://github.com/yize/solarlunar)（ISC，Copyright (c) 2015 yize）；年度安排 JSON 来自 [holiday-cn](https://github.com/NateScarlet/holiday-cn)（MIT，Copyright (c) 2019 NateScarlet），由国务院节假日安排生成。
- **许可**：MIT——见 [LICENSE](./LICENSE)。第三方许可全文见 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
