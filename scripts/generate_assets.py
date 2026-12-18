#!/usr/bin/env python3
"""앱 아이콘·스플래시 이미지 생성 (Pillow).

- assets/icon.png          1024x1024  앱 아이콘
- assets/adaptive-icon.png 1024x1024  Android 어댑티브 아이콘 전경(투명 배경)
- assets/splash.png        1024x1024  스플래시 로고
"""
from __future__ import annotations

import os

from PIL import Image, ImageDraw, ImageFilter

BG = (11, 18, 32, 255)      # 짙은 네이비
RED = (239, 68, 68, 255)    # 글러브 레드
RED_DARK = (153, 27, 27, 255)
GOLD = (250, 204, 21, 255)
WHITE = (248, 250, 252, 255)
BLUE = (59, 130, 246, 255)


def draw_glove(draw: ImageDraw.ImageDraw, cx: int, cy: int, s: float, body=RED, cuff=WHITE, outline=True) -> None:
    """간단한 복싱 글러브 실루엣 (cx, cy 중심, s 스케일)."""
    # 손등 (큰 타원)
    draw.ellipse([cx - 170 * s, cy - 190 * s, cx + 150 * s, cy + 120 * s], fill=body)
    # 엄지
    draw.ellipse([cx + 60 * s, cy - 30 * s, cx + 230 * s, cy + 120 * s], fill=body)
    # 손목 커프
    draw.rounded_rectangle([cx - 170 * s, cy + 80 * s, cx + 60 * s, cy + 230 * s], radius=int(40 * s), fill=cuff)
    # 소매 라인
    draw.rounded_rectangle([cx - 150 * s, cy + 150 * s, cx + 40 * s, cy + 200 * s], radius=int(20 * s), fill=body if outline else cuff)
    # 하이라이트
    draw.ellipse([cx - 120 * s, cy - 150 * s, cx - 30 * s, cy - 60 * s], fill=(255, 255, 255, 60))


def make_icon(size: int, transparent_bg: bool) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0) if transparent_bg else BG)
    d = ImageDraw.Draw(img)
    if not transparent_bg:
        # 링 위에서 본 사각 캔버스 힌트
        d.rounded_rectangle([60, 60, size - 60, size - 60], radius=150, outline=(30, 58, 138, 255), width=26)
        # 링 로프 3줄
        for i, y in enumerate((size - 190, size - 150, size - 110)):
            d.line([90, y, size - 90, y], fill=GOLD if i == 1 else (148, 163, 184, 255), width=12)
    # 배경 원(어댑티브 전경일 때 중앙 원형 유지)
    if transparent_bg:
        d.ellipse([size * 0.12, size * 0.12, size * 0.88, size * 0.88], fill=(239, 68, 68, 40))
    # 글러브 두 개 (약간 겹치게)
    draw_glove(d, int(size * 0.40), int(size * 0.50), size / 1024 * 0.95, body=RED)
    draw_glove(d, int(size * 0.63), int(size * 0.44), size / 1024 * 0.80, body=BLUE, cuff=WHITE)
    # 임팩트 스타
    sx, sy = int(size * 0.52), int(size * 0.30)
    pts = []
    import math

    for i in range(16):
        ang = math.pi * 2 * i / 16
        r = (44 if i % 2 == 0 else 18) * size / 1024
        pts.append((sx + math.cos(ang) * r, sy + math.sin(ang) * r))
    d.polygon(pts, fill=GOLD)
    if transparent_bg:
        # 안드로이드 어댑티브 아이콘 안전영역(가운데 66%)에 맞추기 위해 축소 후 중앙 배치
        inner = img.resize((int(size * 0.72), int(size * 0.72)), Image.LANCZOS)
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(inner, ((size - inner.width) // 2, (size - inner.height) // 2), inner)
        return out
    return img


def make_splash(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), BG)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([180, 150, size - 180, size - 150], radius=120, fill=(17, 24, 39, 255), outline=(239, 68, 68, 255), width=10)
    draw_glove(d, int(size * 0.44), int(size * 0.50), size / 1024 * 1.15, body=RED)
    draw_glove(d, int(size * 0.64), int(size * 0.45), size / 1024 * 0.85, body=BLUE)
    return img.filter(ImageFilter.SMOOTH)


def main() -> None:
    out = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "assets"))
    os.makedirs(out, exist_ok=True)
    make_icon(1024, transparent_bg=False).save(os.path.join(out, "icon.png"))
    make_icon(1024, transparent_bg=True).save(os.path.join(out, "adaptive-icon.png"))
    make_splash(1024).save(os.path.join(out, "splash.png"))
    print("assets written to", out)


if __name__ == "__main__":
    main()
