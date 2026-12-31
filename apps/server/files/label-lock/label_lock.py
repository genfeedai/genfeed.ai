#!/usr/bin/env python3
"""Label lock: put real label artwork on a generated product clip, sharp and locked to the surface.

Video models redraw small text on every frame, so a label in the source image comes out smeared.
Here the source image shows the product wearing a known tracking marker instead of the label
(two flat grey tones in random blobs). The generated clip is tracked against that marker, and the
label is rendered at the tracked pose on every frame, lit by the clip's own shading.

  can  geometry (axis, radius, top/bottom arcs) is refitted from the silhouette every frame, so
       it cannot drift. Frame 0 searches camera distance and label angle against the marker; then
       the spin is tracked by optical flow and re-locked to the marker every frame.
  box  the marker face is found on frame 0 with SIFT and a homography, then tracked by flow and
       re-locked by ECC. When the face turns edge-on the lock fails first: the quad then comes
       from the marker's textured strip next to the silhouette, and the label fades out as the
       strip closes.

The output runs at --out-fps (default 30). Between source frames the background comes from
bidirectional optical flow and the label is rendered at the interpolated pose, so it stays sharp.

Requirements on the inputs: the marker and the scene around the product are neutral grey (colour
inside the product is treated as an occluder such as a hand), the marker image is the texture
that was printed on the product, and the label covers the same area as the marker (the can's
whole side, or the box face).

Usage:
  label_lock.py --video IN.mp4 --label LABEL.png --marker MARKER.png --shape can|box --out OUT.mp4
  label_lock.py --self-test
On success prints one JSON line of tracking stats. Exit code 2 means the clip cannot be used
(the reason is on stderr).
"""

import argparse
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import cv2
import numpy as np

SS = 2  # supersampling of the label lookup, for anti-aliased edges
MAX_FRAMES = 300
MAX_SIDE = 1920
MIN_MASK_PX = 400
BLEED = 0.008  # label height painted past the can's top and bottom edge
EDGE_ON_PX = 120  # a box face narrower than this is checked against its textured strip
FADE_PX = (6.0, 12.0)  # strip width where the label fades from none to full


class ClipError(Exception):
    """The clip cannot be composited (no marker, no product): reported with exit code 2."""


# ---------------------------------------------------------------- input / output


def read_video(path):
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise ClipError("cannot read the video")
    fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    frames = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if len(frames) >= MAX_FRAMES:
            raise ClipError(f"video has more than {MAX_FRAMES} frames")
        frames.append(frame)
    if len(frames) < 2:
        raise ClipError("video has fewer than 2 frames")
    if max(frames[0].shape[:2]) > MAX_SIDE:
        raise ClipError(f"video is larger than {MAX_SIDE} px")
    return frames, float(fps)


def read_image(path, what):
    img = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ClipError(f"cannot read the {what} image")
    if img.ndim == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    if img.shape[2] == 4:  # flatten transparency onto white label stock
        a = img[..., 3:].astype(np.float32) / 255
        img = (img[..., :3].astype(np.float32) * a + 255 * (1 - a)).astype(np.uint8)
    return img


class Encoder:
    """H.264 yuv420p through an ffmpeg pipe; keeps the source clip's audio if it has any."""

    def __init__(self, out, size, fps, audio_src, ffmpeg="ffmpeg"):
        w, h = size
        cmd = [ffmpeg, "-y", "-loglevel", "error",
               "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}", "-r", f"{fps:g}", "-i", "-"]
        if audio_src:
            cmd += ["-i", str(audio_src), "-map", "0:v:0", "-map", "1:a:0?", "-c:a", "aac", "-shortest"]
        cmd += ["-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
                "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-movflags", "+faststart", str(out)]
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    def write(self, frame):
        self.proc.stdin.write(np.ascontiguousarray(frame).tobytes())

    def close(self):
        self.proc.stdin.close()
        err = self.proc.stderr.read().decode(errors="replace")
        if self.proc.wait() != 0:
            raise RuntimeError(f"ffmpeg failed: {err[-800:]}")


# ---------------------------------------------------------------- segmentation and shading


def chroma(frame):
    """Colour distance from the frame's own median a/b: a generator may tint the whole frame."""
    lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB).astype(np.float32)
    return np.hypot(lab[..., 1] - np.median(lab[..., 1]), lab[..., 2] - np.median(lab[..., 2]))


