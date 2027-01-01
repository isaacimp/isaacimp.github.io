#!/usr/bin/env python3
"""
Convert a portrait (real photo OR white-background drawing) into a 4-tone
risograph vector SVG for /heroes.html (saved to content/img/heroes/<slug>.svg).

Usage:
  python3 make-hero-svg.py content/img/heroes/richard-feynman.jpg richard-feynman --palette emerald --label "Richard Feynman"
  python3 make-hero-svg.py --list-palettes
"""

import argparse
import os
import cv2
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "site", "assets", "img", "heroes")

# Curated warm, non-scary 4-tone risograph palettes matching /heroes.html posters
PALETTES = {
    "marigold": {
        "bg": "#F6BE00", "text_ink": "#111111", "accent": "#183BE0",
        "paper": "#FFFBF0", "lmid": "#F7D983", "mid": "#D4661E", "ink": "#231D1A", "dot": "#231D1A",
    },
    "cobalt": {
        "bg": "#183BE0", "text_ink": "#FFFDF6", "accent": "#FFD84D",
        "paper": "#FFFDF8", "lmid": "#C8D7FF", "mid": "#5B7EF2", "ink": "#142266", "dot": "#FFD84D",
    },
    "vermilion": {
        "bg": "#E0422D", "text_ink": "#FFFDF6", "accent": "#FFD84D",
        "paper": "#FFFBF2", "lmid": "#FAD0C4", "mid": "#B8301F", "ink": "#261210", "dot": "#FFD84D",
    },
    "emerald": {
        "bg": "#0F7A4D", "text_ink": "#FFFDF6", "accent": "#F6BE00",
        "paper": "#FBFDF6", "lmid": "#BBE5CE", "mid": "#2E9A6A", "ink": "#0C291C", "dot": "#F6BE00",
    },
    "plum": {
        "bg": "#5A2A82", "text_ink": "#FFFDF6", "accent": "#F6BE00",
        "paper": "#FFFBF6", "lmid": "#DFC6F2", "mid": "#8D56BD", "ink": "#1E0D2E", "dot": "#F6BE00",
    },
    "coral": {
        "bg": "#FF7A59", "text_ink": "#111111", "accent": "#183BE0",
        "paper": "#FFFBF5", "lmid": "#FFD1BF", "mid": "#C94828", "ink": "#1F1412", "dot": "#1F1412",
    },
    "teal": {
        "bg": "#0E6B78", "text_ink": "#FFFDF6", "accent": "#FFD84D",
        "paper": "#F8FDFC", "lmid": "#BAE6E8", "mid": "#2B95A3", "ink": "#0B2429", "dot": "#FFD84D",
    },
    "stone": {
        "bg": "#E7E1D3", "text_ink": "#111111", "accent": "#D44820",
        "paper": "#FFFDF8", "lmid": "#D6CEBD", "mid": "#8C8170", "ink": "#1F1C18", "dot": "#1F1C18",
    },
}


def load_image_rgb(src_path):
    """Load any format (JPG, PNG, WebP even with .jpg ext, RGBA composited on white)."""
    if not os.path.exists(src_path):
        raise FileNotFoundError(f"Could not read image: {src_path}")
    im = Image.open(src_path)
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, im.convert("RGBA")).convert("RGB")
    else:
        im = im.convert("RGB")
    return np.array(im)


def is_white_bg_drawing(gray):
    h, w = gray.shape
    p = max(8, min(h, w) // 25)
    corners = np.concatenate([
        gray[:p, :p].ravel(),
        gray[:p, -p:].ravel(),
    ])
    return float(np.median(corners)) >= 244.0


def clean_bust_mask_drawing(gray, erode_px=12):
    h, w = gray.shape
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    ink = (blur < 235).astype(np.uint8) * 255
    n, labels, stats, _ = cv2.connectedComponentsWithStats(ink)
    clean_ink = np.zeros_like(ink)
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] >= 60:
            clean_ink[labels == i] = 255
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19))
    closed = cv2.morphologyEx(clean_ink, cv2.MORPH_CLOSE, k)
    closed[-6:, :] = cv2.morphologyEx(closed[-6:, :], cv2.MORPH_CLOSE, np.ones((1, 90), np.uint8))
    ff = closed.copy()
    mask = np.zeros((h + 2, w + 2), np.uint8)
    for pt in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
        if ff[pt[1], pt[0]] == 0:
            cv2.floodFill(ff, mask, pt, 128)
    solid = (ff != 128).astype(np.uint8) * 255
    if erode_px > 0:
        solid = cv2.erode(solid, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (erode_px, erode_px)))
    solid = cv2.GaussianBlur(solid, (9, 9), 0)
    solid = (solid > 127).astype(np.uint8) * 255
    n, labels, stats, _ = cv2.connectedComponentsWithStats(solid)
    if n > 1:
        largest = 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])
        solid = (labels == largest).astype(np.uint8) * 255
    return solid


