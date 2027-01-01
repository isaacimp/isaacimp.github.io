#!/usr/bin/env python3
"""
Hero Portrait Studio — interactive local Mac web app for turning any portrait
photo or drawing into a 4-tone risograph SVG with live sliders & color pickers.

Run:
  npm run studio
  (or double-click "Hero Studio.command" in Finder)
"""

import argparse
import base64
import hashlib
import http.server
import io
import json
import os
import re
import socketserver
import subprocess
import sys
import urllib.parse
import webbrowser

import cv2
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "site", "assets", "img", "heroes")

PALETTES = {
    "marigold": {
        "bg": "#F6BE00", "text_ink": "#111111", "accent": "#183BE0",
        "paper": "#FFF9EA", "lmid": "#F4D272", "mid": "#C47720", "ink": "#2A211B", "dot": "#2A211B",
    },
    "cobalt": {
        "bg": "#183BE0", "text_ink": "#FFFDF6", "accent": "#FFD84D",
        "paper": "#FFFDF8", "lmid": "#C8D7FF", "mid": "#5B7EF2", "ink": "#142266", "dot": "#FFD84D",
    },
    "emerald": {
        "bg": "#0F7A4D", "text_ink": "#FFFDF6", "accent": "#F6BE00",
        "paper": "#FBFDF6", "lmid": "#BBE5CE", "mid": "#2E9A6A", "ink": "#0C291C", "dot": "#F6BE00",
    },
    "vermilion": {
        "bg": "#E0422D", "text_ink": "#FFFDF6", "accent": "#FFD84D",
        "paper": "#FFFBF2", "lmid": "#FAD0C4", "mid": "#B8301F", "ink": "#261210", "dot": "#FFD84D",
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

# In-memory cache: (img_id, mode) -> (500x500 full_gray, 500x500 fg_mask, is_drawing, is_medallion)
SEG_CACHE = {}
IMG_STORE = {}


def decode_rgb(raw_bytes):
    im = Image.open(io.BytesIO(raw_bytes))
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, im.convert("RGBA")).convert("RGB")
    else:
        im = im.convert("RGB")
    rgb = np.array(im)
    # Only auto-trim a thin black photo frame if the outermost 2px border is noticeably dark
    h, w = rgb.shape[:2]
    if min(h, w) > 120:
        g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
        border = np.concatenate([g[:2, :].ravel(), g[-2:, :].ravel(), g[:, :2].ravel(), g[:, -2:].ravel()])
        inner = np.concatenate([g[10:12, :].ravel(), g[-12:-10, :].ravel()])
        if float(np.median(border)) < 45 and float(np.median(inner)) > 90:
            rgb = rgb[8:h - 8, 8:w - 8]
    return rgb


def is_white_bg_drawing(gray):
    h, w = gray.shape
    p = max(8, min(h, w) // 25)
    corners = np.concatenate([gray[:p, :p].ravel(), gray[:p, -p:].ravel()])
    return float(np.median(corners)) >= 244.0


def clean_bust_mask_drawing(gray, erode_px=10):
    h, w = gray.shape
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    ink = (blur < 235).astype(np.uint8) * 255
    n, labels, stats, _ = cv2.connectedComponentsWithStats(ink)
    clean_ink = np.zeros_like(ink)
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] >= 50:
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
    solid = (cv2.GaussianBlur(solid, (9, 9), 0) > 127).astype(np.uint8) * 255
    n, labels, stats, _ = cv2.connectedComponentsWithStats(solid)
    if n > 1:
        solid = (labels == (1 + np.argmax(stats[1:, cv2.CC_STAT_AREA]))).astype(np.uint8) * 255
    return solid


def segment_photo_bust(rgb):
    """Conservative GrabCut that preserves wide/fluffy hair at top and sides."""
    h, w = rgb.shape[:2]
    scale = 400.0 / max(h, w)
    sw, sh = max(64, int(round(w * scale))), max(64, int(round(h * scale)))
    small = cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA)
    bgr = cv2.cvtColor(small, cv2.COLOR_RGB2BGR)

    # Keep definite BG strictly to very outer corners/thin side edges so hair is never chopped
    gc = np.full((sh, sw), cv2.GC_PR_FGD, dtype=np.uint8)
    edge_x = max(4, int(sw * 0.035))
    gc[:2, :int(sw * 0.25)] = cv2.GC_BGD
    gc[:2, int(sw * 0.75):] = cv2.GC_BGD
    gc[:int(sh * 0.50), :edge_x] = cv2.GC_BGD
    gc[:int(sh * 0.50), sw - edge_x:] = cv2.GC_BGD
    gc[:int(sh * 0.16), :int(sw * 0.11)] = cv2.GC_BGD
    gc[:int(sh * 0.16), int(sw * 0.89):] = cv2.GC_BGD
    # Probable BG gently around upper sides
    gc[:int(sh * 0.60), :int(sw * 0.16)] = np.where(
        gc[:int(sh * 0.60), :int(sw * 0.16)] == cv2.GC_BGD, cv2.GC_BGD, cv2.GC_PR_BGD
    )
    gc[:int(sh * 0.60), int(sw * 0.84):] = np.where(
        gc[:int(sh * 0.60), int(sw * 0.84):] == cv2.GC_BGD, cv2.GC_BGD, cv2.GC_PR_BGD
    )
    # Definite FG in central head + torso core
    gc[int(sh * 0.14):int(sh * 0.88), int(sw * 0.32):int(sw * 0.68)] = cv2.GC_FGD

    cv2.grabCut(bgr, gc, None, np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64), 6, cv2.GC_INIT_WITH_MASK)
    fg = np.where((gc == cv2.GC_FGD) | (gc == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19)))
    ff = fg.copy()
    fmask = np.zeros((sh + 2, sw + 2), np.uint8)
    for pt in [(0, 0), (sw - 1, 0)]:
        if ff[pt[1], pt[0]] == 0:
            cv2.floodFill(ff, fmask, pt, 128)
    fg = (ff != 128).astype(np.uint8) * 255
    n, labels, stats, _ = cv2.connectedComponentsWithStats(fg)
    if n > 1:
        fg = (labels == (1 + np.argmax(stats[1:, cv2.CC_STAT_AREA]))).astype(np.uint8) * 255

    fg = cv2.resize(fg, (w, h), interpolation=cv2.INTER_LINEAR)
    fg = (cv2.GaussianBlur(fg, (11, 11), 0) > 127).astype(np.uint8) * 255
    return fg


