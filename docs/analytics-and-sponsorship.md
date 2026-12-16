# StatusGrid 访问统计与赞助方案

**讨论稿，尚未实施。** 建议先看两周浏览器访问趋势。若要按日估算独立访客、比较功能使用率，再选一套支持自定义事件的工具。积累一个完整月的可解释数据后，再决定是否试行赞助。这里的时间均为建议观察窗口。

## 域名上的访客数能说明什么

Cloudflare 域名概览的 Unique Visitors 按请求来源 IP 识别，爬虫、API 客户端和订阅器也可能计入。多人可以共用出口 IP，一个人也可能切换网络。先核对选的是 `grid.thetamind.ai` 还是整个 `thetamind.ai`，同时记录指标名、时区和时间范围。没有这些明细，无法从域名数字反推看过看板的人数。详见 [Cloudflare 的统计口径](https://developers.cloudflare.com/analytics/faq/about-analytics/)和[域名报表](https://developers.cloudflare.com/analytics/account-and-zone-analytics/zone-analytics/)。

本站有两类容易误读的流量。

- **部署验收**。每 5 分钟调度一次，若全天 288 轮都完成发布且首次验证通过，[验证脚本](../scripts/verify-deployment.ts)会发出 288 次首页请求和 576 次 JSON 请求。重试会增加请求。它们带有 `__statusgrid_verify` 参数，不执行页面 JavaScript。出口 IP 可能复用，不能从域名 UV 中直接减去 288。
- **常驻看板**。[前端](../src/web/App.tsx)在前台每 60 秒检查快照。一个标签页挂一小时就会发起约 60 轮检查，实际到达边缘的请求还受缓存影响。API 和 Feed 另报请求量。点击 RSS 链接只代表打开链接，无法证明订阅成功。

## 统计方案

| 目标 | 选择 | 能回答的问题与局限 |
| --- | --- | --- |
| 先了解趋势 | [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/) | 免费。看访问次数、浏览量、来源和加载性能。[Visits](https://developers.cloudflare.com/web-analytics/data-metrics/high-level-metrics/) 按外部来源或直接进入计次，同一个人能多次进入 |
| 估算日 UV 和功能使用率 | [Plausible 托管版](https://plausible.io/#pricing) | 支持[日内去重](https://plausible.io/data-policy)和[自定义事件](https://plausible.io/docs/custom-event-goals)。同一人换设备可能重复计数，无法用每天 UV 相加得到月度独立人数。按实际用量核算订阅费 |
| 以后在页脚显示数字 | 从已选服务定时取汇总 | 仅发布昨日或近 7 天浏览量，标注日期和统计口径。先确认数据接口与套餐。只读凭证保存在服务端，汇总任务与状态发布分开，失败时隐藏数字 |

### 第一步，先确认浏览器访问趋势

1. 在 Cloudflare Web Analytics 核对现有站点和注入设置，检查实际页面是否已加载 `beacon.min.js` 并上报。若使用代理自动注入，按[域名规则](https://developers.cloudflare.com/web-analytics/configuration-options/rules/)限定到 `grid.thetamind.ai`，避免默认覆盖其他子域。自动注入与手动脚本只选一种。
2. 记录两个完整星期的每日 Visits、PV、来源域名、设备和加载性能，区分工作日、周末和重大故障日。用同一时区比较。边缘报表能按条件过滤时，单独查看本站 HTML，分列验收、API、Feed 和资源请求。没有相应筛选权限时保留域名总数作参考。
3. 测试首页、筛选、厂商弹窗、历史页、前进后退及前台轮询。[路由状态](../src/web/state/url.ts)保存在查询参数里。Cloudflare 会[自动测量单页应用导航](https://developers.cloudflare.com/web-analytics/get-started/web-analytics-spa/)，但[不记录查询串，也暂不支持自定义事件](https://developers.cloudflare.com/web-analytics/faq/)。先实测切换视图如何计数，不能用路径 `/` 推断用户看了哪家厂商。脚本拦截会漏计，执行 JavaScript 的机器人也可能计入。

### 第二步，需要日 UV 时再做站内统计

如果核心问题就是每天有多少访客看到有效数据，可以直接试用 Plausible。通过[手动计数配置](https://plausible.io/docs/script-extensions)关闭自动页面浏览，避免搜索和筛选改写 URL 造成重复。以看板真正显示数据为准，故障导致的加载失败另看运维报表。

| 拟统计项 | 触发条件 | 如何解读 |
| --- | --- | --- |
| `pageview` | 生产域名的页面首次可见且成功渲染 live 摘要，每个文档一次 | 按此页面浏览事件筛选，在同一天内估算独立访客。轮询、换快照、切回前台都不加一次 |
| `provider_open` | 主动打开厂商详情 | 比较详情使用率，只允许注册表中的厂商 ID |
| `history_open` | 主动进入历史或每日页 | 分析追溯需求，只区分历史和每日两类 |
| `data_link_click` | 点击公开数据链接 | 只区分 JSON、RSS、Atom，衡量数据出口的使用意愿 |

首版只看站长后台。功能使用率按同一天有该动作且浏览过看板的去重访客数除以当天看板去重访客数。若工具无法给出交集，就只报动作次数。对只看矩阵、不点击的值班用户，成功看到数据本身就有价值。

上线前检查统计载荷和请求头，去掉原始 URL、查询参数、搜索词 `q`、完整来源地址和自由文本。关闭自动采集额外属性，说明第三方数据处理及保留方式，按受众所在地核对告知和同意要求。开发、fixture、验收不计数。模拟脚本被拦截或超时，确保看板和刷新仍正常。统计开关可独立关闭，访客数据不写入 `data` 或公共快照。

## 赞助与广告

**先试一个与开发者相关的固定赞助位。** 适合可观测性、值班协作或开发工具。展示在开放数据区之后、页脚附近，标明“赞助”，只放静态文字或本地标识和链接。赞助方不能影响厂商排序、故障等级、采集频率和事件记录。状态卡、异常提示、历史时间线、API 和 Feed 保持干净。

| 时点 | 决策依据 |
| --- | --- |
| 第一个完整月结束 | 整理浏览器 PV、日 UV 估算（如有）、来源和故障日分布。若要按曝光报价，先测候选位置的可见次数。整站 PV 不能代替页脚曝光 |
| 有意向赞助方时 | 先试一个月固定费用。约定展示位置、撤下方式和汇总报告。不承诺点击或转化，不交付访客明细 |
| 试行结束 | 对比展示前后的页面加载、布局偏移、反馈和维护成本。影响查看状态或引起独立性质疑时撤下 |

**为什么暂缓广告联盟。** [EthicalAds](https://www.ethicalads.io/publishers/) 目前倾向月浏览量达到 5 万的开发者网站，其[展示要求](https://www.ethicalads.io/publisher-policy/)包括桌面和移动端首屏可见。首屏更适合展示当前异常。作量级演算，假设每天 300 次有效浏览，每月约 9,000 PV，即便全都产生一次有效广告展示，按假设的每千次 2 美元也只有每月 18 美元。实际可见率、填充率、地域和单价都会改变结果。这组数字只用于比较方案。

**托管边界。** [GitHub 广告使用政策](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies#10-advertising-on-github)要求内容以项目为主，[Pages 使用限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)限制以经营在线业务、交易或商业 SaaS 为主要用途。收取赞助前复核具体安排和适用披露要求。若商业化成为主要用途，先评估迁移托管。
