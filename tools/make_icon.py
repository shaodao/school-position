# 生成桌面图标（打包成 exe 时用）
# 用法：python tools/make_icon.py build/app.ico
from PIL import Image, ImageDraw
import os
import sys

ACCENT = (47, 111, 79, 255)      # 同一套纸面风的深绿
PAPER = (255, 253, 248, 255)
SEAT = (231, 240, 234, 255)

def draw(size):
    s = size
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = int(s * 0.22)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=r, fill=ACCENT)

    # 3 排 × 4 列的小座位块，中间留一条过道
    pad = int(s * 0.16)
    gap = int(s * 0.045)
    inner = s - pad * 2
    cols, rows = 4, 3
    aisle = gap * 2
    cw = (inner - aisle - gap * (cols - 1)) // cols
    ch = (inner - gap * (rows - 1)) // rows
    rr = max(1, int(min(cw, ch) * 0.28))

    y = pad
    for i in range(rows):
        x = pad
        for j in range(cols):
            x0, y0 = x, y
            x1, y1 = x + cw, y + ch
            d.rounded_rectangle([x0, y0, x1, y1], radius=rr, fill=SEAT)
            x += cw + gap
            if j == 1:
                x += aisle          # 第 2、3 列之间是过道
        y += ch + gap
    return img

def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "build/app.ico"
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    sizes = [256, 128, 64, 48, 32, 16]
    imgs = [draw(s) for s in sizes]
    imgs[0].save(out, format="ICO", sizes=[(s, s) for s in sizes])
    print("icon ->", out, os.path.getsize(out), "bytes")

if __name__ == "__main__":
    main()