def fit_square_preserve_all(gray, mask, size=500, pad_ratio=1.10):
    """Place the FULL source image into a square canvas (preserving outer hair pixels for Cutout Expand!)."""
    h, w = gray.shape
    side = int(max(h, w) * pad_ratio)
    # Fill padded border with median edge tone so dilation never hits a fake white seam
    edge_tone = int(np.median(np.concatenate([gray[0, :], gray[:, 0], gray[:, -1]])))
    cg = np.full((side, side), edge_tone, dtype=np.uint8)
    cm = np.zeros((side, side), dtype=np.uint8)
    ox = (side - w) // 2
    oy = (side - h) // 2
    cg[oy:oy + h, ox:ox + w] = gray
    cm[oy:oy + h, ox:ox + w] = mask
    g500 = cv2.resize(cg, (size, size), interpolation=cv2.INTER_AREA)
    m500 = (cv2.resize(cm, (size, size), interpolation=cv2.INTER_AREA) > 127).astype(np.uint8) * 255
    return g500, m500


def prepare_base(img_id, mode="auto"):
    key = (img_id, mode)
    if key in SEG_CACHE:
        return SEG_CACHE[key]
    raw_bytes = IMG_STORE[img_id]
    rgb = decode_rgb(raw_bytes)
    gray_full = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)

    is_medallion = (mode == "medallion")
    drawing = (mode == "drawing") or (mode == "auto" and is_white_bg_drawing(gray_full))
    size = 500

    if drawing:
        ink0 = gray_full < 236
        ys, xs = np.where(ink0)
        if len(ys) == 0:
            raise ValueError("Image appears completely blank.")
        y0, y1 = max(0, int(ys.min()) - 22), min(gray_full.shape[0], int(ys.max()) + 12)
        x0, x1 = max(0, int(xs.min()) - 22), min(gray_full.shape[1], int(xs.max()) + 22)
        cropped = gray_full[y0:y1, x0:x1]
        g, _ = fit_square_preserve_all(cropped, np.full_like(cropped, 255), size=size, pad_ratio=1.04)
        bust = clean_bust_mask_drawing(g, erode_px=10)
    elif is_medallion:
        # Full photo with zero GrabCut — user frames inside a clean circle/oval medallion!
        g, bust = fit_square_preserve_all(gray_full, np.full_like(gray_full, 255), size=size, pad_ratio=1.06)
    else:
        fg = segment_photo_bust(rgb)
        if np.count_nonzero(fg > 127) < 500:
            fg = np.full_like(gray_full, 255)
        # Keep the FULL image pixels (not tightly cropped away!) so Cutout Expand reveals hidden hair!
        g, bust = fit_square_preserve_all(gray_full, fg, size=size, pad_ratio=1.08)

    if len(SEG_CACHE) > 24:
        SEG_CACHE.clear()
    SEG_CACHE[key] = (g, bust, drawing, is_medallion)
    return g, bust, drawing, is_medallion


def apply_zoom_shift(arr, zoom=1.0, shift_x=0, shift_y=0, border_val=255):
    if abs(zoom - 1.0) < 0.005 and shift_x == 0 and shift_y == 0:
        return arr
    h, w = arr.shape[:2]
    cx, cy = w / 2.0, h / 2.0
    M = np.array([
        [zoom, 0.0, cx * (1.0 - zoom) + shift_x],
        [0.0, zoom, cy * (1.0 - zoom) + shift_y],
    ], dtype=np.float32)
    return cv2.warpAffine(arr, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=border_val)


def contours_to_smooth_svg_path(binary_mask, min_area=20, eps=1.5):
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


