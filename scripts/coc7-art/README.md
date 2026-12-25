# CoC7 界面素材生成脚本

`apps/web/src/coc7/assets/` 的来源：

| 文件 | 来源 |
| --- | --- |
| `investigation-wall.jpg` | 用户提供 |
| `deco-frame-*.svg`、`sunburst-*.svg` | `engravings.py` 原创绘制 |
| `sheet-edge`、`leaf-edge`、`panel-edge*`、`journal-edge`、`scrap-edge`、`note-rust`、`cover-*`（`.webp`） | `reference.py` 从美术提供的参考图（2026-11-25，1888×1312，不入库）裁取、修补并改成可拉伸的九宫格 |
| `parchment.webp`、`wall.webp` | `reference.py` 按参考图的色调生成 |

工作台主图的字迹由 `art/AvoidedScript.tsx` 在浏览器中绘制，为原创；标志 `art/abyss-mark.svg` 由本站美术设计。没有使用 Chaosium 或 Miskatonic Repository 的素材。

```powershell
python scripts/coc7-art/engravings.py apps/web/src/coc7/assets
python scripts/coc7-art/textures.py <临时目录>          # 素羊皮纸
python scripts/coc7-art/reference.py <参考图.jpg> <临时目录>/parchment.webp apps/web/src/coc7/assets
python scripts/coc7-art/night.py                       # 从现有纸纹与七种边框生成 night/，仅需 Pillow
```

- `textures.py`、`reference.py` 需要 NumPy、Pillow，后者还需要 OpenCV；`engravings.py` 只用标准库。
- `reference.py` 会打印每张九宫格的切片尺寸，与 `apps/web/src/coc7/styles/tokens.css` 中的 `--*-rim` 对应；参考图按 1440 像素宽的界面绘制，显示尺寸为切片的 1/1.311。
- `fonts.py`（fontTools、Brotli）：`python fonts.py <字体目录> <仓库目录>`。把 [google/fonts](https://github.com/google/fonts) 的 Noto Serif SC 限定为 400–700 字重，按界面用字与 GB 2312 切片为 WOFF2，并转换 IM Fell English、Special Elite；字体目录下的 `fonts/` 放原始文件。切片的 `unicode-range` 见 `apps/web/src/coc7/styles/fonts.css`。
