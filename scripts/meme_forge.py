#!/usr/bin/env python3
"""
大肥鱼动态造梗图工坊（Meme Forge）：
零外部重依赖，基于系统 Pillow + Noto CJK 中文字体，200ms 内现场生成经典中文梗图：
- luxun: 鲁迅说名言体（复古黑白质感 + 粗宋体大字）
- hold_sign: 举牌吐槽/大字报（白纸黑字倾斜举牌）
- quote_card: 群友暴论黑历史语录卡（头像 + 暴论 + 署名）
- caption_top: 给任意已有图片顶部加白底黑字吐槽配字
- stamp: 给图片或白底金句盖上红色大印章（如「典」「急了」「已老实」「抽象」「一眼真」）
- blackboard: 黑底大字报/爆裂吐槽图
"""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont, ImageOps

Image.MAX_IMAGE_PIXELS = 25_000_000

FONT_SANS_BOLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
FONT_SERIF_BOLD = "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc"
FONT_FALLBACK = "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"


def load_font(size: int, serif: bool = False):
    candidates = [FONT_SERIF_BOLD, FONT_SANS_BOLD, FONT_FALLBACK] if serif else [FONT_SANS_BOLD, FONT_SERIF_BOLD, FONT_FALLBACK]
    for p in candidates:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def wrap_cjk(text: str, font, max_width: int, draw: ImageDraw.ImageDraw) -> list[str]:
    lines = []
    for para in str(text or "").replace("\r\n", "\n").split("\n"):
        if not para.strip():
            continue
        cur = ""
        for ch in para:
            test = cur + ch
            bbox = draw.textbbox((0, 0), test, font=font)
            if bbox[2] - bbox[0] > max_width and cur:
                lines.append(cur)
                cur = ch
            else:
                cur = test
        if cur:
            lines.append(cur)
    return lines or ["？"]