def render_svg_from_params(params):
    img_id = params["img_id"]
    mode = params.get("mode", "auto")
    g_base, bust_base, drawing, is_medallion = prepare_base(img_id, mode)
    size = 500
    yy, xx = np.ogrid[:size, :size]

    t_ink = float(params.get("t_ink", 0.20))
    t_mid = float(params.get("t_mid", 0.52))
    t_lmid = float(params.get("t_lmid", 0.78))
    equalize = float(params.get("equalize", 0.50))
    detail = float(params.get("detail", 14.0))
    smooth = float(params.get("smooth", 32.0))
    gamma = float(params.get("gamma", 0.86))
    simplify = float(params.get("simplify", 1.55))

    # Cutout & framing controls so hair/ears/shoulders never get cut off!
    expand = int(params.get("expand", 0))            # -25..+45 px dilate/erode cutout mask
    zoom = float(params.get("zoom", 1.0))            # 0.75..1.45
    shift_y = int(params.get("shift_y", 0))          # -80..+80 px
    medallion_y = int(params.get("medallion_y", 300))# 200..500 (500 = no oval bottom clip)
    medallion_r = int(params.get("medallion_r", 224))# 150..248 px radius

    show_dots = bool(params.get("dots", True))
    dot_opacity = float(params.get("dot_opacity", 0.18))
    slug = re.sub(r"[^a-z0-9_-]", "", (params.get("slug") or "hero").lower()) or "hero"
    label = (params.get("label") or slug.replace("-", " ").title()).replace('"', "")

    paper_hex = params.get("paper", "#FFF9EA")
    lmid_hex = params.get("lmid", "#F4D272")
    mid_hex = params.get("mid", "#C47720")
    ink_hex = params.get("ink", "#2A211B")
    dot_hex = params.get("dot", "#2A211B")

    # Apply zoom & vertical framing to both image and cutout mask together
    bg_fill = int(np.median(g_base[:6, :])) if not drawing else 255
    g = apply_zoom_shift(g_base, zoom=zoom, shift_x=0, shift_y=shift_y, border_val=bg_fill)
    bust = (apply_zoom_shift(bust_base, zoom=zoom, shift_x=0, shift_y=shift_y, border_val=0) > 127).astype(np.uint8) * 255

    # Expand (+) to bring back clipped hair/ears, or shrink (-) to trim background fringe!
    if expand > 0:
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (expand * 2 + 1, expand * 2 + 1))
        bust = cv2.dilate(bust, k)
    elif expand < 0:
        e = abs(expand)
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (e * 2 + 1, e * 2 + 1))
        bust = cv2.erode(bust, k)
    if expand != 0:
        bust = (cv2.GaussianBlur(bust, (9, 9), 0) > 127).astype(np.uint8) * 255

    # Apply medallion clip: full circle in "medallion" mode, or lower-only curve in photo mode (500 = off!)
    if is_medallion:
        circle = (((xx - 250.0) / float(medallion_r)) ** 2 + ((yy - 242.0) / float(medallion_r)) ** 2) <= 1.0
        bust = np.where(circle, bust, 0).astype(np.uint8)
        bust = (cv2.GaussianBlur(bust, (7, 7), 0) > 127).astype(np.uint8) * 255
    elif (not drawing) and medallion_y < 495:
        medallion = (((xx - 250.0) / float(medallion_r)) ** 2 + ((yy - 238.0) / float(medallion_r + 6)) ** 2) <= 1.0
        bust = np.where(np.where(yy > medallion_y, medallion, True), bust, 0).astype(np.uint8)
        bust = (cv2.GaussianBlur(bust, (9, 9), 0) > 127).astype(np.uint8) * 255

    sm = cv2.bilateralFilter(g, 9, smooth, smooth)
    if equalize > 0.01 and not drawing:
        f = sm.astype(np.float32)
        illum = cv2.GaussianBlur(f, (0, 0), sigmaX=55, sigmaY=55)
        mean_l = float(np.median(illum[bust > 127])) if np.any(bust > 127) else 128.0
        eq = np.clip(f * ((1.0 - equalize) + equalize * (mean_l / np.maximum(illum, 40.0))), 0, 255).astype(np.uint8)
    else:
        eq = sm

    if not drawing:
        clahe = cv2.createCLAHE(clipLimit=1.5, tileGridSize=(8, 8))
        blended = cv2.addWeighted(eq, 0.70, clahe.apply(eq), 0.30, 0)
        head_mask = (bust > 127) & (yy > int(size * 0.14)) & (yy < int(size * 0.62))
        vals = blended[head_mask] if np.count_nonzero(head_mask) > 500 else blended[bust > 127]
        if len(vals) == 0:
            vals = blended.ravel()
        lo, hi = np.percentile(vals, [2, 96])
        norm = np.clip((blended.astype(np.float32) - lo) / max(1.0, (hi - lo)), 0, 1)
        norm = np.power(norm, gamma)

        if detail > 0.5:
            dog_th = max(4.0, 28.0 - detail)
            g_fine = cv2.GaussianBlur(sm, (3, 3), 0).astype(np.float32)
            g_broad = cv2.GaussianBlur(sm, (13, 13), 0).astype(np.float32)
            crisp_lines = ((g_broad - g_fine) > dog_th) & (norm < 0.76) & (bust > 127)
        else:
            crisp_lines = np.zeros_like(bust, dtype=bool)

        lmid_cond = (norm < t_lmid) & (bust > 127)
        mid_cond = (norm < t_mid) & (bust > 127)
        ink_cond = ((norm < t_ink) & (bust > 127)) | crisp_lines
        paper_mask = (cv2.erode(bust, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))) > 127).astype(np.uint8) * 255
    else:
        vals = eq[bust > 127]
        if len(vals) == 0:
            vals = eq.ravel()
        lo, hi = np.percentile(vals, [3, 94])
        norm = np.clip((eq.astype(np.float32) - lo) / max(1.0, (hi - lo)), 0, 1)
        norm = np.power(norm, gamma)
        outer_zone = cv2.dilate(bust, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19))) > 127
        lmid_cond = (norm < t_lmid) & (bust > 127)
        mid_cond = ((norm < t_mid) & (bust > 127)) | ((g < 195) & outer_zone)
        ink_cond = ((norm < t_ink) & (bust > 127)) | ((g < 135) & outer_zone)
        paper_mask = bust

    def smooth_u8(cond, blur_k):
        m = cond.astype(np.uint8) * 255
        if blur_k > 1:
            m = cv2.GaussianBlur(m, (blur_k, blur_k), 0)
        return ((m > 124).astype(np.uint8)) * 255

    lmid_m = smooth_u8(lmid_cond, 7)
    mid_m = smooth_u8(mid_cond, 5)
    ink_m = smooth_u8(ink_cond, 3)

    p_bust = contours_to_smooth_svg_path(paper_mask, min_area=100, eps=max(1.2, simplify * 1.35))
    p_lmid = contours_to_smooth_svg_path(lmid_m, min_area=28, eps=max(1.0, simplify * 1.1))
    p_mid = contours_to_smooth_svg_path(mid_m, min_area=20, eps=max(0.9, simplify))
    p_ink = contours_to_smooth_svg_path(ink_m, min_area=10, eps=max(0.8, simplify * 0.82))

    pat_id = f"ht-{slug}"
    bg_disc = ""
    if show_dots and dot_opacity > 0.005:
        bg_disc = (
            f'  <defs>\n'
            f'    <pattern id="{pat_id}" width="16" height="16" patternUnits="userSpaceOnUse">\n'
            f'      <circle cx="8" cy="8" r="2.8" fill="{dot_hex}" opacity="{dot_opacity:.2f}"/>\n'
            f'    </pattern>\n'
            f'  </defs>\n'
            f'  <circle cx="250" cy="242" r="222" fill="url(#{pat_id})"/>\n'
        )

    svg = (
        f'<svg class="hero-art" viewBox="0 0 500 500" fill="none" xmlns="http://www.w3.org/2000/svg"'
        f' role="img" aria-label="Screenprint portrait of {label}">\n'
        f'{bg_disc}'
        f'  <path fill-rule="evenodd" data-layer="paper" d="{p_bust}" fill="{paper_hex}"/>\n'
        f'  <path fill-rule="evenodd" data-layer="lmid" d="{p_lmid}" fill="{lmid_hex}"/>\n'
        f'  <path fill-rule="evenodd" data-layer="mid" d="{p_mid}" fill="{mid_hex}"/>\n'
        f'  <path fill-rule="evenodd" data-layer="ink" d="{p_ink}" fill="{ink_hex}"/>\n'
        f'</svg>\n'
    )
    mode_name = "medallion" if is_medallion else ("drawing" if drawing else "photo")
    return svg, mode_name