def product_mask(frame, thr=6.0, chroma_thr=8.0):
    """Product = hull of the marker texture, pulled in to the silhouette by GrabCut.
    Occluder = coloured pixels near it (product, marker and backdrop are neutral grey)."""
    sat = (chroma(frame) > chroma_thr).astype(np.uint8)
    sat = cv2.morphologyEx(sat, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    sat = cv2.morphologyEx(sat, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    occ = cv2.dilate(sat, np.ones((9, 9), np.uint8)) > 0
    g = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY).astype(np.float32)
    e = cv2.GaussianBlur(np.abs(g - cv2.GaussianBlur(g, (0, 0), 3)), (0, 0), 4)
    m = ((e > thr) & ~(cv2.dilate(occ.astype(np.uint8), np.ones((15, 15), np.uint8)) > 0)).astype(np.uint8)
    # A lone edge behind the product (a horizon, a table edge) is a thin strip in this map, and
    # it would stretch the hull across the frame. Marker texture is far wider than that.
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
    n, lab, st, _ = cv2.connectedComponentsWithStats(m)
    empty = np.zeros(m.shape, bool)
    if n < 2:
        return empty, empty
    big = st[1:, cv2.CC_STAT_AREA].max()
    keep = np.isin(lab, [i for i in range(1, n) if st[i, cv2.CC_STAT_AREA] > 0.02 * big])
    hull = np.zeros_like(m)
    cv2.fillConvexPoly(hull, cv2.convexHull(cv2.findNonZero(keep.astype(np.uint8))), 1)
    near_hull = cv2.dilate(hull, np.ones((31, 31), np.uint8)) > 0
    gc = np.full(hull.shape, cv2.GC_PR_BGD, np.uint8)
    gc[~near_hull] = cv2.GC_BGD
    gc[hull > 0] = cv2.GC_PR_FGD
    gc[(cv2.erode(hull, np.ones((25, 25), np.uint8)) > 0) & ~occ] = cv2.GC_FGD
    gc[occ] = cv2.GC_BGD
    # The product cannot extend past the hull of its own texture, or GrabCut leaks into the
    # contact shadow. The hull comes from blurred edge energy and overshoots by a few px.
    inner = cv2.erode(hull, np.ones((7, 7), np.uint8)) > 0
    prod = (grabcut_foreground(frame, gc) & inner).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(prod)
    prod = lab == 1 + np.argmax(st[1:, cv2.CC_STAT_AREA]) if n > 1 else prod > 0
    return prod, occ & near_hull


def grabcut_foreground(frame, gc):
    """GrabCut on the box around the undecided pixels only: the rest of the frame is known
    background, and the cost grows with the pixels GrabCut sees. Full resolution: the cylinder
    fit reads the silhouette edge, and a downscaled matte moves it enough to lose the marker."""
    ys, xs = np.nonzero(gc != cv2.GC_BGD)
    if ys.size == 0:
        return np.zeros(gc.shape, bool)
    pad = 8
    y0, y1 = max(0, ys.min() - pad), min(gc.shape[0], ys.max() + pad + 1)
    x0, x1 = max(0, xs.min() - pad), min(gc.shape[1], xs.max() + pad + 1)
    labels = gc[y0:y1, x0:x1].copy()
    try:
        cv2.grabCut(np.ascontiguousarray(frame[y0:y1, x0:x1]), labels, None, np.zeros((1, 65)), np.zeros((1, 65)), 3, cv2.GC_INIT_WITH_MASK)
    except cv2.error:
        pass  # degenerate model (no background left): keep the hull labels
    out = np.zeros(gc.shape, bool)
    out[y0:y1, x0:x1] = (labels == cv2.GC_FGD) | (labels == cv2.GC_PR_FGD)
    return out


def shading_from_tones(frame, body, blob_px=45):
    """The marker has two flat tones, so the local maximum over a window wider than one blob is
    the light tone times the shading. Holds where the generator invented the pattern."""
    b = body.astype(np.uint8)
    img = frame.astype(np.float32) * b[..., None]
    env = cv2.dilate(img, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (blob_px, blob_px)))
    t = b.astype(np.float32)
    num = cv2.GaussianBlur(env * t[..., None], (0, 0), 12)
    den = cv2.GaussianBlur(t, (0, 0), 12)
    return num / np.maximum(den, 1e-4)[..., None]


