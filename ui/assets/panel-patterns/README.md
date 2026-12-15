# 面板背景预设纹理

本目录的 SVG 为 TechWriter 原创绘制的低可视度重复纹理（透明底、单色形状），
以 CSS `mask-image` 方式叠加在面板底色上，颜色随主题的 `--ink-soft` 变化，
任意缩放都保持清晰（矢量，无位图分辨率限制）。

预设列表：细网格 `grid.svg`、微点阵 `dots.svg`、斜线 `diagonal.svg`、
交叉网 `crosshatch.svg`、波纹 `waves.svg`、蜂窝 `hex.svg`、碳纤 `carbon.svg`、
校准十字 `plus.svg`、同心环 `rings.svg`、砖纹 `brick.svg`。

## 设计参考（未复制第三方文件）

调研参考了以下公开的重复图案/矢量纹理项目，用于确定图案形态与交互方式，
但本目录中的 SVG 路径均为本项目自行绘制：

- [Pattern Monster / svelte-svg-patterns (MIT)](https://github.com/catchspider2002/svelte-svg-patterns)
- [Hero Patterns](https://heropatterns.com/)
- [svg-patterns (ISC)](https://github.com/derhuerst/svg-patterns)
- [Book of Shapes](https://www.bookofshapes.com/)

所有纹理离线打包，不依赖网络或 CDN。