HTML_PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Hero Portrait Studio</title>
<style>
  :root {
    --panel: #161618;
    --panel-2: #1f1f23;
    --border: #2e2e34;
    --fg: #f3f3f1;
    --muted: #9b9ba4;
    --accent: #f6be00;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif; background: #0e0e10; color: var(--fg); overflow: hidden; }
  .app { display: grid; grid-template-columns: 348px 1fr; height: 100vh; }
  .sidebar {
    background: var(--panel);
    border-right: 1px solid var(--border);
    padding: 16px 18px 26px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 13px;
  }
  .top-head { display: flex; align-items: baseline; justify-content: space-between; }
  .top-head h1 { margin: 0; font-size: 15px; font-weight: 800; letter-spacing: -0.02em; }
  .badge { font: 600 11px/1 ui-monospace, SFMono-Regular, monospace; color: var(--muted); background: var(--panel-2); padding: 4px 7px; border-radius: 5px; }

  .dropzone {
    border: 1.5px dashed #45454f;
    border-radius: 10px;
    padding: 13px 12px;
    text-align: center;
    cursor: pointer;
    background: var(--panel-2);
    transition: border-color 0.15s, background 0.15s;
    font-size: 12px;
    color: var(--muted);
  }
  .dropzone:hover, .dropzone.dragover { border-color: var(--accent); background: #26251f; color: var(--fg); }
  .dropzone strong { display: block; color: var(--fg); font-size: 13px; margin-bottom: 3px; }
  .dropzone input { display: none; }

  .section-label { font: 700 10.5px/1 ui-monospace, monospace; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); margin-bottom: 6px; }
  .row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .field label { display: block; font-size: 11px; color: var(--muted); margin-bottom: 4px; }
  .field input[type="text"], .field select {
    width: 100%; background: var(--panel-2); border: 1px solid var(--border); border-radius: 6px;
    color: var(--fg); padding: 7px 9px; font-size: 12.5px; outline: none;
  }
  .field input[type="text"]:focus, .field select:focus { border-color: var(--accent); }

  .palettes { display: flex; flex-wrap: wrap; gap: 6px; }
  .pal-btn {
    border: 1.5px solid transparent; border-radius: 99px; padding: 4px 9px; cursor: pointer;
    font-size: 11px; font-weight: 700; display: inline-flex; align-items: center; gap: 5px;
    background: var(--panel-2); color: var(--fg);
  }
  .pal-btn .sw { width: 10px; height: 10px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.3); }
  .pal-btn.active { border-color: var(--fg); }

  .colors-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-top: 8px; }
  .color-item { display: flex; flex-direction: column; align-items: center; gap: 3px; }
  .color-item span { font-size: 10px; color: var(--muted); }
  .color-item input[type="color"] {
    width: 100%; height: 26px; border: 1px solid var(--border); border-radius: 6px;
    background: transparent; padding: 0; cursor: pointer;
  }

  .sliders { display: flex; flex-direction: column; gap: 9px; }
  .slider-row { display: flex; flex-direction: column; gap: 3px; }
  .slider-top { display: flex; justify-content: space-between; font-size: 11.5px; }
  .slider-top span:last-child { font-family: ui-monospace, monospace; color: var(--accent); font-size: 11px; }
  input[type="range"] { width: 100%; accent-color: var(--accent); cursor: pointer; margin: 0; }
  .divider { height: 1px; background: var(--border); margin: 2px 0; }

  .checks { display: flex; gap: 14px; font-size: 12px; align-items: center; }
  .checks label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; color: var(--fg); }

  .actions { display: flex; flex-direction: column; gap: 7px; margin-top: 2px; }
  .btn {
    border: 0; border-radius: 8px; padding: 9px 12px; font-size: 12.5px; font-weight: 700;
    cursor: pointer; transition: opacity 0.15s, transform 0.1s;
  }
  .btn:active { transform: scale(0.985); }
  .btn-primary { background: var(--accent); color: #111; }
  .btn-secondary { background: var(--panel-2); color: var(--fg); border: 1px solid var(--border); }
  .btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .btn-row { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }

  .snippet {
    background: #101012; border: 1px solid var(--border); border-radius: 7px; padding: 8px 10px;
    font: 11px/1.45 ui-monospace, monospace; color: #cfcfd6; white-space: pre; overflow-x: auto; margin: 0;
  }

  /* Live Poster Stage */
  .stage-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100vh;
    transition: background 0.18s ease;
  }
  .stage-bar {
    position: absolute; top: 14px; left: 18px; right: 18px; z-index: 5;
    display: flex; justify-content: space-between; align-items: center; pointer-events: none;
  }
  .stage-bar > * { pointer-events: auto; }
  .pill {
    background: rgba(17, 17, 17, 0.72); backdrop-filter: blur(8px); color: #fffdf6;
    font: 600 11.5px/1 ui-monospace, monospace; padding: 7px 10px; border-radius: 99px;
    display: inline-flex; align-items: center; gap: 8px; border: 1px solid rgba(255,255,255,0.14);
  }
  .pill button {
    background: none; border: 0; color: inherit; font: inherit; cursor: pointer; padding: 0; opacity: 0.8;
  }
  .pill button.active, .pill button:hover { opacity: 1; text-decoration: underline; }

  .stage {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
    align-items: center;
    gap: clamp(1.5rem, 4vw, 4rem);
    padding: 4.5rem clamp(2rem, 5vw, 5rem) 3rem;
  }
  .stage.solo { grid-template-columns: 1fr; justify-items: center; }
  .stage.solo .poster-copy { display: none; }

  .art-box { display: flex; justify-content: center; align-items: center; position: relative; width: 100%; }
  .art-box svg.hero-art { width: min(46vw, 76vh, 44rem); max-width: 100%; height: auto; display: block; }
  .stage.solo .art-box svg.hero-art { width: min(72vw, 82vh, 46rem); }
  .orig-preview {
    position: absolute; bottom: 8px; left: 8px; width: 120px; height: 120px; object-fit: cover;
    border-radius: 10px; border: 2px solid rgba(0,0,0,0.35); box-shadow: 0 8px 24px rgba(0,0,0,0.3);
    display: none;
  }
  .orig-preview.show { display: block; }

  .poster-copy { max-width: 34rem; }
  .poster-num { font: 900 1.15rem/1 ui-monospace, monospace; margin-bottom: 0.45rem; }
  .poster-name {
    margin: 0 0 1.15rem; font: 900 clamp(2.4rem, 5.6vw, 5.8rem)/0.85 "Helvetica Neue", -apple-system, sans-serif;
    letter-spacing: -0.05em; text-transform: uppercase;
  }
  .poster-body {
    margin: 0; font: 700 clamp(1.05rem, 1.35vw, 1.38rem)/1.42 "Helvetica Neue", -apple-system, sans-serif;
    letter-spacing: -0.015em; opacity: 0.94;
  }

  .empty-state {
    grid-column: 1 / -1; text-align: center; padding: 3rem;
    color: rgba(255,253,246,0.85);
  }
  .empty-state h2 { margin: 0 0 0.5rem; font: 900 2.4rem/1 "Helvetica Neue", sans-serif; letter-spacing: -0.04em; text-transform: uppercase; }
  .empty-state p { margin: 0; font-size: 1rem; opacity: 0.8; }

  .toast {
    position: fixed; bottom: 18px; right: 20px; z-index: 50;
    background: #111; color: #fffdf6; border: 1px solid #f6be00; border-radius: 8px;
    padding: 10px 14px; font-size: 12.5px; font-weight: 600;
    opacity: 0; transform: translateY(10px); transition: opacity 0.2s, transform 0.2s; pointer-events: none;
  }
  .toast.show { opacity: 1; transform: translateY(0); }
