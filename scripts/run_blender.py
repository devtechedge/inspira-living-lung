"""Locate Blender and run the INSPIRA build (and optionally GLB optimization / Cycles renders).

Usage (standard library only, runs under system Python 3):
  python scripts/run_blender.py [--render] [--skip-optimize]
"""

import argparse
import glob
import os
import shutil
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


def find_blender():
    env = os.environ.get("BLENDER_PATH")
    if env and os.path.isfile(env):
        return env
    candidates = [
        r"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe",
        r"C:\Program Files\Blender Foundation\Blender 5.3.1\blender.exe",
    ]
    candidates += sorted(glob.glob(r"C:\Program Files\Blender Foundation\Blender *\blender.exe"), reverse=True)
    for c in candidates:
        if os.path.isfile(c):
            return c
    on_path = shutil.which("blender")
    if on_path:
        return on_path
    raise FileNotFoundError("Blender not found. Set BLENDER_PATH to your blender executable.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--render", action="store_true", help="Also render offline Cycles reference stills")
    ap.add_argument("--skip-optimize", action="store_true", help="Skip GLB WebP optimization step")
    args = ap.parse_args()

    blender = find_blender()
    build_script = os.path.join(ROOT, "scripts", "blender", "build_inspira.py")
    cmd = [blender, "-b", "--factory-startup", "--python-exit-code", "1", "--python", build_script]
    print("[run_blender] Running:", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=ROOT, check=True)

    if not args.skip_optimize:
        runner = "bun" if shutil.which("bun") else "node"
        opt_cmd = [runner, os.path.join(ROOT, "scripts", "optimize_glb.mjs")]
        print("[run_blender] Optimizing GLBs:", opt_cmd, flush=True)
        subprocess.run(opt_cmd, cwd=ROOT, check=True)

    if args.render:
        render_script = os.path.join(ROOT, "scripts", "blender", "render_refs.py")
        rcmd = [blender, "-b", "--python-exit-code", "1", "--python", render_script]
        print("[run_blender] Rendering Cycles reference stills...", flush=True)
        subprocess.run(rcmd, cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
