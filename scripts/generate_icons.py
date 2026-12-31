#!/usr/bin/env python3
"""원투레이너 앱 아이콘·스플래시 생성 스크립트.

다크 스튜디오 팔레트(배경 #0E0F12, 라임 #C6FF00)에 맞춘
타이머 링 + "원투 / 레이너" 워드마크 아이콘 3종(icon / adaptive-icon / splash)을 만든다.

사용법:
    python3 scripts/generate_icons.py
(Pillow 필요 — 개발 환경 전용 스크립트이며 앱 런타임에는 포함되지 않는다.)
"""

from __future__ import annotations

import math
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")

BG = (14, 15, 18, 255)          # #0E0F12
SURFACE_ALT = (30, 33, 40, 255)  # #1E2128
LIME = (198, 255, 0, 255)        # #C6FF00
RED = (255, 77, 77, 255)         # #FF4D4D
WHITE = (255, 255, 255, 255)     # #FFFFFF
DIM = (139, 146, 162, 255)       # #8B92A2

FONT_CANDIDATES_BLACK = [
    "/workspace/apt/fontdir-renamed/Pretendard-Black.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
]
FONT_CANDIDATES_BOLD = [
    "/workspace/apt/fontdir-renamed/Pretendard-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
]


def first_existing(paths: list[str]) -> str:
    for p in paths:
        if os.path.exists(p):
            return p
    raise FileNotFoundError(f"font not found: {paths}")


def draw_logo(
    canvas_size: int,
    scale: int = 4,
    *,
    background: tuple[int, int, int, int] | None,
    ring_radius: float,
    ring_width: float,
    ring_progress: float,
    main_size: float,
    sub_text: str | None,
    sub_size: float,
    main_text: str = "원투",
    with_red_dot: bool = True,
) -> Image.Image:
    """슈퍼샘플링으로 그린 로고 이미지를 반환한다."""
    S = canvas_size * scale
    img = Image.new("RGBA", (S, S), background if background else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cx = cy = S / 2.0
    r = ring_radius * scale
    w = ring_width * scale

    # 트랙 링
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=SURFACE_ALT if background else (42, 46, 56, 255), width=int(w))

    # 진행 링 (위에서 시계방향)
    start_deg = -90.0
    sweep = 360.0 * max(0.0, min(1.0, ring_progress))
    end_deg = start_deg + sweep
    d.arc(
        [cx - r, cy - r, cx + r, cy + r],
        start=start_deg,
        end=end_deg,
        fill=LIME,
        width=int(w),
    )
    # 둥근 캡
    cap_r = w / 2.0
    for ang in (start_deg, end_deg):
        px = cx + r * math.cos(math.radians(ang))
        py = cy + r * math.sin(math.radians(ang))
        d.ellipse([px - cap_r, py - cap_r, px + cap_r, py + cap_r], fill=LIME)

    # 끝점 옆 빨간 펀치 도트
    if with_red_dot:
        dot_ang = math.radians(end_deg + 26.0)
        dx = cx + r * math.cos(dot_ang)
        dy = cy + r * math.sin(dot_ang)
        dr = w * 0.42
        d.ellipse([dx - dr, dy - dr, dx + dr, dy + dr], fill=RED)

    font_black = ImageFont.truetype(first_existing(FONT_CANDIDATES_BLACK), int(main_size * scale))
    font_bold = ImageFont.truetype(first_existing(FONT_CANDIDATES_BOLD), int(sub_size * scale))

    ok_text = main_text
    ok_box = d.textbbox((0, 0), ok_text, font=font_black)
    ok_w = ok_box[2] - ok_box[0]
    ok_h = ok_box[3] - ok_box[1]
    ok_y = cy - ok_h * 0.62 if sub_text else cy - ok_h * 0.52
    if sub_text:
        ok_y -= ok_h * 0.10
    d.text((cx - ok_w / 2.0 - ok_box[0], ok_y - ok_box[1]), ok_text, font=font_black, fill=WHITE)

    if sub_text:
        sub_box = d.textbbox((0, 0), sub_text, font=font_bold)
        sub_w = sub_box[2] - sub_box[0]
        sub_y = ok_y + ok_h + (sub_size * scale) * 0.30
        d.text((cx - sub_w / 2.0 - sub_box[0], sub_y - sub_box[1]), sub_text, font=font_bold, fill=DIM)

    return img.resize((canvas_size, canvas_size), Image.LANCZOS)


def main() -> None:
    os.makedirs(ASSETS, exist_ok=True)

    # 1) 앱 아이콘 (1024) — 꽉 찬 배경
    icon = draw_logo(
        1024,
        background=BG,
        ring_radius=330,
        ring_width=68,
        ring_progress=0.78,
        main_size=250,
        sub_text="레이너",
        sub_size=64,
        with_red_dot=True,
    )
    icon.convert("RGB").save(os.path.join(ASSETS, "icon.png"), optimize=True)

    # 2) Android adaptive icon foreground (1024, 투명 배경 — 안전 영역 66% 안에 배치)
    adaptive = draw_logo(
        1024,
        background=None,
        ring_radius=236,
        ring_width=54,
        ring_progress=0.78,
        main_size=178,
        sub_text=None,
        sub_size=40,
        with_red_dot=True,
    )
    adaptive.save(os.path.join(ASSETS, "adaptive-icon.png"), optimize=True)

    # 3) 스플래시 (1024, 배경 #0E0F12 + 중앙 로고)
    splash = draw_logo(
        1024,
        background=BG,
        ring_radius=250,
        ring_width=56,
        ring_progress=0.78,
        main_size=190,
        sub_text="레이너",
        sub_size=54,
        with_red_dot=True,
    )
    splash.convert("RGB").save(os.path.join(ASSETS, "splash.png"), optimize=True)

    for name in ("icon.png", "adaptive-icon.png", "splash.png"):
        p = os.path.join(ASSETS, name)
        print(f"wrote {name}: {os.path.getsize(p):,} bytes")


if __name__ == "__main__":
    main()