</style>
</head>
<body>
<div class="app">
  <aside class="sidebar">
    <div class="top-head">
      <h1>Hero Portrait Studio</h1>
      <span class="badge" id="size-badge">No image</span>
    </div>

    <label class="dropzone" id="dropzone">
      <strong>Drop portrait photo here</strong>
      <span>or click to pick JPG / PNG / WebP</span>
      <input type="file" id="file-input" accept="image/*">
    </label>

    <div class="row-2">
      <div class="field">
        <label>Hero Name</label>
        <input type="text" id="hero-name" value="David Deutsch" placeholder="Richard Feynman">
      </div>
      <div class="field">
        <label>Slug (.svg file)</label>
        <input type="text" id="hero-slug" value="david-deutsch" placeholder="richard-feynman">
      </div>
    </div>

    <div>
      <div class="section-label">Palette &amp; Colors (instant)</div>
      <div class="palettes" id="palettes"></div>
      <div class="colors-grid">
        <div class="color-item"><input type="color" id="c-bg" value="#F6BE00"><span>BG</span></div>
        <div class="color-item"><input type="color" id="c-paper" value="#FFF9EA"><span>Light</span></div>
        <div class="color-item"><input type="color" id="c-lmid" value="#F4D272"><span>Soft</span></div>
        <div class="color-item"><input type="color" id="c-mid" value="#C47720"><span>Mid</span></div>
        <div class="color-item"><input type="color" id="c-ink" value="#2A211B"><span>Ink</span></div>
        <div class="color-item"><input type="color" id="c-dot" value="#2A211B"><span>Dots</span></div>
      </div>
    </div>

    <div class="divider"></div>

    <div class="sliders">
      <div class="section-label" style="margin-bottom:0">Cutout &amp; Framing (fix clipped hair)</div>

      <div class="field">
        <select id="s-mode">
          <option value="auto">Auto-detect (Photo vs Drawing)</option>
          <option value="photo">Photo (GrabCut cutout)</option>
          <option value="medallion">Full Photo in Circle (never cuts hair)</option>
          <option value="drawing">Drawing (White background)</option>
        </select>
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Cutout Expand / Trim (Hair)</span><span id="v-expand">0px</span></div>
        <input type="range" id="s-expand" min="-20" max="45" step="1" value="0">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Zoom</span><span id="v-zoom">1.00x</span></div>
        <input type="range" id="s-zoom" min="0.72" max="1.45" step="0.02" value="1.00">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Move Up / Down</span><span id="v-shifty">0px</span></div>
        <input type="range" id="s-shifty" min="-80" max="80" step="2" value="0">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Oval Bottom Crop (500 = Off)</span><span id="v-med">310</span></div>
        <input type="range" id="s-med" min="200" max="500" step="5" value="310">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Circle / Oval Radius</span><span id="v-medr">224</span></div>
        <input type="range" id="s-medr" min="150" max="248" step="2" value="224">
      </div>
    </div>

    <div class="divider"></div>

    <div class="sliders">
      <div class="section-label" style="margin-bottom:0">Shading &amp; Face Sliders</div>

      <div class="slider-row">
        <div class="slider-top"><span>Ink / Eye Darkness</span><span id="v-ink">0.20</span></div>
        <input type="range" id="s-ink" min="0.05" max="0.45" step="0.01" value="0.20">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Midtone Shading</span><span id="v-mid">0.52</span></div>
        <input type="range" id="s-mid" min="0.25" max="0.82" step="0.01" value="0.52">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Light Skin / Warmth</span><span id="v-lmid">0.78</span></div>
        <input type="range" id="s-lmid" min="0.45" max="0.98" step="0.01" value="0.78">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Side-Light Equalize</span><span id="v-eq">0.50</span></div>
        <input type="range" id="s-eq" min="0.00" max="0.85" step="0.02" value="0.50">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Line Crispness (Glasses / Eyes)</span><span id="v-detail">14</span></div>
        <input type="range" id="s-detail" min="0" max="24" step="1" value="14">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Skin Smoothness</span><span id="v-smooth">32</span></div>
        <input type="range" id="s-smooth" min="8" max="65" step="1" value="32">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Gamma / Brightness Lift</span><span id="v-gamma">0.86</span></div>
        <input type="range" id="s-gamma" min="0.55" max="1.25" step="0.02" value="0.86">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Abstractness (Path Simplify)</span><span id="v-simplify">1.55</span></div>
        <input type="range" id="s-simplify" min="0.85" max="3.00" step="0.05" value="1.55">
      </div>

      <div class="slider-row">
        <div class="slider-top"><span>Halftone Dot Opacity</span><span id="v-dotop">0.18</span></div>
        <input type="range" id="s-dotop" min="0.00" max="0.40" step="0.02" value="0.18">
      </div>
    </div>

    <div class="checks">
      <label><input type="checkbox" id="c-dots" checked> Halftone halo</label>
      <label><input type="checkbox" id="c-orig"> Show original</label>
    </div>

    <div class="actions">
      <button class="btn btn-primary" id="btn-save" disabled>Save SVG to site/assets/img/heroes/</button>
      <div class="btn-row">
        <button class="btn btn-secondary" id="btn-download" disabled>Download .svg</button>
        <button class="btn btn-secondary" id="btn-copy">Copy HTML block</button>
      </div>
    </div>

    <pre class="snippet" id="snippet"></pre>
  </aside>

  <main class="stage-wrap" id="stage-wrap" style="background:#F6BE00;color:#111111">
    <div class="stage-bar">
      <div class="pill">
        <span id="mode-pill">Ready</span>
        <span style="opacity:.35">|</span>
        <button id="view-poster" class="active">Poster View</button>
        <button id="view-solo">Portrait Only</button>
      </div>
      <div class="pill" id="live-link">
        <a href="http://localhost:8000/heroes.html" target="_blank" style="color:inherit;text-decoration:none">Open /heroes.html ↗</a>
      </div>
    </div>

    <div class="stage" id="stage">
      <div class="empty-state" id="empty-state">
        <h2>Drop a portrait</h2>
        <p>Drag any photo or drawing onto the left panel to tune cutout, framing, tones, and colors live.</p>
      </div>
      <div class="art-box" id="art-box" style="display:none">
        <div id="svg-host"></div>
        <img id="orig-img" class="orig-preview" alt="Original reference">
      </div>
      <div class="poster-copy" id="poster-copy" style="display:none">
        <div class="poster-num" id="poster-num" style="color:#183BE0">01</div>
        <h2 class="poster-name" id="poster-name">David Deutsch</h2>
        <p class="poster-body">Live poster preview — drag sliders on the left to dial in the cutout, eyes, midtones, and warmth until it feels right, then hit Save SVG to Website.</p>
      </div>
    </div>
  </main>