def make_luxun(text: str, author: str = "鲁迅", out_path: str = ""):
    W, H = 720, 460
    img = Image.new("RGB", (W, H), (22, 22, 24))
    draw = ImageDraw.Draw(img)
    # 复古双线框
    draw.rectangle([18, 18, W - 18, H - 18], outline=(90, 90, 96), width=2)
    draw.rectangle([28, 28, W - 28, H - 28], outline=(55, 55, 60), width=1)
    # 左侧大引号装饰
    q_font = load_font(120, serif=True)
    draw.text((46, 26), "“", font=q_font, fill=(75, 75, 82))
    # 正文
    size = 44 if len(text) <= 22 else (36 if len(text) <= 45 else 30)
    font = load_font(size, serif=True)
    lines = wrap_cjk(text, font, W - 140, draw)[:6]
    line_h = int(size * 1.42)
    total_h = len(lines) * line_h
    y = max(105, (H - 90 - total_h) // 2 + 20)
    for line in lines:
        bbox = draw.textbbox((0, 0), line, font=font)
        tw = bbox[2] - bbox[0]
        draw.text(((W - tw) // 2, y), line, font=font, fill=(242, 242, 245))
        y += line_h
    # 署名
    sig_font = load_font(28, serif=True)
    sig = f"—— {author or '鲁迅'}"
    sb = draw.textbbox((0, 0), sig, font=sig_font)
    draw.text((W - 60 - (sb[2] - sb[0]), H - 82), sig, font=sig_font, fill=(180, 180, 188))
    img.save(out_path, "PNG")


def make_hold_sign(text: str, out_path: str = ""):
    W, H = 680, 520
    img = Image.new("RGB", (W, H), (245, 244, 238))
    draw = ImageDraw.Draw(img)
    # 牌子阴影与牌面
    draw.rounded_rectangle([58, 56, W - 46, H - 96], radius=18, fill=(210, 206, 198))
    draw.rounded_rectangle([48, 46, W - 56, H - 106], radius=18, fill=(255, 255, 255), outline=(34, 34, 38), width=5)
    # 举牌手柄
    draw.rectangle([W // 2 - 14, H - 106, W // 2 + 14, H - 18], fill=(165, 118, 72), outline=(34, 34, 38), width=4)
    size = 54 if len(text) <= 10 else (44 if len(text) <= 24 else 34)
    font = load_font(size, serif=False)
    lines = wrap_cjk(text, font, W - 150, draw)[:5]
    line_h = int(size * 1.32)
    total_h = len(lines) * line_h
    y = 46 + ((H - 152) - total_h) // 2
    for line in lines:
        bbox = draw.textbbox((0, 0), line, font=font)
        tw = bbox[2] - bbox[0]
        draw.text(((W - tw) // 2, y), line, font=font, fill=(24, 24, 28))
        y += line_h
    img.save(out_path, "PNG")


def make_quote_card(text: str, author: str = "某位群友", image_path: str = "", out_path: str = ""):
    W, H = 760, 400
    img = Image.new("RGB", (W, H), (16, 18, 22))
    draw = ImageDraw.Draw(img)
    # 左侧头像（可选黑白处理）
    text_left = 54
    if image_path and os.path.exists(image_path):
        try:
            with Image.open(image_path) as raw_av:
                av = raw_av.convert("RGB")
            av = ImageOps.fit(av, (240, H))
            av = ImageOps.grayscale(av).convert("RGB")
            # 右侧渐变过渡
            mask = Image.new("L", (240, H), 255)
            md = ImageDraw.Draw(mask)
            for x in range(150, 240):
                alpha = int(255 * (1 - (x - 150) / 90))
                md.line([(x, 0), (x, H)], fill=alpha)
            img.paste(av, (0, 0), mask)
            text_left = 250
        except Exception:
            pass
    max_w = W - text_left - 44
    size = 38 if len(text) <= 24 else (32 if len(text) <= 50 else 26)
    font = load_font(size, serif=True)
    lines = wrap_cjk(f"“{text}”", font, max_w, draw)[:6]
    line_h = int(size * 1.42)
    total_h = len(lines) * line_h
    y = max(56, (H - 80 - total_h) // 2)
    for line in lines:
        draw.text((text_left, y), line, font=font, fill=(245, 245, 248))
        y += line_h
    sig_font = load_font(24, serif=False)
    sig = f"— {author or '群友'} 暴论实录"
    draw.text((text_left, H - 64), sig, font=sig_font, fill=(145, 152, 165))
    img.save(out_path, "PNG")


def make_stamp(text: str, stamp_text: str = "典", image_path: str = "", out_path: str = ""):
    if image_path and os.path.exists(image_path):
        with Image.open(image_path) as raw_img:
            base = raw_img.convert("RGBA")
        if base.width < 260 or base.height < 260:
            scale = max(260 / max(1, base.width), 260 / max(1, base.height))
            base = base.resize((int(base.width * scale), int(base.height * scale)), Image.Resampling.LANCZOS)
        base.thumbnail((680, 680))
        W, H = base.size
    else:
        W, H = 640, 420
        base = Image.new("RGBA", (W, H), (252, 251, 247, 255))
        draw = ImageDraw.Draw(base)
        draw.rectangle([16, 16, W - 16, H - 16], outline=(40, 40, 44, 255), width=4)
        size = 44 if len(text) <= 18 else 34
        font = load_font(size, serif=False)
        lines = wrap_cjk(text or "？", font, W - 100, draw)[:5]
        line_h = int(size * 1.35)
        y = (H - len(lines) * line_h) // 2
        for line in lines:
            bbox = draw.textbbox((0, 0), line, font=font)
            tw = bbox[2] - bbox[0]
            draw.text(((W - tw) // 2, y), line, font=font, fill=(28, 28, 32, 255))
            y += line_h

    # 红色倾斜印章
    st = str(stamp_text or "典")[:6]
    sw, sh = max(170, len(st) * 58 + 44), 104
    stamp_img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    sd = ImageDraw.Draw(stamp_img)
    red = (214, 34, 34, 225)
    sd.rounded_rectangle([6, 6, sw - 6, sh - 6], radius=14, outline=red, width=7)
    sd.rounded_rectangle([14, 14, sw - 14, sh - 14], radius=10, outline=red, width=2)
    sfont = load_font(52 if len(st) <= 3 else 40, serif=False)
    sb = sd.textbbox((0, 0), st, font=sfont)
    sd.text(((sw - (sb[2] - sb[0])) // 2, (sh - (sb[3] - sb[1])) // 2 - 4), st, font=sfont, fill=red)
    rotated = stamp_img.rotate(16, expand=True, resample=Image.Resampling.BICUBIC)
    px = max(10, W - rotated.width - 24)
    py = max(10, H - rotated.height - 20)
    base.alpha_composite(rotated, (px, py))
    base.convert("RGB").save(out_path, "PNG")


def make_caption_top(text: str, image_path: str = "", out_path: str = ""):
    if not image_path or not os.path.exists(image_path):
        make_hold_sign(text, out_path)
        return
    with Image.open(image_path) as raw_src:
        src = raw_src.convert("RGB")
    if src.width < 420:
        ratio = 420 / max(1, src.width)
        src = src.resize((420, min(2400, max(1, int(src.height * ratio)))), Image.Resampling.LANCZOS)
    elif src.width > 720:
        ratio = 720 / src.width
        src = src.resize((720, min(2400, max(1, int(src.height * ratio)))), Image.Resampling.LANCZOS)
    elif src.height > 2400:
        src = src.resize((src.width, 2400), Image.Resampling.LANCZOS)
    W = src.width
    tmp_draw = ImageDraw.Draw(src)
    size = max(28, min(44, W // 14))
    font = load_font(size, serif=False)
    lines = wrap_cjk(text, font, W - 48, tmp_draw)[:4]
    line_h = int(size * 1.32)
    bar_h = len(lines) * line_h + 36
    out = Image.new("RGB", (W, bar_h + src.height), (255, 255, 255))
    draw = ImageDraw.Draw(out)
    y = 18
    for line in lines:
        bbox = draw.textbbox((0, 0), line, font=font)
        tw = bbox[2] - bbox[0]
        draw.text(((W - tw) // 2, y), line, font=font, fill=(18, 18, 22))
        y += line_h
    out.paste(src, (0, bar_h))
    out.save(out_path, "PNG")


def make_blackboard(text: str, highlight: str = "", out_path: str = ""):
    W, H = 680, 420
    img = Image.new("RGB", (W, H), (14, 15, 18))
    draw = ImageDraw.Draw(img)
    size = 56 if len(text) <= 10 else (44 if len(text) <= 24 else 34)
    font = load_font(size, serif=False)
    lines = wrap_cjk(text, font, W - 90, draw)[:5]
    line_h = int(size * 1.36)
    y = (H - len(lines) * line_h) // 2 - (24 if highlight else 0)
    for line in lines:
        bbox = draw.textbbox((0, 0), line, font=font)
        tw = bbox[2] - bbox[0]
        draw.text(((W - tw) // 2, y), line, font=font, fill=(250, 250, 252))
        y += line_h
    if highlight:
        hf = load_font(30, serif=False)
        hb = draw.textbbox((0, 0), highlight, font=hf)
        draw.text(((W - (hb[2] - hb[0])) // 2, H - 72), highlight, font=hf, fill=(255, 82, 82))
    img.save(out_path, "PNG")


def main():
    payload = json.loads(sys.stdin.read())
    tpl = str(payload.get("template") or "hold_sign").strip().lower()
    text = str(payload.get("text") or "").strip()
    out_path = str(payload.get("out_path") or "").strip()
    if not out_path:
        raise ValueError("missing out_path")
    out_dir = os.path.dirname(out_path)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    if tpl == "luxun":
        make_luxun(text, str(payload.get("author") or "鲁迅"), out_path)
    elif tpl == "quote_card":
        make_quote_card(text, str(payload.get("author") or "群友"), str(payload.get("image_path") or ""), out_path)
    elif tpl == "stamp":
        make_stamp(text, str(payload.get("stamp") or "典"), str(payload.get("image_path") or ""), out_path)
    elif tpl == "caption_top":
        make_caption_top(text, str(payload.get("image_path") or ""), out_path)
    elif tpl == "blackboard":
        make_blackboard(text, str(payload.get("highlight") or ""), out_path)
    else:
        make_hold_sign(text, out_path)
    print(json.dumps({"ok": True, "template": tpl, "out_path": out_path}, ensure_ascii=False))


if __name__ == "__main__":
    main()
