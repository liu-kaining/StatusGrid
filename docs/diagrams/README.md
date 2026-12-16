# 架构图源文件

[项目 README](../../README.md#线上运行架构) 使用此目录的高清 PNG，SVG 是可编辑源文件。下表列出调整各图时应核对的实现。

| 图 | 维护依据 |
| --- | --- |
| [线上运行架构](architecture.svg) | [Worker 配置](../../workers/scheduler/wrangler.json)、[入口工作流](../../.github/workflows/)、[前端构建条件](../../scripts/release-policy.ts)和[生产域名](../deployment.md#cnamedns-与-tls) |
| [采集与发布](collection-release.svg) | [分支读写](../../scripts/update-snapshot.ts)、[发布顺序](../../scripts/publish-release.ts)、[部署](../../scripts/deploy-pages.ts)和[线上验证](../../scripts/verify-deployment.ts) |
| [数据流与一致读取](data-flow.svg) | [公共 API](../api.md)、[前端轮询](../../src/web/App.tsx)和[客户端校验](../../src/web/data/client.ts) |

修改 SVG 后，从仓库根目录重新导出：

```sh
npx tsx docs/diagrams/render.ts
```

导出使用项目已有的 Playwright，以 2 倍分辨率生成 PNG，并检查文字是否超出画布。需要已安装 Chromium，或通过 `STATUSGRID_BROWSER_EXECUTABLE` 指定浏览器。中文字体优先使用苹方，其次使用微软雅黑；其他系统需提供可用的中文字体。修改后检查图片中的中文、连线与标注，再一起提交 SVG 和 PNG。