</div>
<div class="toast" id="toast"></div>

<script>
const PALETTES = __PALETTES_JSON__;
let currentImgId = null;
let currentSvg = "";
let currentTextInk = "#111111";
let currentAccent = "#183BE0";
let renderTimer = null;
let inflight = 0;

const $ = id => document.getElementById(id);
const toast = msg => {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 2600);
};

const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "hero";

function updateSnippet() {
  const name = $("hero-name").value.trim() || "Hero Name";
  const slug = $("hero-slug").value.trim() || slugify(name);
  const bg = $("c-bg").value.toUpperCase();
  $("poster-name").textContent = name;
  $("snippet").textContent = `<section class="hero-card hero-chapter" data-hero="${slug}" data-side="left" style="--h-bg:${bg};--h-ink:${currentTextInk};--h-acc:${currentAccent};z-index:4">\n  <span class="hero-bg-num" aria-hidden="true">03</span>\n  <div class="hero-stage">\n    <div class="hero-figure"><img class="hero-art" src="/assets/img/heroes/${slug}.svg" width="500" height="500" alt="${name}"></div>\n    <div class="hero-copy">\n      <div class="hero-num-tag">03</div>\n      <h2 class="hero-name">${name}</h2>\n      <div class="hero-prose"><p>Write here...</p></div>\n    </div>\n  </div>\n</section>`;
}

