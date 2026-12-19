"""Validate the independent submissions and package one complete arena run.

Usage: python3 bench/tools/import_run.py [run]

`run` is a directory under runs/, by name. It may be left out while there is only one.
Nothing here knows a particular run: its prompts, models and video format come from
its run.json.
"""

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT.parent / "web"
POSTER_SECONDS = 0.7
POSTER_WIDTH = 720

ALLOWED_FORMAT_TAGS = {"major_brand", "minor_version", "compatible_brands", "encoder"}
ALLOWED_STREAM_TAGS = {"language", "handler_name", "vendor_id", "encoder"}
ALLOWED_HANDLERS = {
    "VideoHandler",
    "SoundHandler",
    "Core Media Video",
    "Core Media Audio",
}
ALLOWED_ENCODER = re.compile(r"^Lav[fc][\d.]*(?:\s+[a-z0-9_+-]+)?$")


def known_models(web_dir=WEB):
    """Read known model IDs from web/src/arena/models.ts when available."""
    models_file = web_dir / "src" / "arena" / "models.ts"
    if not models_file.is_file():
        return None
    found = set(
        re.findall(r"\{\s*id:\s*['\"]([^'\"]+)['\"]", models_file.read_text("utf-8"))
    )
    return found or None


def check_tags(tags, allowed_keys):
    """Reject any tag outside the strict allowlist or with non-default encoder/handler values."""
    bad = []
    for raw_key, raw_value in (tags or {}).items():
        key = raw_key.lower()
        value = str(raw_value).strip()
        if key not in allowed_keys:
            bad.append(raw_key)
        elif key == "encoder" and not ALLOWED_ENCODER.fullmatch(value):
            bad.append(f"{raw_key}={value!r}")
        elif key == "handler_name" and value not in ALLOWED_HANDLERS:
            bad.append(f"{raw_key}={value!r}")
        elif key == "vendor_id" and value != "[0][0][0][0]":
            bad.append(f"{raw_key}={value!r}")
    return bad


def inspect_video(path, spec):
    """Check the submitted file against the run's format and measure its soundtrack."""
    probe_run = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
            path,
        ],
        capture_output=True,
        text=True,
    )
    if probe_run.returncode != 0:
        detail = probe_run.stderr.strip() or f"exit status {probe_run.returncode}"
        raise ValueError(f"{path}: ffprobe failed: {detail}")
    try:
        probe = json.loads(probe_run.stdout)
    except json.JSONDecodeError as error:
        raise ValueError(f"{path}: invalid ffprobe output: {error}") from error
    streams = probe.get("streams")
    if not isinstance(streams, list) or sorted(
        stream.get("codec_type", "") for stream in streams
    ) != ["audio", "video"]:
        raise ValueError(f"{path}: expected one video and one audio stream")
    video, audio = sorted(streams, key=lambda s: s["codec_type"], reverse=True)
    data = path.read_bytes()
    try:
        fps = float(Fraction(video["avg_frame_rate"]))
        fields = {
            "width": video["width"],
            "height": video["height"],
            "frames": int(video["nb_frames"]),
            "fps": fps,
            "videoSeconds": float(video["duration"]),
            "audioSeconds": float(audio["duration"]),
            "videoCodec": video["codec_name"],
            "pixelFormat": video["pix_fmt"],
            "audioCodec": audio["codec_name"],
            "sampleRate": int(audio["sample_rate"]),
            "channels": audio["channels"],
            "fastStart": 0 < data.find(b"moov") < data.find(b"mdat"),
        }
    except (KeyError, TypeError, ValueError, ZeroDivisionError) as error:
        raise ValueError(
            f"{path}: missing or invalid stream field ({error})"
        ) from error
    seconds = spec["seconds"]
    required = {
        "width": spec["width"],
        "height": spec["height"],
        "frames": round(spec["fps"] * seconds),
        "fps": spec["fps"],
        "videoSeconds": seconds,
        "videoCodec": "h264",
        "pixelFormat": "yuv420p",
        "audioCodec": "aac",
        "sampleRate": 48000,
        "channels": 2,
        "fastStart": True,
    }
    errors = [key for key, value in required.items() if fields[key] != value]
    # Allow the last AAC packet to straddle the end of the video.
    if abs(fields["audioSeconds"] - seconds) > 1024 / 48000:
        errors.append("audioSeconds")
    bad_tags = (
        check_tags(probe.get("format", {}).get("tags"), ALLOWED_FORMAT_TAGS)
        + check_tags(video.get("tags"), ALLOWED_STREAM_TAGS)
        + check_tags(audio.get("tags"), ALLOWED_STREAM_TAGS)
    )
    if bad_tags:
        errors.append(f"metadata({', '.join(bad_tags)})")
    if errors:
        raise ValueError(f"{path}: check {errors}, measured {fields}")

    decode = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-hide_banner",
            "-nostats",
            "-xerror",
            "-threads",
            "2",
            "-i",
            path,
            "-af",
            "loudnorm=print_format=json",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
    )
    if decode.returncode != 0:
        detail = decode.stderr.strip() or f"exit status {decode.returncode}"
        raise ValueError(f"{path}: ffmpeg decode failed: {detail}")
    try:
        # Some FFmpeg versions append the muxer summary after the JSON object.
        levels, _ = json.JSONDecoder().raw_decode(
            decode.stderr, decode.stderr.rindex("{")
        )
        fields["integratedLUFS"] = float(levels["input_i"])
        fields["truePeakDBTP"] = float(levels["input_tp"])
    except (KeyError, ValueError) as error:
        raise ValueError(f"{path}: could not parse loudnorm output: {error}") from error
    if not math.isfinite(fields["integratedLUFS"]):
        raise ValueError(f"{path}: no measurable soundtrack")
    return dict(sha256=hashlib.sha256(data).hexdigest(), bytes=len(data), **fields)