def segment_photo_bust(rgb):
    """Segment head-and-shoulders bust cleanly from a studio/real photograph using GrabCut + oval bust crop."""
    h, w = rgb.shape[:2]
    # Work at reasonable resolution for fast, clean GrabCut
    scale = 420.0 / max(h, w)
    sw, sh = max(64, int(round(w * scale))), max(64, int(round(h * scale)))
    small = cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA)
    bgr = cv2.cvtColor(small, cv2.COLOR_RGB2BGR)

    # Initial GrabCut mask: probable FG inside, definite BG along upper corners/top strip
    gc_mask = np.full((sh, sw), cv2.GC_PR_FGD, dtype=np.uint8)
    pad_x = max(6, int(sw * 0.06))
    pad_top = max(4, int(sh * 0.02))
    gc_mask[:pad_top, :] = cv2.GC_BGD
    gc_mask[:int(sh * 0.58), :pad_x] = cv2.GC_BGD
    gc_mask[:int(sh * 0.58), sw - pad_x:] = cv2.GC_BGD
    # Upper-left & upper-right studio backdrop corners
    gc_mask[:int(sh * 0.28), :int(sw * 0.18)] = cv2.GC_BGD
    gc_mask[:int(sh * 0.28), int(sw * 0.82):] = cv2.GC_BGD
    # Probable BG margin around head
    gc_mask[:int(sh * 0.68), :int(sw * 0.22)] = np.where(
        gc_mask[:int(sh * 0.68), :int(sw * 0.22)] == cv2.GC_BGD, cv2.GC_BGD, cv2.GC_PR_BGD
    )
    gc_mask[:int(sh * 0.68), int(sw * 0.78):] = np.where(
        gc_mask[:int(sh * 0.68), int(sw * 0.78):] == cv2.GC_BGD, cv2.GC_BGD, cv2.GC_PR_BGD
    )
    # Definite FG in center face & chest core
    gc_mask[int(sh * 0.18):int(sh * 0.88), int(sw * 0.34):int(sw * 0.66)] = cv2.GC_FGD

    bgd_model = np.zeros((1, 65), np.float64)
    fgd_model = np.zeros((1, 65), np.float64)
    cv2.grabCut(bgr, gc_mask, None, bgd_model, fgd_model, 6, cv2.GC_INIT_WITH_MASK)

    fg = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    # Fill any interior holes (e.g. bright forehead highlights mistaken for BG)
    k_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17))
    fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, k_close)
    ff = fg.copy()
    fmask = np.zeros((sh + 2, sw + 2), np.uint8)
    for pt in [(0, 0), (sw - 1, 0)]:
        if ff[pt[1], pt[0]] == 0:
            cv2.floodFill(ff, fmask, pt, 128)
    fg = (ff != 128).astype(np.uint8) * 255

    # Keep largest component
    n, labels, stats, _ = cv2.connectedComponentsWithStats(fg)
    if n > 1:
        largest = 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])
        fg = (labels == largest).astype(np.uint8) * 255

    fg = cv2.resize(fg, (w, h), interpolation=cv2.INTER_LINEAR)
    fg = cv2.GaussianBlur(fg, (11, 11), 0)
    fg = (fg > 127).astype(np.uint8) * 255
    return fg