function applyColorsLive() {
  const bg = $("c-bg").value;
  const r = parseInt(bg.slice(1,3), 16), g = parseInt(bg.slice(3,5), 16), b = parseInt(bg.slice(5,7), 16);
  const lum = (0.299*r + 0.587*g + 0.114*b) / 255;
  currentTextInk = lum > 0.58 ? "#111111" : "#FFFDF6";
  $("stage-wrap").style.background = bg;
  $("stage-wrap").style.color = currentTextInk;
  $("poster-num").style.color = currentAccent;

  const host = $("svg-host");
  const setLayer = (name, col) => {
    const p = host.querySelector(`[data-layer="${name}"]`);
    if (p) p.setAttribute("fill", col);
  };
  setLayer("paper", $("c-paper").value);
  setLayer("lmid", $("c-lmid").value);
  setLayer("mid", $("c-mid").value);
  setLayer("ink", $("c-ink").value);
  const dot = host.querySelector("pattern circle");
  if (dot) {
    dot.setAttribute("fill", $("c-dot").value);
    dot.setAttribute("opacity", $("c-dots").checked ? $("s-dotop").value : "0");
  }
  if (currentSvg) currentSvg = host.innerHTML;
  updateSnippet();
}

function selectPalette(key) {
  const p = PALETTES[key];
  if (!p) return;
  $("c-bg").value = p.bg;
  $("c-paper").value = p.paper;
  $("c-lmid").value = p.lmid;
  $("c-mid").value = p.mid;
  $("c-ink").value = p.ink;
  $("c-dot").value = p.dot;
  currentAccent = p.accent;
  document.querySelectorAll(".pal-btn").forEach(b => b.classList.toggle("active", b.dataset.key === key));
  applyColorsLive();
}

const palBox = $("palettes");
Object.entries(PALETTES).forEach(([k, p]) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "pal-btn" + (k === "marigold" ? " active" : "");
  b.dataset.key = k;
  b.innerHTML = `<span class="sw" style="background:${p.bg}"></span>${k}`;
  b.addEventListener("click", () => selectPalette(k));
  palBox.appendChild(b);
});

function gatherParams() {
  return {
    img_id: currentImgId,
    mode: $("s-mode").value,
    slug: $("hero-slug").value.trim() || "hero",
    label: $("hero-name").value.trim() || "Hero",
    expand: parseInt($("s-expand").value, 10),
    zoom: parseFloat($("s-zoom").value),
    shift_y: parseInt($("s-shifty").value, 10),
    medallion_y: parseInt($("s-med").value, 10),
    medallion_r: parseInt($("s-medr").value, 10),
    t_ink: parseFloat($("s-ink").value),
    t_mid: parseFloat($("s-mid").value),
    t_lmid: parseFloat($("s-lmid").value),
    equalize: parseFloat($("s-eq").value),
    detail: parseFloat($("s-detail").value),
    smooth: parseFloat($("s-smooth").value),
    gamma: parseFloat($("s-gamma").value),
    simplify: parseFloat($("s-simplify").value),
    dots: $("c-dots").checked,
    dot_opacity: parseFloat($("s-dotop").value),
    paper: $("c-paper").value,
    lmid: $("c-lmid").value,
    mid: $("c-mid").value,
    ink: $("c-ink").value,
    dot: $("c-dot").value,
  };
}

async function requestRender() {
  if (!currentImgId) return;
  const ticket = ++inflight;
  $("mode-pill").textContent = "Rendering…";
  try {
    const res = await fetch("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(gatherParams()),
    });
    const data = await res.json();
    if (ticket !== inflight) return;
    if (data.error) throw new Error(data.error);
    currentSvg = data.svg;
    $("svg-host").innerHTML = data.svg;
    $("empty-state").style.display = "none";
    $("art-box").style.display = "flex";
    $("poster-copy").style.display = "block";
    $("btn-save").disabled = false;
    $("btn-download").disabled = false;
    $("size-badge").textContent = `${(data.bytes / 1024).toFixed(1)} KB`;
    $("mode-pill").textContent = `${data.mode} · ${data.ms}ms`;
    applyColorsLive();
  } catch (err) {
    $("mode-pill").textContent = "Error";
    toast(err.message);
  }
}

function scheduleRender(delay = 40) {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(requestRender, delay);
}

async function uploadFile(file) {
  if (!file) return;
  $("mode-pill").textContent = "Segmenting…";
  const base = file.name.replace(/\.[^.]+$/, "");
  if (base && !$("hero-name").dataset.edited) {
    const pretty = base.replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
    $("hero-name").value = pretty;
    $("hero-slug").value = slugify(pretty);
  }
  const url = URL.createObjectURL(file);
  $("orig-img").src = url;
  const buf = await file.arrayBuffer();
  const b64 = btoa(new Uint8Array(buf).reduce((d, b) => d + String.fromCharCode(b), ""));
  const res = await fetch("/api/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: b64, name: file.name }),
  });
  const data = await res.json();
  if (data.error) { toast(data.error); return; }
  currentImgId = data.img_id;
  updateSnippet();
  requestRender();
}

const dz = $("dropzone");
$("file-input").addEventListener("change", e => uploadFile(e.target.files[0]));
["dragenter", "dragover"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add("dragover"); }));
["dragleave", "drop"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove("dragover"); }));
dz.addEventListener("drop", e => uploadFile(e.dataTransfer.files[0]));
document.body.addEventListener("dragover", e => e.preventDefault());
document.body.addEventListener("drop", e => { e.preventDefault(); if (e.dataTransfer.files[0]) uploadFile(e.dataTransfer.files[0]); });