def occluder_alpha(frame, region):
    """Soft matte of coloured pixels (a hand) over the label, with its real edge."""
    c = cv2.GaussianBlur(chroma(frame), (0, 0), 1.0)
    hard = cv2.morphologyEx((c > 8).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    hard = cv2.morphologyEx(hard, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    if not hard.any():
        return np.zeros(frame.shape[:2], np.float32)
    flood = hard.copy()  # fill holes: nails and skin highlights are nearly grey
    cv2.floodFill(flood, np.zeros((hard.shape[0] + 2, hard.shape[1] + 2), np.uint8), (0, 0), 1)
    hard = hard | (1 - flood)
    soft = np.clip((c - 4.0) / 8.0, 0, 1)
    core = cv2.erode(hard, np.ones((5, 5), np.uint8)).astype(np.float32)
    near = cv2.dilate(hard, np.ones((5, 5), np.uint8)) > 0
    return np.maximum(core, soft * near) * region


def soft_clip(x, knee=228.0):
    head = 255.0 - knee
    return np.where(x > knee, knee + head * (1 - np.exp(-(x - knee) / head)), x)


def highpass(gray):
    g = gray.astype(np.float32)
    return g - cv2.GaussianBlur(g, (0, 0), 6)


def ncc(a, b, m):
    a, b = a[m], b[m]
    if a.size < 50:
        return 0.0
    a = a - a.mean()
    b = b - b.mean()
    return float((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + 1e-6))


def erode(mask, k):
    return cv2.erode(mask.astype(np.uint8), np.ones((k, k), np.uint8)) > 0


# ---------------------------------------------------------------- cylinder


class CylinderFit:
    """Axis centre, radius and top/bottom arcs of an upright cylinder, from its mask."""

    def __init__(self):
        self.width_ref = None
        self.prev = None
        self.arcs = None
        self.bias = None

    def correct(self, measured, refined):
        """Carry frame 0's marker-refined outline to every later silhouette fit."""
        self.bias = {k: refined[k] - measured[k] for k in ("r", "top", "bot")}
        self.arcs = [refined["top"], refined["bot"]]

    def fit(self, mask):
        ys, _ = np.nonzero(mask)
        y0, y1 = ys.min(), ys.max()
        lefts, rights = [], []
        for y in range(int(y0 + 0.15 * (y1 - y0)), int(y1 - 0.15 * (y1 - y0)), 2):
            row = np.nonzero(mask[y])[0]
            if row.size:
                lefts.append(row.min())
                rights.append(row.max())
        if not lefts:
            return None
        # Light marker blobs on the outline can go to the backdrop, never the other way round: the
        # true side is near the outermost rows, not at the median one.
        left, right = float(np.percentile(lefts, 15)), float(np.percentile(rights, 85)) + 1
        width = right - left
        if self.width_ref is None:
            self.width_ref = width
        elif abs(width - self.width_ref) > 0.02 * self.width_ref and self.prev is not None:
            # One silhouette edge is hidden (a hand over the limb): keep the edge that moved less.
            pl, pr = self.prev
            if abs(left - pl) > abs(right - pr):
                left = right - self.width_ref
            else:
                right = left + self.width_ref
        else:
            self.width_ref = 0.9 * self.width_ref + 0.1 * width
        self.prev = (left, right)
        cx, r = (left + right) / 2, (right - left) / 2
        cols = np.arange(int(left + 0.05 * width), int(right - 0.05 * width))
        if cols.size < 8:
            return None
        c = np.sqrt(np.clip(1 - ((cols + 0.5 - cx) / r) ** 2, 0, 1))
        tops, bots, ok = np.zeros(cols.size), np.zeros(cols.size), np.zeros(cols.size, bool)
        for i, x in enumerate(cols):
            col = np.nonzero(mask[:, x])[0]
            if col.size:
                tops[i], bots[i], ok[i] = col.min(), col.max() + 1, True
        arcs = []
        for vals in (tops, bots):  # y = a + b*sqrt(1 - s^2), refitted without outliers
            sel = ok.copy()
            for _ in range(3):
                coef, *_ = np.linalg.lstsq(np.stack([np.ones(sel.sum()), c[sel]], 1), vals[sel], rcond=None)
                resid = np.abs(vals - (coef[0] + coef[1] * c))
                sel = ok & (resid < max(2.0, np.percentile(resid[ok], 70)))
            arcs.append(coef)
        if self.bias is not None:
            r += self.bias["r"]
            arcs = [arcs[0] + self.bias["top"], arcs[1] + self.bias["bot"]]
        # The arcs of a rigid can move slowly: a jump means something crosses the outline.
        if self.arcs is not None:
            for i in range(2):
                if np.abs(arcs[i] - self.arcs[i]).max() > 0.012 * width:
                    arcs[i] = self.arcs[i]
        self.arcs = arcs
        return {"cx": cx, "r": r, "top": arcs[0], "bot": arcs[1]}


def surface_angle(s, dist):
    """Angle on the cylinder for silhouette-normalised x, seen in perspective from `dist` radii."""
    th_edge = np.arccos(1.0 / dist)
    th = np.linspace(-th_edge, th_edge, 4097)
    st = np.sin(th) * np.sqrt(dist * dist - 1) / (dist - np.cos(th))
    return np.interp(np.clip(s, -1, 1), st, th)


def cyl_uv(geom, u0, xs, ys, dist):
    s = np.clip((xs - geom["cx"]) / geom["r"], -1, 1)
    c = np.sqrt(1 - s * s)
    top = geom["top"][0] + geom["top"][1] * c
    bot = geom["bot"][0] + geom["bot"][1] * c
    u = (u0 + surface_angle(s, dist) / (2 * np.pi)) % 1.0
    v = (bot - ys) / np.maximum(bot - top, 1e-3)
    return u, v


def cyl_spin_from_flow(g0, g1, flow, mask0, mask1, dist):
    h, w = mask0.shape
    ys, xs = np.nonzero(erode(mask0, 7))
    s0 = (xs + 0.5 - g0["cx"]) / g0["r"]
    keep = np.abs(s0) < 0.85
    xs, ys, s0 = xs[keep], ys[keep], s0[keep]
    x1, y1 = xs + flow[ys, xs, 0], ys + flow[ys, xs, 1]
    inside = (x1 >= 0) & (x1 < w) & (y1 >= 0) & (y1 < h)
    inside &= mask1[y1.astype(int).clip(0, h - 1), x1.astype(int).clip(0, w - 1)]
    s1 = (x1 + 0.5 - g1["cx"]) / g1["r"]
    inside &= np.abs(s1) < 0.95
    if inside.sum() < 200:
        return 0.0
    return float(np.median((surface_angle(s1[inside], dist) - surface_angle(s0[inside], dist)) / (2 * np.pi)))


class CylSamples:
    """Surface samples of one frame, for scoring label angles against the marker."""

    def __init__(self, geom, gray, mask, dist):
        ys, xs = np.nonzero(erode(mask, 9))
        keep = np.abs((xs + 0.5 - geom["cx"]) / geom["r"]) < 0.8
        ys, xs = ys[keep], xs[keep]
        self.n = len(xs)
        self.u_base, v = cyl_uv(geom, 0.0, xs + 0.5, ys + 0.5, dist)
        t = highpass(gray)[ys, xs]
        self.target = t - t.mean()
        self.cols = 1024
        self.rows = max(-(-self.n // self.cols), 1)
        self.v = v

    def grid(self, a):  # remap needs < 32767 per side: lay the samples out as a 2-D block
        g = np.zeros(self.rows * self.cols, np.float32)
        g[:self.n] = a
        return g.reshape(self.rows, self.cols)

    def scores(self, hp_marker, offsets):
        if self.n < 50:
            return np.full(len(offsets), -1.0)
        mh, mw = hp_marker.shape
        my = self.grid((1 - self.v) * mh - 0.5)
        a = self.target
        out = []
        for d in offsets:
            mx = self.grid(((self.u_base + d) % 1.0) * mw - 0.5)
            b = cv2.remap(hp_marker, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP).ravel()[:self.n]
            b = b - b.mean()
            out.append(float((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + 1e-6)))
        return np.array(out)


def cyl_lock(geom, u0, gray, mask, hp_marker, dist):
    smp = CylSamples(geom, gray, mask, dist)
    best_u, best = u0, -2.0
    for step, span in ((0.0008, 0.012), (0.0001, 0.0009)):
        offs = best_u + np.arange(-span, span + 1e-9, step)
        sc = smp.scores(hp_marker, offs)
        i = int(np.argmax(sc))
        if sc[i] > best:
            best_u, best = float(offs[i]), float(sc[i])
    return best_u % 1.0, best


def cyl_init(geom, gray, mask, hp_marker):
    """Grid search of camera distance (can radii) and label angle on the first frame."""
    table = []
    for dist in (2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 12, 14, 17, 20, 30):
        smp = CylSamples(geom, gray, mask, dist)
        coarse = np.arange(0, 1, 0.002)
        u = coarse[int(np.argmax(smp.scores(hp_marker, coarse)))]
        fine = np.arange(u - 0.003, u + 0.003, 0.0001)
        sf = smp.scores(hp_marker, fine)
        table.append((dist, float(fine[int(np.argmax(sf))] % 1.0), float(sf.max())))
    i = int(np.argmax([t[2] for t in table]))
    best = table[i]
    if 0 < i < len(table) - 1:
        lo, mid, hi = table[i - 1], table[i], table[i + 1]
        for dist in np.linspace(lo[0], hi[0], 9):
            smp = CylSamples(geom, gray, mask, dist)
            fine = np.arange(mid[1] - 0.004, mid[1] + 0.004, 0.0001)
            sf = smp.scores(hp_marker, fine)
            if sf.max() > best[2]:
                best = (float(dist), float(fine[int(np.argmax(sf))] % 1.0), float(sf.max()))
    return best


def marker_at_scale(marker_gray, geom):
    """The marker at the size it has in the clip: the high-pass keeps different detail at another
    scale, so a print-size marker image scores low even at the right pose."""
    mh, mw = marker_gray.shape
    h = round(float(geom["bot"].sum() - geom["top"].sum()))
    if not 0 < h < mh:
        return marker_gray
    return cv2.resize(marker_gray, (max(round(mw * h / mh), 1), h), interpolation=cv2.INTER_AREA)


def cyl_refine(geom, u0, gray, mask, hp_marker, dist):
    """The silhouette can take in a rim or miss a sliver of the side. Move the radius and the
    label's top and bottom arcs to where the marker itself matches best on the first frame."""
    # Each arc as its height at the side and at the centre: nearly independent, so moving one at
    # a time converges, which it does not for an arc's offset and depth.
    def pack(p):
        top, bot = np.array([p[1], p[2] - p[1]]), np.array([p[3], p[4] - p[3]])
        return {"cx": geom["cx"], "r": p[0], "top": top, "bot": bot}

    p = np.array([geom["r"], geom["top"][0], geom["top"].sum(), geom["bot"][0], geom["bot"].sum()], np.float64)
    u0, best = cyl_lock(pack(p), u0, gray, mask, hp_marker, dist)
    offs = np.arange(-0.004, 0.0041, 0.0008)
    for step in np.array([0.1, 0.05, 0.025, 0.0125, 0.006, 0.003]) * geom["r"]:
        for _ in range(4):
            moved = False
            for i in range(p.size):
                for sign in (-1, 1):
                    q = p.copy()
                    q[i] += sign * step * (0.25 if i == 0 else 1)
                    sc = CylSamples(pack(q), gray, mask, dist).scores(hp_marker, u0 + offs)
                    j = int(np.argmax(sc))
                    if sc[j] > best + 1e-4:
                        p, best, u0, moved = q, float(sc[j]), float(u0 + offs[j]), True
            if not moved:
                break
    return pack(p), u0 % 1.0, best


# ---------------------------------------------------------------- box face

UNIT = np.float32([[0, 0], [1, 0], [1, 1], [0, 1]])  # uv corners: q0 (0,0) ... q3 (0,1)


def quad(H):
    return cv2.perspectiveTransform(UNIT[:, None], H).reshape(-1, 2)


def quad_h(q):
    return cv2.getPerspectiveTransform(UNIT, np.float32(q)).astype(np.float64)


def marker_to_uv(marker_gray):
    mh, mw = marker_gray.shape
    return np.array([[1 / mw, 0, 0], [0, -1 / mh, 1], [0, 0, 1]], np.float64)


def plane_region(H, shape):
    poly = np.zeros(shape, np.uint8)
    cv2.fillConvexPoly(poly, quad(H).round().astype(np.int32), 1)
    return poly > 0


def plane_track(H, flow, mask0):
    ys, xs = np.nonzero(plane_region(H, mask0.shape) & erode(mask0, 7))
    if len(xs) < 50:
        return H
    sel = np.linspace(0, len(xs) - 1, min(3000, len(xs))).astype(int)
    xs, ys = xs[sel], ys[sel]
    p0 = np.stack([xs + 0.5, ys + 0.5], 1).astype(np.float32)
    D, _ = cv2.findHomography(p0, p0 + flow[ys, xs], cv2.RANSAC, 1.0)
    return H if D is None else D @ H


def plane_pred(H, marker_gray, shape):
    h, w = shape
    return cv2.warpPerspective(marker_gray, H @ marker_to_uv(marker_gray), (w, h))


def plane_lock(H, gray, marker_gray, mask):
    region = plane_region(H, mask.shape) & erode(mask, 9)
    if region.sum() < 200:
        return H
    warp = np.eye(3, dtype=np.float32)
    try:
        _, warp = cv2.findTransformECC(
            highpass(plane_pred(H, marker_gray, mask.shape)), highpass(gray), warp, cv2.MOTION_HOMOGRAPHY,
            (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 60, 1e-5), region.astype(np.uint8), 5)
    except cv2.error:
        return H
    return warp.astype(np.float64) @ H


def plane_score(H, gray, marker_gray, mask):
    region = plane_region(H, mask.shape) & erode(mask, 9)
    return ncc(highpass(gray), highpass(plane_pred(H, marker_gray, mask.shape)), region)


def box_init(gray, marker_gray, mask, min_inliers):
    sift = cv2.SIFT_create(4000)
    k1, d1 = sift.detectAndCompute(marker_gray.astype(np.uint8), None)
    k2, d2 = sift.detectAndCompute(gray, mask.astype(np.uint8))
    if d1 is None or d2 is None or len(k2) < 2:
        return None, 0
    pairs = cv2.BFMatcher(cv2.NORM_L2).knnMatch(d1, d2, k=2)
    good = [m for m, n in (p for p in pairs if len(p) == 2) if m.distance < 0.8 * n.distance]
    if len(good) < max(12, min_inliers):
        return None, len(good)
    mh, mw = marker_gray.shape
    src = np.float32([k1[m.queryIdx].pt for m in good])
    dst = np.float32([k2[m.trainIdx].pt for m in good])
    uv = np.stack([(src[:, 0] + 0.5) / mw, 1 - (src[:, 1] + 0.5) / mh], 1).astype(np.float32)
    H, inl = cv2.findHomography(uv, dst, cv2.RANSAC, 3.0)
    if H is None or int(inl.sum()) < min_inliers:
        return None, 0 if H is None else int(inl.sum())
    return plane_lock(H, gray, marker_gray, mask), int(inl.sum())


def col_extent(mask, x0, x1):
    """Median top and bottom of the mask over columns [x0, x1)."""
    tops, bots = [], []
    for x in range(max(int(x0), 0), min(int(x1), mask.shape[1])):
        col = np.nonzero(mask[:, x])[0]
        if col.size:
            tops.append(col.min())
            bots.append(col.max() + 1)
    if not tops:
        return None
    return float(np.median(tops)), float(np.median(bots))


def edge_on_quad(gray, mask, q, frac_thr=0.4):
    """A face seen nearly edge-on, measured directly: its outer side is the silhouette and its
    inner side is where the marker texture next to the silhouette ends. Returns (quad, width
    px), or None when the face is wide or not on the silhouette (the lock is trusted then)."""
    a = (q[0, 0] + q[3, 0]) / 2  # u = 0 side
    b = (q[1, 0] + q[2, 0]) / 2  # u = 1 side
    if abs(b - a) > EDGE_ON_PX:
        return None
    ys, xs = np.nonzero(mask)
    sil_l, sil_r = xs.min(), xs.max() + 1
    lo, hi = min(a, b), max(a, b)
    if lo - sil_l < 10:
        flip = False
    elif sil_r - hi < 10:
        flip = True
    else:
        return None
    w = mask.shape[1]
    m = mask[:, ::-1] if flip else mask
    g = gray[:, ::-1] if flip else gray
    g = g.astype(np.float32)
    e = cv2.GaussianBlur(np.abs(g - cv2.GaussianBlur(g, (0, 0), 3)), (0, 0), 2)
    tex = (e > 6) & m
    y_top, y_bot = q[:, 1].min(), q[:, 1].max()
    rows = np.arange(int(y_top + 0.15 * (y_bot - y_top)), int(y_bot - 0.15 * (y_bot - y_top)))
    rows = rows[(rows >= 0) & (rows < m.shape[0])]
    if rows.size < 10:
        return None
    firsts = [np.argmax(m[r]) for r in rows if m[r].any()]
    xo = float(np.median(firsts))
    frac = cv2.GaussianBlur((tex[rows].sum(0) / rows.size).astype(np.float32)[None], (0, 0), 1.0)[0]
    start = next((x for x in range(int(xo), min(int(xo) + 12, w)) if frac[x] > frac_thr), None)
    if start is None:
        xi = xo
    else:
        x = start
        while x < w - 1 and frac[x] > frac_thr:
            x += 1
        xi = x - 1 + (frac[x - 1] - frac_thr) / max(frac[x - 1] - frac[x], 1e-6)
    width = float(xi - xo)
    outer = col_extent(m, xo + 1, xo + 5)
    inner = col_extent(m, max(xi - 4, xo + 1), max(xi - 1, xo + 2))
    if outer is None or inner is None:
        return None
    if flip:
        xo, xi = w - xo, w - xi
    # Same corner order as the tracked quad: outer side keeps its u, bottom keeps its v.
    out = np.zeros((4, 2), np.float32)
    outer_ids, inner_ids = ((0, 3), (1, 2)) if (abs(a - lo) < abs(b - lo)) != flip else ((1, 2), (0, 3))
    for ids, x, (top, bot) in ((outer_ids, xo, outer), (inner_ids, xi, inner)):
        i, j = ids
        lower, upper = (i, j) if q[i, 1] > q[j, 1] else (j, i)
        out[lower] = (x, bot)
        out[upper] = (x, top)
    return out, width


def fade(width):
    return float(np.clip((width - FADE_PX[0]) / (FADE_PX[1] - FADE_PX[0]), 0, 1))


# ---------------------------------------------------------------- tracking


def track(frames, marker_gray, shape):
    """Pose per source frame: ("can", geom, u0) or ("box", quad, weight), or None (no label)."""
    hp_marker = highpass(marker_gray)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    fit = CylinderFit()
    poses, scores = [], []
    info = {"edge_on_frames": 0}
    dist = u0 = geom_prev = H = None
    shading_norm = None
    prev_gray = prev_mask = None
    for t, frame in enumerate(frames):
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        mask, _ = product_mask(frame)
        has_mask = mask.sum() >= MIN_MASK_PX
        if t == 0:
            if not has_mask:
                raise ClipError("no textured product found on the first frame")
            shading_norm = float(np.percentile(shading_from_tones(frame, mask).mean(2)[mask], 90))
        flow = dis.calc(prev_gray, gray, None) if t > 0 else None
        pose = None
        if shape == "can":
            geom = fit.fit(mask) if has_mask else None
            if t == 0:
                if geom is None:
                    raise ClipError("cannot fit a cylinder to the product on the first frame")
                hp_marker = highpass(marker_at_scale(marker_gray, geom))
                dist, u0, score = cyl_init(geom, gray, mask, hp_marker)
                info.update({"cam_dist_radii": dist, "init_score": score})
                if score < 0.25:
                    raise ClipError(f"marker not found on the first frame (score {score:.2f})")
                refined, u0, score = cyl_refine(geom, u0, gray, mask, hp_marker, dist)
                fit.correct(geom, refined)
                geom = refined
            elif geom is not None and geom_prev is not None:
                u0 -= cyl_spin_from_flow(geom_prev, geom, flow, prev_mask, mask, dist)
                u0, score = cyl_lock(geom, u0, gray, mask, hp_marker, dist)
            else:
                score = 0.0
            if geom is not None:
                pose = ("can", geom, u0)
                geom_prev = geom
            scores.append(score)
        else:
            weight = 1.0
            if H is not None and has_mask:
                H = plane_lock(plane_track(H, flow, prev_mask), gray, marker_gray, mask)
            elif H is None and has_mask:  # first frame, or face lost: look for the marker again
                H, inliers = box_init(gray, marker_gray, mask, 40 if t else 20)
                if H is not None and plane_score(H, gray, marker_gray, mask) < (0.6 if t else 0.4):
                    H = None
                if t == 0:
                    info["sift_inliers"] = inliers
            score = plane_score(H, gray, marker_gray, mask) if H is not None else 0.0
            if H is not None:
                q = quad(H)
                edge = edge_on_quad(gray, mask, q)
                if edge is not None:
                    qe, width = edge
                    off = max(abs((q[0, 0] + q[3, 0]) - (qe[0, 0] + qe[3, 0])),
                              abs((q[1, 0] + q[2, 0]) - (qe[1, 0] + qe[2, 0]))) / 2
                    if score < 0.35 or off > 5:
                        q = qe
                        H = quad_h(qe)
                        info["edge_on_frames"] += 1
                    weight = fade(width)
                pose = ("box", q.astype(np.float32), weight)
                if weight == 0:
                    H = None  # gone edge-on: re-acquire if the face turns back
            scores.append(score)
        poses.append(pose)
        prev_gray, prev_mask = gray, mask
    if shape == "box" and poses[0] is None:
        raise ClipError("marker not found on the first frame")
    info["score_median"] = float(np.median(scores))
    info["score_min"] = float(np.min(scores))
    info["labelled_frames"] = sum(1 for p in poses if p is not None and (p[0] == "can" or p[2] > 0))
    return poses, {"dist": dist, "shading_norm": shading_norm}, info


# ---------------------------------------------------------------- render


def label_mips(label):
    mips = [label.astype(np.float32)]
    while min(mips[-1].shape[:2]) > 64:
        mips.append(cv2.pyrDown(mips[-1]))
    return mips


def sample_label(mips, u, v, wrap, footprint):
    level = int(np.clip(np.floor(np.log2(max(footprint, 1.0))), 0, len(mips) - 1))
    img = mips[level]
    lh, lw = img.shape[:2]
    return cv2.remap(img, (u * lw - 0.5).astype(np.float32), ((1 - v) * lh - 0.5).astype(np.float32),
                     cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP if wrap else cv2.BORDER_REPLICATE)


def render(frame, pose, mips, lw, ctx):
    """Composite the label at a rigid pose. Coverage comes from the fitted geometry, rendered at
    SS x inside the pose's bounding box, so the outline is smooth and anti-aliased."""
    if pose is None:
        return frame
    h, w = frame.shape[:2]
    if pose[0] == "can":
        _, geom, u0 = pose
        weight = 1.0
        x0, x1 = geom["cx"] - geom["r"], geom["cx"] + geom["r"]
        y0 = min(geom["top"][0], geom["top"][0] + geom["top"][1])
        y1 = max(geom["bot"][0], geom["bot"][0] + geom["bot"][1])
        y0, y1 = y0 - BLEED * (y1 - y0), y1 + BLEED * (y1 - y0)
    else:
        _, q, weight = pose
        if weight <= 0 or abs(cv2.contourArea(q)) < 4:
            return frame
        (x0, y0), (x1, y1) = q.min(0), q.max(0)
    X0, Y0 = max(int(np.floor(x0)) - 3, 0), max(int(np.floor(y0)) - 3, 0)
    X1, Y1 = min(int(np.ceil(x1)) + 3, w), min(int(np.ceil(y1)) + 3, h)
    if X1 - X0 < 2 or Y1 - Y0 < 2:
        return frame
    cw, ch = X1 - X0, Y1 - Y0
    xs2 = (X0 + (np.arange(cw * SS, dtype=np.float32) + 0.5) / SS)[None].repeat(ch * SS, 0)
    ys2 = (Y0 + (np.arange(ch * SS, dtype=np.float32) + 0.5) / SS)[:, None].repeat(cw * SS, 1)
    if pose[0] == "can":
        u, v = cyl_uv(geom, u0, xs2, ys2, ctx["dist"])
        # A hair of bleed over the rims, as on a printed label, so no marker shows along them.
        cov = (np.abs((xs2 - geom["cx"]) / geom["r"]) <= 1) & (v >= -BLEED) & (v <= 1 + BLEED)
        v = v.clip(0, 1)
        footprint = lw / (2 * np.pi * geom["r"] * SS)
        wrap = True
    else:
        Hi = np.linalg.inv(quad_h(q))
        den = Hi[2, 0] * xs2 + Hi[2, 1] * ys2 + Hi[2, 2]
        u = np.nan_to_num((Hi[0, 0] * xs2 + Hi[0, 1] * ys2 + Hi[0, 2]) / den, nan=-1, posinf=-1, neginf=-1).clip(-4, 5)
        v = np.nan_to_num((Hi[1, 0] * xs2 + Hi[1, 1] * ys2 + Hi[1, 2]) / den, nan=-1, posinf=-1, neginf=-1).clip(-4, 5)
        cov = (u >= 0) & (u <= 1) & (v >= 0) & (v <= 1)
        footprint = lw / max(float(np.linalg.norm(q[1] - q[0])) * SS, 1)
        wrap = False
    cov = cov.astype(np.float32)
    lab = sample_label(mips, u, v, wrap, footprint)
    lab = cv2.resize(lab * cov[..., None], (cw, ch), interpolation=cv2.INTER_AREA)
    geo_c = cv2.resize(cov, (cw, ch), interpolation=cv2.INTER_AREA)
    lab = lab / np.maximum(geo_c, 1e-4)[..., None]
    geo = np.zeros((h, w), np.float32)
    geo[Y0:Y1, X0:X1] = geo_c
    occ = occluder_alpha(frame, geo > 0)
    body = (geo > 0.999) & (occ < 0.5)
    P = 64  # the shading envelope reaches about 60 px
    SX0, SY0, SX1, SY1 = max(X0 - P, 0), max(Y0 - P, 0), min(X1 + P, w), min(Y1 + P, h)
    shading = shading_from_tones(frame[SY0:SY1, SX0:SX1], body[SY0:SY1, SX0:SX1])
    shading = shading[Y0 - SY0:Y1 - SY0, X0 - SX0:X1 - SX0] / ctx["shading_norm"]
    alpha = (geo_c * (1 - occ[Y0:Y1, X0:X1]) * weight)[..., None]
    lit = soft_clip(lab * shading)
    out = frame.copy()
    crop = frame[Y0:Y1, X0:X1].astype(np.float32)
    out[Y0:Y1, X0:X1] = np.clip(crop * (1 - alpha) + lit * alpha, 0, 255).astype(np.uint8)
    return out


def interp_frame(f0, f1, flow01, flow10, a):
    """Frame at phase a between f0 and f1 from bidirectional flow, blended by phase."""
    h, w = f0.shape[:2]
    gy, gx = np.mgrid[0:h, 0:w].astype(np.float32)
    ft0 = -(1 - a) * a * flow01 + a * a * flow10
    ft1 = (1 - a) * (1 - a) * flow01 - a * (1 - a) * flow10
    w0 = cv2.remap(f0, gx + ft0[..., 0], gy + ft0[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    w1 = cv2.remap(f1, gx + ft1[..., 0], gy + ft1[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return np.clip((1 - a) * w0.astype(np.float32) + a * w1.astype(np.float32), 0, 255).astype(np.uint8)


def interp_pose(p0, p1, a):
    if p0 is None or p1 is None:
        p, k = (p1, a) if p0 is None else (p0, 1 - a)
        if p is None or p[0] == "can":
            return p if k >= 0.5 else None
        return ("box", p[1], p[2] * k)
    if p0[0] == "can":
        g0, g1 = p0[1], p1[1]
        g = {k: (1 - a) * np.asarray(g0[k], float) + a * np.asarray(g1[k], float) for k in g0}
        g["cx"], g["r"] = float(g["cx"]), float(g["r"])
        du = (p1[2] - p0[2] + 0.5) % 1.0 - 0.5
        return ("can", g, (p0[2] + a * du) % 1.0)
    return ("box", ((1 - a) * p0[1] + a * p1[1]).astype(np.float32), (1 - a) * p0[2] + a * p1[2])


def render_clip(frames, fps, poses, label, ctx, out_fps, sink):
    mips = label_mips(label)
    lw = label.shape[1]
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    n_out = int(np.floor((len(frames) - 1) * out_fps / fps + 1e-6)) + 1
    cache = {}
    for k in range(n_out):
        tau = k * fps / out_fps
        i = min(int(np.floor(tau + 1e-6)), len(frames) - 1)
        a = tau - i
        if a < 1e-6 or i == len(frames) - 1:
            frame, pose = frames[i], poses[i]
        else:
            if i not in cache:
                cache.clear()
                g0 = cv2.cvtColor(frames[i], cv2.COLOR_BGR2GRAY)
                g1 = cv2.cvtColor(frames[i + 1], cv2.COLOR_BGR2GRAY)
                cache[i] = (dis.calc(g0, g1, None), dis.calc(g1, g0, None))
            frame = interp_frame(frames[i], frames[i + 1], *cache[i], a)
            pose = interp_pose(poses[i], poses[i + 1], a)
        sink(render(frame, pose, mips, lw, ctx))
    return n_out


def composite(video, label_path, marker_path, shape, out, out_fps=30.0, ffmpeg="ffmpeg"):
    cv2.setRNGSeed(0)  # GrabCut's k-means init: same clip, same result
    t0 = time.perf_counter()
    frames, fps = read_video(video)
    label = read_image(label_path, "label")
    marker = read_image(marker_path, "marker")
    marker_gray = cv2.cvtColor(marker, cv2.COLOR_BGR2GRAY).astype(np.float32)
    poses, ctx, info = track(frames, marker_gray, shape)
    out_fps = out_fps or fps
    h, w = frames[0].shape[:2]
    enc = Encoder(out, (w, h), out_fps, video, ffmpeg)
    try:
        n_out = render_clip(frames, fps, poses, label, ctx, out_fps, enc.write)
    finally:
        enc.close()
    return {"shape": shape, "frames": len(frames), "fps": fps, "out_frames": n_out, "out_fps": out_fps,
            "duration": (n_out - 1) / out_fps if n_out > 1 else 0.0,
            "seconds": round(time.perf_counter() - t0, 2)} | info


# ---------------------------------------------------------------- self-test


def synthetic_marker(w, h, seed):
    rng = np.random.default_rng(seed)
    noise = cv2.resize(rng.random((max(h // 24, 2), max(w // 24, 2))).astype(np.float32), (w, h),
                       interpolation=cv2.INTER_CUBIC)
    noise = cv2.GaussianBlur(noise, (0, 0), 6)
    return np.where(noise > np.median(noise), 0.88 * 255, 0.5 * 255).astype(np.float32)


def scene(size):
    rng = np.random.default_rng(3)
    bg = np.full((size, size, 3), 96, np.float32) + rng.normal(0, 1.0, (size, size, 1))
    return bg


def self_test(ffmpeg="ffmpeg"):
    """Synthetic clips with known poses: the tracker must recover them, and the full pipeline
    must write a playable video."""
    size, n = 360, 6
    failures = []
    cv2.setRNGSeed(0)

    # Box: a marker face sliding and turning slightly under known homographies.
    marker = synthetic_marker(300, 450, 2)
    truth, frames = [], []
    for t in range(n):
        q = np.float32([[95 + 3 * t, 300], [250 + 2 * t, 310 - t], [248 + 2 * t, 70 - t], [97 + 3 * t, 62]])
        H = quad_h(q)
        face = cv2.warpPerspective(marker, H @ marker_to_uv(marker), (size, size))
        cover = cv2.warpPerspective(np.ones_like(marker), H @ marker_to_uv(marker), (size, size))
        img = scene(size) * (1 - cover[..., None]) + face[..., None] * cover[..., None]
        frames.append(np.clip(img, 0, 255).astype(np.uint8))
        truth.append(q)
    poses, _, _ = track(frames, marker, "box")
    err = max(float(np.abs(p[1] - q).max()) for p, q in zip(poses, truth))
    if err > 1.5:
        failures.append(f"box corner error {err:.2f} px")

    # Can: a cylinder spinning by a known angle per frame.
    marker_c = synthetic_marker(1200, 500, 1)
    geom = {"cx": 180.0, "r": 75.0, "top": np.array([60.0, 10.0]), "bot": np.array([290.0, 10.0])}
    dist = 6.0
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32) + 0.5
    frames = []
    spins = [0.30 + 0.012 * t for t in range(n)]
    for u0 in spins:
        u, v = cyl_uv(geom, u0, xs, ys, dist)
        inside = ((np.abs((xs - geom["cx"]) / geom["r"]) < 1) & (v >= 0) & (v <= 1)).astype(np.float32)
        mh, mw = marker_c.shape
        tex = cv2.remap(marker_c, (u * mw - 0.5).astype(np.float32), ((1 - v) * mh - 0.5).astype(np.float32),
                        cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
        back = scene(size)
        back[200:] *= 0.6  # a hard horizon behind the can must not count as product
        img = back * (1 - inside[..., None]) + tex[..., None] * inside[..., None]
        frames.append(np.clip(img, 0, 255).astype(np.uint8))
    poses, ctx, _ = track(frames, marker_c, "can")
    du = max(abs((p[2] - s + 0.5) % 1.0 - 0.5) for p, s in zip(poses, spins))
    if du > 0.003:
        failures.append(f"can spin error {du * 360:.2f} deg")
    side = max(max(abs(p[1]["cx"] - geom["cx"]), abs(p[1]["r"] - geom["r"])) for p in poses)
    if side > 2:
        failures.append(f"can outline error {side:.2f} px")

    # Full pipeline on the can clip: read, track, render at 30 fps, encode.
    with tempfile.TemporaryDirectory() as tmp:
        src, lab, mk, out = (Path(tmp) / f for f in ("in.mp4", "label.png", "marker.png", "out.mp4"))
        enc = Encoder(src, (size, size), 16, None, ffmpeg)
        for f in frames:
            enc.write(f)
        enc.close()
        label = np.zeros((500, 1200, 3), np.uint8)
        label[:] = (40, 160, 230)
        cv2.putText(label, "LABEL", (300, 300), cv2.FONT_HERSHEY_SIMPLEX, 6, (20, 20, 20), 20)
        cv2.imwrite(str(lab), label)
        cv2.imwrite(str(mk), marker_c.astype(np.uint8))
        stats = composite(src, lab, mk, "can", out, 30.0, ffmpeg)
        got, _ = read_video(out)
        if len(got) != stats["out_frames"] or stats["out_frames"] != 10:
            failures.append(f"output has {len(got)} frames, expected 10")
    if failures:
        raise SystemExit("self-test failed: " + "; ".join(failures))
    print(json.dumps({"self_test": "ok", "box_corner_err_px": round(err, 3), "can_spin_err_deg": round(du * 360, 3)}))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--video")
    ap.add_argument("--label")
    ap.add_argument("--marker")
    ap.add_argument("--shape", choices=["can", "box"])
    ap.add_argument("--out")
    ap.add_argument("--out-fps", type=float, default=30.0, help="output rate; 0 keeps the source rate")
    ap.add_argument("--ffmpeg", default="ffmpeg")
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args()
    if args.self_test:
        self_test(args.ffmpeg)
        return
    missing = [k for k in ("video", "label", "marker", "shape", "out") if getattr(args, k) is None]
    if missing:
        ap.error("missing " + ", ".join(f"--{k}" for k in missing))
    try:
        stats = composite(args.video, args.label, args.marker, args.shape, args.out, args.out_fps, args.ffmpeg)
    except ClipError as e:
        print(str(e), file=sys.stderr)
        sys.exit(2)
    print(json.dumps(stats))


if __name__ == "__main__":
    main()