def contours_to_smooth_svg_path(binary_mask, min_area=20, eps=1.55):
    contours, _ = cv2.findContours(binary_mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    parts = []
    for cnt in contours:
        if abs(cv2.contourArea(cnt)) < min_area:
            continue
        approx = cv2.approxPolyDP(cnt, eps, True).reshape(-1, 2)
        if len(approx) < 3:
            continue
        pts = approx.astype(np.float32)
        mids = (pts + np.roll(pts, -1, axis=0)) * 0.5
        seg = [f"M{int(round(mids[-1, 0]))} {int(round(mids[-1, 1]))}"]
        for i in range(len(approx)):
            seg.append(f"Q{int(round(pts[i, 0]))} {int(round(pts[i, 1]))} {int(round(mids[i, 0]))} {int(round(mids[i, 1]))}")
        seg.append("Z")
        parts.append("".join(seg))
    return "".join(parts)


def equalize_side_lighting(gray, bust, strength=0.0):
    """Gently flatten uneven side lighting on studio portraits so shadows stay warm and friendly."""
    if strength <= 0.0:
        return gray
    f = gray.astype(np.float32)
    illum = cv2.GaussianBlur(f, (0, 0), sigmaX=55, sigmaY=55)
    mean_l = float(np.median(illum[bust > 127]))
    corr = f * ((1.0 - strength) + strength * (mean_l / np.maximum(illum, 40.0)))
    return np.clip(corr, 0, 255).astype(np.uint8)


def generate_hero_svg(
    src_path, slug, label, palette,
    t_ink=0.28, t_mid=0.55, t_lmid=0.79,
    erode_px=12, crop_bottom=0.95, dots=True, out_path=None, force_photo=False, equalize=0.0, dog_th=12.0
):
    rgb = load_image_rgb(src_path)
    raw = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    drawing_mode = (not force_photo) and is_white_bg_drawing(raw)

    size = 500
    if drawing_mode:
        ink0 = raw < 236
        ys, xs = np.where(ink0)
        if len(ys) == 0:
            raise ValueError("Image appears completely blank/white.")
        y0, y1 = max(0, int(ys.min()) - 18), min(raw.shape[0], int(ys.max() * crop_bottom) + 10)
        x0, x1 = max(0, int(xs.min()) - 18), min(raw.shape[1], int(xs.max()) + 18)
        side = max(y1 - y0, x1 - x0)
        cy, cx = (y0 + y1) // 2, (x0 + x1) // 2
        sy0 = max(0, min(raw.shape[0] - side, cy - side // 2))
        sx0 = max(0, min(raw.shape[1] - side, cx - side // 2))
        g = cv2.resize(raw[sy0:sy0 + side, sx0:sx0 + side], (size, size), interpolation=cv2.INTER_AREA)

        bust = clean_bust_mask_drawing(g, erode_px=erode_px)
        sm = cv2.bilateralFilter(g, 9, 42, 42)
        vals = sm[bust > 127]
        lo, hi = np.percentile(vals, [3, 94])
        norm = np.clip((sm.astype(np.float32) - lo) / max(1.0, (hi - lo)), 0, 1)

        outer_zone = cv2.dilate(bust, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19))) > 127
        lmid_cond = (norm < t_lmid) & (bust > 127)
        mid_cond = ((norm < t_mid) & (bust > 127)) | ((g < 195) & outer_zone)
        ink_cond = ((norm < t_ink) & (bust > 127)) | ((g < 135) & outer_zone)
    else:
        # Studio / real photograph pipeline: GrabCut foreground + sculptural bust crop + shadow lift
        fg_full = segment_photo_bust(rgb)
        ys, xs = np.where(fg_full > 127)
        if len(ys) == 0:
            raise ValueError("Could not segment subject from photograph.")
        h_raw, w_raw = raw.shape
        y0 = max(0, int(ys.min()) - int(h_raw * 0.04))
        y1 = min(h_raw, int(ys.max()))
        x0 = max(0, int(xs.min()) - int(w_raw * 0.04))
        x1 = min(w_raw, int(xs.max()) + int(w_raw * 0.04))
        # Pad into a centered square so portrait fills the 500x500 poster nicely with breathing room
        bw, bh = x1 - x0, y1 - y0
        side = int(max(bw, bh) * 1.12)
        canvas_g = np.full((side, side), 255, dtype=np.uint8)
        canvas_m = np.zeros((side, side), dtype=np.uint8)
        ox = (side - bw) // 2
        oy = (side - bh) // 2
        canvas_g[oy:oy + bh, ox:ox + bw] = raw[y0:y1, x0:x1]
        canvas_m[oy:oy + bh, ox:ox + bw] = fg_full[y0:y1, x0:x1]

        g = cv2.resize(canvas_g, (size, size), interpolation=cv2.INTER_AREA)
        bust = cv2.resize(canvas_m, (size, size), interpolation=cv2.INTER_AREA)
        bust = (bust > 127).astype(np.uint8) * 255

        # Smooth editorial bust medallion taper at bottom so square shoulder edges curve gracefully
        yy, xx = np.ogrid[:size, :size]
        medallion = (((xx - 250.0) / 224.0) ** 2 + ((yy - 238.0) / 230.0) ** 2) <= 1.0
        lower_clip = np.where(yy > 280, medallion, True)
        bust = np.where(lower_clip, bust, 0).astype(np.uint8)
        bust = cv2.GaussianBlur(bust, (9, 9), 0)
        bust = (bust > 127).astype(np.uint8) * 255

        # Preserve crisp facial features (eyes, brows, nose, mouth) while flattening skin grain:
        sm = cv2.bilateralFilter(g, 9, 32, 32)
        eq = equalize_side_lighting(sm, bust, strength=equalize)
        clahe = cv2.createCLAHE(clipLimit=1.4 if equalize > 0 else 1.8, tileGridSize=(8, 8))
        local = clahe.apply(eq)
        blended = cv2.addWeighted(eq, 0.72 if equalize > 0 else 0.62, local, 0.28 if equalize > 0 else 0.38, 0)

        # Normalize luminance on the face/head (y=12%..64%) so bright collar or dark suit doesn't skew skin tones
        head_mask = (bust > 127) & (yy > int(size * 0.14)) & (yy < int(size * 0.62))
        vals = blended[head_mask] if np.count_nonzero(head_mask) > 500 else blended[bust > 127]
        lo, hi = np.percentile(vals, [2, 96])
        norm = np.clip((blended.astype(np.float32) - lo) / max(1.0, (hi - lo)), 0, 1)
        norm = np.power(norm, 0.85 if equalize > 0 else 0.90)

        # Crisp screenprint detail lines (thin glasses frames, eyelids, pupils, nostrils, smile crease, collar edge)
        g_fine = cv2.GaussianBlur(sm, (3, 3), 0).astype(np.float32)
        g_broad = cv2.GaussianBlur(sm, (13, 13), 0).astype(np.float32)
        dog = g_broad - g_fine
        crisp_lines = (dog > dog_th) & (norm < 0.76) & (bust > 127)

        lmid_cond = (norm < t_lmid) & (bust > 127)
        mid_cond = (norm < t_mid) & (bust > 127)
        ink_cond = (((norm < t_ink) & (bust > 127)) | crisp_lines)

        # Trim paper base slightly inside dark perimeter so zero white fringe peeks around hair/suit
        bust_paper = cv2.erode(bust, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
        bust_paper = (bust_paper > 127).astype(np.uint8) * 255

    def smooth_u8(cond, blur_k=5):
        m = cond.astype(np.uint8) * 255
        if blur_k > 1:
            m = cv2.GaussianBlur(m, (blur_k, blur_k), 0)
        return ((m > 124).astype(np.uint8)) * 255

    lmid_m = smooth_u8(lmid_cond, 7)
    mid_m = smooth_u8(mid_cond, 5)
    ink_m = smooth_u8(ink_cond, 3)

    paper_mask = bust if drawing_mode else bust_paper
    p_bust = contours_to_smooth_svg_path(paper_mask, min_area=120, eps=2.2)
    p_lmid = contours_to_smooth_svg_path(lmid_m, min_area=32, eps=1.7)
    p_mid = contours_to_smooth_svg_path(mid_m, min_area=22, eps=1.5)
    p_ink = contours_to_smooth_svg_path(ink_m, min_area=12, eps=1.25)

    pat_id = f"ht-{slug}"
    bg_disc = ""
    if dots and palette.get("dot"):
        bg_disc = (
            f'  <defs>\n'
            f'    <pattern id="{pat_id}" width="16" height="16" patternUnits="userSpaceOnUse">\n'
            f'      <circle cx="8" cy="8" r="2.8" fill="{palette["dot"]}" opacity="0.18"/>\n'
            f'    </pattern>\n'
            f'  </defs>\n'
            f'  <circle cx="250" cy="242" r="222" fill="url(#{pat_id})"/>\n'
        )

    svg = (
        f'<svg class="hero-art" viewBox="0 0 500 500" fill="none" xmlns="http://www.w3.org/2000/svg"'
        f' role="img" aria-label="Screenprint portrait of {label}">\n'
        f'{bg_disc}'
        f'  <path fill-rule="evenodd" d="{p_bust}" fill="{palette["paper"]}"/>\n'
        f'  <path fill-rule="evenodd" d="{p_lmid}" fill="{palette["lmid"]}"/>\n'
        f'  <path fill-rule="evenodd" d="{p_mid}" fill="{palette["mid"]}"/>\n'
        f'  <path fill-rule="evenodd" d="{p_ink}" fill="{palette["ink"]}"/>\n'
        f'</svg>\n'
    )

    os.makedirs(OUT_DIR, exist_ok=True)
    target = out_path or os.path.join(OUT_DIR, f"{slug}.svg")
    with open(target, "w", encoding="utf-8") as f:
        f.write(svg)
    mode_tag = "drawing" if drawing_mode else "photo"
    return target, len(svg), mode_tag


def main():
    p = argparse.ArgumentParser(description="Generate a 4-tone risograph hero SVG for content/img/heroes/.")
    p.add_argument("image", nargs="?", help="Input portrait image (photo or light-background drawing)")
    p.add_argument("slug", nargs="?", help="Output slug (e.g. richard-feynman -> content/img/heroes/richard-feynman.svg)")
    p.add_argument("--palette", default="marigold", choices=sorted(PALETTES.keys()), help="Built-in poster palette")
    p.add_argument("--label", help="Person's display name for aria-label & snippet")
    p.add_argument("--paper", help="Override highlight hex")
    p.add_argument("--lmid", help="Override light-midtone hex")
    p.add_argument("--mid", help="Override midtone hex")
    p.add_argument("--ink", help="Override deepest ink hex")
    p.add_argument("--dot", help="Override halftone backdrop dot hex")
    p.add_argument("--no-dots", action="store_true", help="Omit background halftone dot circle")
    p.add_argument("--photo", action="store_true", help="Force real-photo GrabCut segmentation mode")
    p.add_argument("--equalize", type=float, default=0.0, help="Flatten uneven side lighting in photo mode (0.0-0.8, e.g. 0.65)")
    p.add_argument("--dog", type=float, default=12.0, help="Crisp line sensitivity in photo mode (higher = softer, default 12.0)")
    p.add_argument("--t-ink", type=float, default=0.28, help="Darkest ink cutoff (lower = lighter eyes, default 0.28)")
    p.add_argument("--t-mid", type=float, default=0.55, help="Midtone cutoff (default 0.55)")
    p.add_argument("--t-lmid", type=float, default=0.79, help="Light-midtone cutoff (default 0.79)")
    p.add_argument("--erode", type=int, default=12, help="Drawing silhouette trim px (default 12)")
    p.add_argument("--out", help="Custom output .svg path")
    p.add_argument("--list-palettes", action="store_true", help="Print all built-in palettes and exit")
    args = p.parse_args()

    if args.list_palettes:
        for name, pal in PALETTES.items():
            print(f"{name:10s}  bg={pal['bg']}  ink={pal['text_ink']}  accent={pal['accent']}  tones=[{pal['paper']}, {pal['lmid']}, {pal['mid']}, {pal['ink']}]")
        return

    if not args.image or not args.slug:
        p.error("provide <image> and <slug> (or --list-palettes)")

    pal = dict(PALETTES[args.palette])
    for key in ("paper", "lmid", "mid", "ink", "dot"):
        val = getattr(args, key)
        if val:
            pal[key] = val

    label = args.label or args.slug.replace("-", " ").title()
    target, size_bytes, mode_tag = generate_hero_svg(
        args.image, args.slug, label, pal,
        t_ink=args.t_ink, t_mid=args.t_mid, t_lmid=args.t_lmid,
        erode_px=args.erode, dots=not args.no_dots, out_path=args.out, force_photo=args.photo,
        equalize=args.equalize, dog_th=args.dog
    )
    print(f"Wrote {target} ({size_bytes / 1024:.1f} KB, mode={mode_tag})")
    print("\nPaste into content/heroes.md:")
    print(f"## {label}")
    print(f"art: {args.slug}")
    print(f"bg: {pal['bg']}")
    print(f"ink: {pal['text_ink']}")
    print(f"accent: {pal['accent']}")


if __name__ == "__main__":
    main()
