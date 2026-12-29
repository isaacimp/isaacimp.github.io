#!/usr/bin/env python3
"""
Convert a monochrome/light-background portrait image into a 4-tone risograph
vector SVG for /heroes.html (saved directly into content/img/heroes/<slug>.svg).

Usage:
  python3 make-hero-svg.py portrait.jpg richard-feynman --palette emerald --label "Richard Feynman"
  python3 make-hero-svg.py --list-palettes
"""

import argparse
import os
import sys
import cv2
import numpy as np

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(ROOT, "content", "img", "heroes")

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


def clean_bust_mask(gray, erode_px=12):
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


def generate_hero_svg(
    src_path, slug, label, palette,
    t_ink=0.28, t_mid=0.55, t_lmid=0.79,
    erode_px=12, crop_bottom=0.95, dots=True, out_path=None
):
    raw = cv2.imread(src_path, cv2.IMREAD_GRAYSCALE)
    if raw is None:
        raise FileNotFoundError(f"Could not read image: {src_path}")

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
    g = cv2.resize(raw[sy0:sy0 + side, sx0:sx0 + side], (500, 500), interpolation=cv2.INTER_AREA)

    bust = clean_bust_mask(g, erode_px=erode_px)
    sm = cv2.bilateralFilter(g, 9, 42, 42)
    vals = sm[bust > 127]
    lo, hi = np.percentile(vals, [3, 94])
    norm = np.clip((sm.astype(np.float32) - lo) / max(1.0, (hi - lo)), 0, 1)

    outer_zone = cv2.dilate(bust, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19))) > 127

    def smooth_u8(cond, blur_k=5):
        m = cond.astype(np.uint8) * 255
        if blur_k > 1:
            m = cv2.GaussianBlur(m, (blur_k, blur_k), 0)
        return ((m > 124).astype(np.uint8)) * 255

    lmid_m = smooth_u8((norm < t_lmid) & (bust > 127), 7)
    mid_m = smooth_u8(((norm < t_mid) & (bust > 127)) | ((g < 195) & outer_zone), 5)
    ink_m = smooth_u8(((norm < t_ink) & (bust > 127)) | ((g < 135) & outer_zone), 3)

    p_bust = contours_to_smooth_svg_path(bust, min_area=120, eps=2.2)
    p_lmid = contours_to_smooth_svg_path(lmid_m, min_area=36, eps=1.8)
    p_mid = contours_to_smooth_svg_path(mid_m, min_area=26, eps=1.6)
    p_ink = contours_to_smooth_svg_path(ink_m, min_area=16, eps=1.35)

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
    return target, len(svg)


def main():
    p = argparse.ArgumentParser(description="Generate a 4-tone risograph hero SVG for content/img/heroes/.")
    p.add_argument("image", nargs="?", help="Input portrait image (light/white background works best)")
    p.add_argument("slug", nargs="?", help="Output slug (e.g. richard-feynman -> content/img/heroes/richard-feynman.svg)")
    p.add_argument("--palette", default="marigold", choices=sorted(PALETTES.keys()), help="Built-in poster palette")
    p.add_argument("--label", help="Person's display name for aria-label & snippet")
    p.add_argument("--paper", help="Override highlight hex")
    p.add_argument("--lmid", help="Override light-midtone hex")
    p.add_argument("--mid", help="Override midtone hex")
    p.add_argument("--ink", help="Override deepest ink hex")
    p.add_argument("--dot", help="Override halftone backdrop dot hex")
    p.add_argument("--no-dots", action="store_true", help="Omit background halftone dot circle")
    p.add_argument("--t-ink", type=float, default=0.28, help="Darkest ink cutoff (lower = lighter eyes, default 0.28)")
    p.add_argument("--t-mid", type=float, default=0.55, help="Midtone cutoff (default 0.55)")
    p.add_argument("--t-lmid", type=float, default=0.79, help="Light-midtone cutoff (default 0.79)")
    p.add_argument("--erode", type=int, default=12, help="Silhouette trim px to prevent outer halo (default 12)")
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
    target, size_bytes = generate_hero_svg(
        args.image, args.slug, label, pal,
        t_ink=args.t_ink, t_mid=args.t_mid, t_lmid=args.t_lmid,
        erode_px=args.erode, dots=not args.no_dots, out_path=args.out
    )
    print(f"Wrote {target} ({size_bytes / 1024:.1f} KB)")
    print("\nPaste into content/heroes.md:")
    print(f"## {label}")
    print(f"art: {args.slug}")
    print(f"bg: {pal['bg']}")
    print(f"ink: {pal['text_ink']}")
    print(f"accent: {pal['accent']}")


if __name__ == "__main__":
    main()