const sliderMap = [
  ["s-expand", "v-expand", v => `${v > 0 ? "+" : ""}${v}px`],
  ["s-zoom", "v-zoom", v => `${parseFloat(v).toFixed(2)}x`],
  ["s-shifty", "v-shifty", v => `${v > 0 ? "+" : ""}${v}px`],
  ["s-med", "v-med", v => v >= 495 ? "Off" : v],
  ["s-medr", "v-medr", v => v],
  ["s-ink", "v-ink", v => v],
  ["s-mid", "v-mid", v => v],
  ["s-lmid", "v-lmid", v => v],
  ["s-eq", "v-eq", v => v],
  ["s-detail", "v-detail", v => v == 0 ? "Off" : v],
  ["s-smooth", "v-smooth", v => v],
  ["s-gamma", "v-gamma", v => v],
  ["s-simplify", "v-simplify", v => v],
  ["s-dotop", "v-dotop", v => v],
];
sliderMap.forEach(([sid, vid, fmt]) => {
  $(sid).addEventListener("input", e => {
    $(vid).textContent = fmt(e.target.value);
    if (sid === "s-dotop") { applyColorsLive(); return; }
    scheduleRender(40);
  });
});

["c-bg", "c-paper", "c-lmid", "c-mid", "c-ink", "c-dot"].forEach(id => {
  $(id).addEventListener("input", applyColorsLive);
});
$("c-dots").addEventListener("change", () => { applyColorsLive(); scheduleRender(30); });
$("c-orig").addEventListener("change", e => $("orig-img").classList.toggle("show", e.target.checked));
$("s-mode").addEventListener("change", () => scheduleRender(10));

$("hero-name").addEventListener("input", e => {
  e.target.dataset.edited = "1";
  $("hero-slug").value = slugify(e.target.value);
  updateSnippet();
});
$("hero-slug").addEventListener("input", updateSnippet);

$("view-poster").addEventListener("click", () => {
  $("stage").classList.remove("solo");
  $("view-poster").classList.add("active");
  $("view-solo").classList.remove("active");
});
$("view-solo").addEventListener("click", () => {
  $("stage").classList.add("solo");
  $("view-solo").classList.add("active");
  $("view-poster").classList.remove("active");
});

$("btn-save").addEventListener("click", async () => {
  if (!currentImgId) return;
  const p = gatherParams();
  const res = await fetch("/api/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(p),
  });
  const data = await res.json();
  if (data.error) { toast("Save failed: " + data.error); return; }
  toast(`Saved img/heroes/${data.slug}.svg (${(data.bytes/1024).toFixed(1)} KB) — refresh /heroes.html!`);
});

$("btn-download").addEventListener("click", () => {
  if (!currentSvg) return;
  const blob = new Blob([currentSvg], { type: "image/svg+xml" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${$("hero-slug").value.trim() || "hero"}.svg`;
  a.click();
});

$("btn-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("snippet").textContent);
    toast("Copied heroes.md block to clipboard");
  } catch {
    toast("Select & copy the snippet below");
  }
});

updateSnippet();
</script>
</body>
</html>
"""


class StudioHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path in ("/", "/index.html"):
            html = HTML_PAGE.replace("__PALETTES_JSON__", json.dumps(PALETTES)).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.end_headers()
            self.wfile.write(html)
            return
        self.send_error(404)

    def do_POST(self):
        import time
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            self._send_json({"error": f"Invalid JSON: {exc}"}, 400)
            return

        if self.path == "/api/upload":
            try:
                img_bytes = base64.b64decode(payload["data"])
                img_id = hashlib.sha1(img_bytes).hexdigest()[:12]
                IMG_STORE[img_id] = img_bytes
                self._send_json({"img_id": img_id})
            except Exception as exc:
                self._send_json({"error": str(exc)}, 400)
            return

        if self.path == "/api/render":
            t0 = time.perf_counter()
            try:
                svg, mode = render_svg_from_params(payload)
                ms = int((time.perf_counter() - t0) * 1000)
                self._send_json({"svg": svg, "bytes": len(svg.encode("utf-8")), "mode": mode, "ms": ms})
            except Exception as exc:
                self._send_json({"error": str(exc)}, 400)
            return

        if self.path == "/api/save":
            try:
                svg, _ = render_svg_from_params(payload)
                clean_svg = re.sub(r'\s+data-layer="[^"]+"', "", svg)
                slug = re.sub(r"[^a-z0-9_-]", "", (payload.get("slug") or "hero").lower()) or "hero"
                os.makedirs(OUT_DIR, exist_ok=True)
                target = os.path.join(OUT_DIR, f"{slug}.svg")
                with open(target, "w", encoding="utf-8") as f:
                    f.write(clean_svg)
                self._send_json({"slug": slug, "path": target, "bytes": len(clean_svg.encode("utf-8"))})
            except Exception as exc:
                self._send_json({"error": str(exc)}, 400)
            return

        self.send_error(404)


class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    p = argparse.ArgumentParser(description="Run Hero Portrait Studio local Mac tool.")
    p.add_argument("--port", type=int, default=8765, help="Local port (default 8765)")
    p.add_argument("--open", action="store_true", help="Open automatically in default browser")
    args = p.parse_args()

    port = args.port
    server = None
    for candidate in range(port, port + 15):
        try:
            server = ReusableTCPServer(("127.0.0.1", candidate), StudioHandler)
            port = candidate
            break
        except OSError:
            continue
    if server is None:
        print("Could not bind a local port.", file=sys.stderr)
        sys.exit(1)

    url = f"http://127.0.0.1:{port}"
    print(f"Hero Portrait Studio running at {url}")
    sys.stdout.flush()
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped Hero Portrait Studio.")


if __name__ == "__main__":
    main()
