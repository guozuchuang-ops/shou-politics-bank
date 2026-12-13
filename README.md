# 海大思政题库 · 极速本地版

基于 MIT 开源项目 [fgh23333/crawlerVisualization](https://github.com/fgh23333/crawlerVisualization) 的公开思政题库数据结构重新设计与实现的极简纯静态刷题应用。

## 核心特点
- **零原站服务器依赖**：全部 9 个思政科目（共 6,044 题）已静态化打包在 `public/data/` 中，按科目懒加载并常驻内存，切题零延迟。
- **彻底去冗余**：移除 AI 助教（RAG / Workers AI）、第三方统计脚本（GA / 51.la）、全站 D1 上报接口、计算机三级与计算机组成原理模块。
- **完整学习功能**：
  - 9 科思政独立刷题（顺序 / 随机 / 背题模式 / 仅高频考点 / 题型筛选 / 题干搜索 / 答题卡跳题）
  - 自由选科权重随机组卷（支持薄弱题优先强化与模拟交卷评分）
  - 错题本 & 收藏夹（支持按科目筛选、关键词搜索、一键开启专项刷题、答对自动移出错题本）
  - 本地同步码（`SPB1:` 压缩编码）与 JSON 文件导入/导出（合并策略，不覆盖已有记录）
  - 纸墨日间模式 / 护眼深海夜间模式、三档字号调节、全键盘快捷键（`A-D`/`1-4`/`Enter`/`←`/`→`/`F`/`M`）

## 本地运行与构建
```bash
npm install
npm run dev      # 开发预览 http://127.0.0.1:5173
npm run build    # 生产构建，输出纯静态文件到 dist/
npm run preview  # 本地预览生产构建 http://127.0.0.1:4173
```

## 推荐部署方式（按推荐度排序）

### 1. Cloudflare Pages（最推荐：免费、免备案、国内访问稳、零配置）
1. 打开 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Direct Upload（直接上传）**。
2. 直接把本项目构建好的 `dist/` 文件夹拖进去，点击部署即可获得 `*.pages.dev` 专属链接（也可绑定自己的域名）。
3. 零后端、零数据库、不限流量，彻底告别原站卡顿。

### 2. Vercel / Netlify / EdgeOne Pages
- 同样支持直接上传 `dist/` 或连接 Git 仓库（Build Command 填 `npm run build`，Output Directory 填 `dist`）。

### 3. 本地 / 宿舍局域网离线打开
- 在 `shou-politics-bank` 目录运行 `npm run preview`，或用任意静态服务器托管 `dist/`（如 `python -m http.server 8080 -d dist`），手机连同一 Wi-Fi 访问电脑局域网 IP 即可随时刷题。

## 开源许可
本项目遵循 [MIT License](./LICENSE)。题库内容仅供上海海洋大学学生个人复习备考使用，严禁用于任何商业收费。
