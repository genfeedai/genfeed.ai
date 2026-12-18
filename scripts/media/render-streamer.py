"""Render an authored scene locally with the audio from a reviewed source.

blender --background --disable-autoexec shot.blend --python-exit-code 1 \
  --python scripts/media/render-streamer.py -- brief.json source.mp4 output.mp4

Animate from the scene's first frame at 24 fps. Supply the original recording
with the same time origin as the reviewed YouTube video. No network access or
publishing is required. The scene and source files are never saved over.
"""
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile

import bpy


def render(brief_path, recording, output):
    brief = json.loads(brief_path.read_text(encoding="utf-8"))
    source = brief["source"]
    start, end = source["startSeconds"], source["endSeconds"]
    if not (0 <= start < end and math.isfinite(end)):
        raise ValueError("Invalid source interval")
    if not recording.is_file() or output.exists() or output.suffix.lower() != ".mp4":
        raise ValueError("Supply a local recording and a new MP4 output path")
    preset = brief["render"]
    if preset != dict(engine="CYCLES", width=720, height=1280, fps=24,
                      samples=6, denoise=True):
        raise ValueError("Unsupported Discovery render preset")
    scene = bpy.context.scene
    frames = round((end - start) * preset["fps"])
    if frames < 1 or frames > scene.frame_end - scene.frame_start + 1:
        raise ValueError("Set the scene length to cover the approved interval")
    scene.frame_end = scene.frame_start + frames - 1
    scene.frame_step = 1
    settings = scene.render
    settings.engine = preset["engine"]
    settings.resolution_x = preset["width"]
    settings.resolution_y = preset["height"]
    settings.resolution_percentage = 100
    settings.fps = preset["fps"]
    settings.fps_base = 1
    settings.image_settings.file_format = "PNG"
    settings.use_file_extension = True
    scene.cycles.samples = preset["samples"]
    scene.cycles.use_denoising = preset["denoise"]
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        settings.filepath = str(Path(temp) / "frame-######")
        bpy.ops.render.render(animation=True)
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-n",
            "-framerate", str(settings.fps), "-start_number", str(scene.frame_start),
            "-i", str(Path(temp) / "frame-%06d.png"),
            "-ss", str(start), "-t", str(end - start), "-i", str(recording),
            "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart",
            str(output),
        ], check=True)


if __name__ == "__main__":
    render(*(Path(arg).resolve() for arg in sys.argv[sys.argv.index("--") + 1:]))