def pretty(data):
    return json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False)


def replace_directory(source, target):
    """Replace target with a copy/move of source using a sibling staging directory."""
    target.parent.mkdir(parents=True, exist_ok=True)
    backup = None
    if target.exists():
        backup = Path(
            tempfile.mkdtemp(prefix=f".{target.name}.old.", dir=target.parent)
        )
        backup.rmdir()
        target.rename(backup)
    try:
        source.rename(target)
    except BaseException:
        if backup is not None and backup.exists() and not target.exists():
            backup.rename(target)
        raise
    if backup is not None and backup.exists():
        shutil.rmtree(backup)


def atomic_write(path, content):
    """Write a text file atomically via a temporary sibling file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(content)
        tmp_path.replace(path)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def measure(run, directory):
    results = []
    for entry in run["submissions"]:
        if not entry.get("executedModel"):
            continue
        # Antigravity resolves its Neon selector to a specific reasoning variant.
        allowed = {entry["model"]}
        if entry["model"] == "gemini-4-neon" and entry.get("provider") == "antigravity":
            allowed.update(
                {"gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high"}
            )
        if entry.get("executedModel") not in allowed:
            raise ValueError(f"Unconfirmed model for {entry['id']}")
        path = directory / entry["id"] / "edit.mp4"
        metrics = inspect_video(path, run["format"])
        clip = metrics["sha256"][:16]
        subject = entry["subject"]
        results.append(
            {
                "id": entry["id"],
                "subject": subject,
                "model": entry["model"],
                "executedModel": entry["executedModel"],
                "provider": entry["provider"],
                "assignment": run["assignment"].format(**entry),
                "file": str(path.relative_to(directory)),
                **({"note": entry["note"]} if "note" in entry else {}),
                **metrics,
            }
        )
        print(
            subject, entry["model"], clip, metrics["integratedLUFS"], "LUFS", flush=True
        )

    if len({row["sha256"][:16] for row in results}) != len(results):
        raise ValueError("Duplicate submissions")
    return results


def run_directory(runs, name):
    """The run to package: the named one, or the only one there is."""
    if name is not None:
        if not re.fullmatch("[a-z0-9][a-z0-9-]*", name):
            raise SystemExit("Invalid run ID")
        directory = runs / name
        if not (directory / "run.json").is_file():
            raise SystemExit(f"No run.json in {directory}")
        return directory
    found = sorted(path.parent for path in runs.glob("*/run.json"))
    if len(found) != 1:
        names = ", ".join(path.name for path in found) or "none"
        raise SystemExit(f"Name the run to package. Runs: {names}")
    return found[0]


def package(directory, out, sync_web):
    run_file = directory / "run.json"
    try:
        run = json.loads(run_file.read_text(encoding="utf-8"))
        run_id = run["id"]
        submissions = run["submissions"]
        fmt = run["format"]
        seconds = fmt["seconds"]
        fps = fmt["fps"]
        _ = (run["date"], run["brief"], run["prompt"], run["description"])
        _ = run["assignment"]
        ids = [entry["id"] for entry in submissions]
        models_declared = {entry["model"] for entry in submissions}
    except (json.JSONDecodeError, KeyError, TypeError) as error:
        raise ValueError(f"{run_file}: invalid run.json ({error})") from error

    if run_id != directory.name:
        raise ValueError(f"run.json has the id {run_id}, not {directory.name}")
    if not re.fullmatch("[a-z0-9][a-z0-9-]*", run_id):
        raise ValueError("Invalid run ID")
    if len(set(ids)) != len(ids) or not all(
        re.fullmatch("[a-z]{2}[0-9]{2}", value) for value in ids
    ):
        raise ValueError("Expected unique submission IDs of two letters and two digits")
    registry = known_models()
    if registry is not None:
        unknown = sorted(models_declared - registry)
        if unknown:
            known = ", ".join(sorted(registry))
            raise ValueError(
                f"Unknown model ID(s) in run.json: {', '.join(unknown)} (known in web/src/arena/models.ts: {known})"
            )

    results = measure(run, directory)
    poster_seconds = min(POSTER_SECONDS, seconds / 2, max(0.0, seconds - 1 / fps))
    pending = [row["id"] for row in submissions if not row.get("executedModel")]
    report = {
        "id": run_id,
        "date": run["date"],
        "brief": run["brief"],
        "posterSeconds": poster_seconds,
        "pending": pending,
        "submissions": results,
    }
    atomic_write(directory / "results.json", pretty(report) + "\n")
    if pending:
        print("Saved measurements only. Awaiting confirmation for", ", ".join(pending))
        return

    edits = {}
    for row in results:
        edits.setdefault(row["subject"], []).append(
            {"clip": row["sha256"][:16], "model": row["model"]}
        )
    models = {row["model"] for row in results}
    if len(models) < 2:
        raise ValueError("A run needs at least two models")
    prompts = []
    for subject, made in edits.items():
        if len(made) != len(models) or {edit["model"] for edit in made} != models:
            raise ValueError(f"Expected one submission per model for {subject}")
        # By clip, so the order says nothing about the models.
        made.sort(key=lambda edit: edit["clip"])
        prompts.append(
            {
                "name": subject,
                "text": run["prompt"].format(subject=subject),
                "edits": made,
            }
        )

    # The version names the mapping, so it is as secret as the manifest.
    version = hashlib.sha256(pretty(prompts).encode()).hexdigest()[:16]
    manifest = {
        "id": run_id,
        "version": version,
        "seconds": seconds,
        "description": run["description"],
        "prompts": prompts,
    }
    manifest_text = pretty(manifest) + "\n"

    media = out / "media" / run_id
    media.parent.mkdir(parents=True, exist_ok=True)
    staged = Path(tempfile.mkdtemp(prefix=f".{run_id}.staging.", dir=media.parent))
    try:
        for result in results:
            clip = result["sha256"][:16]
            original = directory / result["file"]
            shutil.copyfile(original, staged / f"{clip}.mp4")
            poster = staged / f"{clip}.webp"
            poster_run = subprocess.run(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-nostdin",
                    "-y",
                    "-ss",
                    str(poster_seconds),
                    "-threads",
                    "2",
                    "-i",
                    original,
                    "-frames:v",
                    "1",
                    "-vf",
                    f"scale='min({POSTER_WIDTH},iw)':-2",
                    "-c:v",
                    "libwebp",
                    "-quality",
                    "80",
                    poster,
                ],
                capture_output=True,
                text=True,
            )
            if poster_run.returncode != 0:
                detail = (
                    poster_run.stderr.strip() or f"exit status {poster_run.returncode}"
                )
                raise ValueError(f"{original}: poster generation failed: {detail}")
            if not poster.is_file() or not poster.stat().st_size:
                raise ValueError(f"Missing poster for {original}")
        replace_directory(staged, media)
    except BaseException:
        if staged.exists():
            shutil.rmtree(staged, ignore_errors=True)
        raise

    manifest_file = out / "run.json"
    atomic_write(manifest_file, manifest_text)
    print("Packaged", run_id, "in", out, flush=True)
    if sync_web:
        target = WEB / "public" / "media" / run_id
        target.parent.mkdir(parents=True, exist_ok=True)
        web_staged = Path(
            tempfile.mkdtemp(prefix=f".{run_id}.staging.", dir=target.parent)
        )
        try:
            shutil.copytree(media, web_staged, dirs_exist_ok=True)
            replace_directory(web_staged, target)
        except BaseException:
            if web_staged.exists():
                shutil.rmtree(web_staged, ignore_errors=True)
            raise
        atomic_write(WEB / "run.json", manifest_text)
        print("Synced", run_id, "to", WEB)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", nargs="?", help="Run ID (optional for a single run)")
    parser.add_argument("--runs-dir", type=Path, default=ROOT / "runs")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "out")
    parser.add_argument(
        "--sync-web",
        action="store_true",
        help="Replace the local web manifest and this run's media",
    )
    args = parser.parse_args()
    directory = run_directory(args.runs_dir, args.run)
    try:
        package(directory, args.out_dir, args.sync_web)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
