# 同舟 · 三端互助单担保结算沙盒 v2.0.0

在同一台电脑上，用三个独立页面模拟甲发单、乙接单和管理端复核。全程只使用虚拟积分。

## 启动和切换

1. 完整解压后双击「启动沙盒.cmd」。脚本优先使用本机 Node.js 24 和 SQLite，保持命令窗口开启。默认监听 127.0.0.1:8013，被占用时另选端口。若窗口还连着旧版服务，请改用新启动窗口中的地址。
2. 也可在 Edge 或 Chrome 双击「发单端.html」「接单端.html」「管理端.html」中的任意一个，或打开默认进入发单端的 index.html。请保留同目录的 index.html，三个快捷入口都指向它。没有可用 Node.js 时，启动脚本也会进入这个离线模式。
3. 从发单端点「新建空账本」，保留初始 100 积分。点顶部「多窗演示」，分别打开接单端和管理端。也可以在同一窗口顶部切换端。三个窗口要使用同一运行模式、相同地址和相同账本。切换账本只影响当前窗口。
4. 示例账本有六笔模拟订单，覆盖待接单、进行中、待确认、争议中、已放款和已退回。首次使用旧账本时会保留既有流水、凭证和余额，原来已接单未放款的任务需要先提交送达。要查看新版样例，可在管理端的「示例账本」菜单中选择「恢复示例」。这会覆盖示例账本，其他账本不受影响。

## 完成一笔 12 积分互助单

| 页面 | 操作 | 甲可用 | 担保冻结 | 乙收入 |
|---|---|---:|---:|---:|
| 发单端 | 新建互助单，填入 12 积分并下单 | 88 | 12 | 0 |
| 接单端 | 选中同一单号，点「立即接单」 | 88 | 12 | 0 |
| 接单端 | 完成任务，点「提交送达」，填写说明并提交 | 88 | 12 | 0 |
| 发单端 | 核对凭证，点「确认收到并放款」，再次确认 | 88 | 0 | 12 |
| 管理端 | 在「流水对账」中按单回放，核对冻结和放款 | 88 | 0 | 12 |

发单端可查看支出明细，接单端可查看收入明细。送达和争议均须填写 1 至 160 字说明，另可附一张不超过 10 MB 的 JPG、PNG 或 WebP 照片。浏览器将其缩放并转为 JPEG，保存到当前账本。请只使用无个人信息的模拟素材。线上支付、提现、外部账户和真实身份认证都未接入。

## 超时、争议和账目

- 到期仍未接单会全额退回。恰好到期时优先退款。只有待接单会超时。管理端可「模拟超时」或推进当前账本的沙盒时钟，所有待接单都会检查到期，系统时间保持不变。
- 在「进行中」或「待确认」时，任一方均可发起争议。争议期间保持冻结，由管理端点「人工复核与裁决」，写明依据并选择全额退给甲或放款给乙。跨日不会自动裁决。
- 单笔默认 50 积分，管理端可设 1 至 50。每日默认 80，可设 1 至 10,000。用量按北京时间创建日统计未退回订单，退回只恢复原下单日额度。新限额不改变在途单。
- 每次积分转移产生一增一减两条分录。系统会重放事件复算余额、检查在途冻结与订单状态。管理端可导出全账或单笔 CSV。接单、提交送达和争议只在回放中显示。
- 本机服务保存到 data/tongzhou.sqlite。离线页面通过当前浏览器和文件路径下的 IndexedDB 保存，两个模式分开存储。多窗使用同源通知和轮询同步，服务或离线页面关闭期间不执行计时器，重开后补查到期。请使用相同浏览器配置、避免使用隐私窗口。

## 开发与复验

启动和运行原生测试无需安装项目依赖。修改 src 后运行 node build.cjs 生成入口。双击「运行自测.cmd」检查入口与 25 项原生业务及服务测试。测试使用隔离目录。

```text
node server.cjs --port 0 --data ".\演示 账本" --open
node build.cjs --check
node --test --test-reporter=spec tests/engine.test.cjs tests/service.test.cjs
```

浏览器回归测试需要可用的 Playwright、Edge 或 Chrome。在独立输出目录中运行以下命令可复验三窗和截图。

```text
node tests/browser.cjs --mode service --channel msedge --capture --out ".\核验结果\Edge"
node tests/browser.cjs --mode file --channel chrome --out ".\核验结果\Chrome"
```

## 端与接口

服务地址可附 ?role=requester、?role=helper 或 ?role=admin。账本编号放在 # 后，如 ?role=helper#lab。GET /api/state?book=lab 返回当前账本，GET /api/books 返回账本列表。POST /api/act 接受 JSON 对象，包含 book 和 command。command 使用 role、actor、op、requestId 和 epoch，常规操作可附当前事件数 version 防止过期写入。

| 端 role | 模拟人 actor | 动作 op |
|---|---|---|
| requester | requester | create、confirm、dispute |
| helper | helper | accept、deliver、dispute |
| admin | reviewer | resolve |
| admin | operator | limits、advance、reset、new |
| requester | operator | new |

deliver 和 dispute 使用 orderId、note 和可选的 photo（JPEG 数据地址，最长 100,000 字符）。resolve 使用 orderId、note 与 decision（refund 或 release）。同编号同内容的请求只执行一次。端和动作不匹配返回 403，业务冲突返回 409。这里的角色由本机演示者选择，不能作为真实用户授权凭据。
