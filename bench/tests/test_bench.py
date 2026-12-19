"""Exercise both CLIs in a temporary checkout, including the web sync."""

import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

BENCH = Path(__file__).resolve().parent.parent
MODELS = ("claude-opus-5-5", "gemini-4-neon")
RUN = "example-01"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def render(path, *, color="red", fps=10, codec="libx264", extra=()):
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-nostdin",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"color=c={color}:s=80x144:r={fps}:d=1",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=48000:duration=1",
            "-c:v",
            codec,
            "-threads",
            "2",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            *extra,
            path,
        ],
        check=True,
    )


class BenchTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.bench = self.root / "bench"
        self.web = self.root / "web"
        self.runs = self.bench / "runs"
        self.directory = self.runs / RUN
        self.out = self.bench / "out"
        shutil.copytree(BENCH / "tools", self.bench / "tools")
        shutil.copyfile(BENCH / "BRIEF.md", self.bench / "BRIEF.md")
        models_src = BENCH.parent / "web" / "src" / "arena" / "models.ts"
        models_dst = self.web / "src" / "arena" / "models.ts"
        models_dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(models_src, models_dst)

    def cli(self, tool, *args, error=None):
        result = subprocess.run(
            [sys.executable, self.bench / "tools" / tool, *args],
            cwd=self.root,
            capture_output=True,
            text=True,
        )
        if error:
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(error, result.stderr)
        else:
            self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def test_scaffold(self):
        args = (
            RUN,
            "--subjects",
            "Regex",
            "HTTP",
            "--models",
            *MODELS,
            "--date",
            "2026-01-01",
            "--seed",
            "42",
        )
        stdout = self.cli("init_run.py", *args)
        run = read_json(self.directory / "run.json")
        self.assertEqual(run["id"], RUN)
        self.assertEqual(run["date"], "2026-01-01")
        self.assertEqual(
            run["format"], {"seconds": 10, "width": 1080, "height": 1920, "fps": 30}
        )
        self.assertEqual(
            (self.directory / run["brief"]).read_bytes(),
            (BENCH / "BRIEF.md").read_bytes(),
        )
        entries = run["submissions"]
        self.assertEqual(
            [(e["subject"], e["model"]) for e in entries],
            [(s, m) for s in ("Regex", "HTTP") for m in MODELS],
        )
        self.assertEqual(len({e["id"] for e in entries}), 4)
        for entry in entries:
            self.assertRegex(entry["id"], r"^[a-z]{2}[0-9]{2}$")
            self.assertEqual(list((self.directory / entry["id"]).iterdir()), [])
            self.assertIsNone(entry["executedModel"])
            self.assertIsNone(entry["provider"])
            self.assertIn(run["assignment"].format(**entry), stdout)
        self.cli("init_run.py", *args, error="already exists")
        self.assertEqual(read_json(self.directory / "run.json"), run)
        self.cli("init_run.py", *args, "--runs-dir", "other")
        self.assertEqual(read_json(self.root / "other" / RUN / "run.json"), run)

    def test_invalid_inputs(self):
        for run_id, models, message in [
            ("../escape", MODELS, "invalid run ID"),
            (RUN, MODELS[:1], "distinct model IDs"),
            (RUN, [MODELS[0]] * 2, "distinct model IDs"),
            (RUN, [MODELS[0], "unknown-model"], "unknown model ID"),
        ]:
            with self.subTest(run_id=run_id, models=models):
                self.cli(
                    "init_run.py",
                    run_id,
                    "--subjects",
                    "Regex",
                    "--models",
                    *models,
                    error=message,
                )
        self.assertFalse(self.runs.exists())
        # Decimal frame count: 4.1s * 30fps = 123 exact frames (avoid float rounding error).
        self.cli(
            "init_run.py",
            "decimal-run",
            "--subjects",
            "Regex",
            "--models",
            *MODELS,
            "--seconds",
            "4.1",
            "--fps",
            "30",
        )
        self.assertEqual(
            read_json(self.runs / "decimal-run" / "run.json")["format"]["seconds"], 4.1
        )

    def prepare(self):
        self.cli(
            "init_run.py",
            RUN,
            "--subjects",
            "Regex",
            "--models",
            *MODELS,
            "--seconds",
            "1",
            "--width",
            "80",
            "--height",
            "144",
            "--fps",
            "10",
            "--prompt",
            "Animate {subject}.",
            "--description",
            "Duration in seconds is {seconds}.",
        )
        self.run_file = self.directory / "run.json"
        self.data = read_json(self.run_file)
        self.first, self.second = self.data["submissions"]
        self.first.update(
            executedModel=MODELS[0],
            provider="example",
            note="Retried after interruption.",
        )
        self.second.update(executedModel="gemini-4-neon-high", provider="antigravity")
        self.a, self.b = (
            self.directory / row["id"] / "edit.mp4" for row in self.data["submissions"]
        )

    def package(self, *args, error=None):
        self.run_file.write_text(json.dumps(self.data), encoding="utf-8")
        return self.cli("import_run.py", *args, error=error)

    def test_package_and_sync(self):
        self.prepare()
        render(self.a)
        render(self.b, color="blue")
        self.package()
        self.assertFalse((self.web / "run.json").exists())
        self.assertFalse((self.web / "public" / "media").exists())
        report = read_json(self.directory / "results.json")
        self.assertEqual(report["pending"], [])
        self.assertEqual(report["posterSeconds"], 0.5)
        self.assertEqual(report["submissions"][0]["note"], self.first["note"])
        media = self.out / "media" / RUN
        edits = []
        for index, path in enumerate([self.a, self.b]):
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            row = report["submissions"][index]
            self.assertEqual(row["sha256"], digest)
            self.assertTrue(math.isfinite(row["integratedLUFS"]))
            self.assertEqual(row["frames"], 10)
            clip = digest[:16]
            edits.append({"clip": clip, "model": MODELS[index]})
            self.assertEqual((media / f"{clip}.mp4").read_bytes(), path.read_bytes())
            poster = (media / f"{clip}.webp").read_bytes()
            self.assertEqual(poster[:4], b"RIFF")
            self.assertEqual(poster[8:12], b"WEBP")
        prompts = [
            {
                "name": "Regex",
                "text": "Animate Regex.",
                "edits": sorted(edits, key=lambda e: e["clip"]),
            }
        ]
        version = hashlib.sha256(json.dumps(prompts, indent=2).encode()).hexdigest()[
            :16
        ]
        manifest = read_json(self.out / "run.json")
        self.assertEqual(
            manifest,
            {
                "id": RUN,
                "seconds": 1,
                "description": "Duration in seconds is 1.",
                "version": version,
                "prompts": prompts,
            },
        )

        target = self.web / "public" / "media" / RUN
        target.mkdir(parents=True)
        (target / "stale.mp4").touch()
        other = self.root / "packaged"
        self.package(RUN, "--runs-dir", self.runs, "--out-dir", other, "--sync-web")
        self.assertEqual(read_json(other / "run.json"), manifest)
        self.assertEqual(read_json(self.web / "run.json"), manifest)
        self.assertEqual(
            sorted(p.name for p in target.iterdir()),
            sorted(p.name for p in media.iterdir()),
        )
        for path in media.iterdir():
            self.assertEqual(path.read_bytes(), (target / path.name).read_bytes())

    def test_pending_does_not_package_or_sync(self):
        self.prepare()
        self.second["executedModel"] = None
        render(self.a)
        self.assertIn("Awaiting confirmation", self.package("--sync-web"))
        report = read_json(self.directory / "results.json")
        self.assertEqual(report["pending"], [self.second["id"]])
        self.assertEqual(
            [row["id"] for row in report["submissions"]], [self.first["id"]]
        )
        self.assertFalse(self.out.exists())
        self.assertFalse((self.web / "run.json").exists())
        self.assertFalse((self.web / "public" / "media").exists())

    def test_reject_invalid_video(self):
        self.prepare()
        for message, options in [
            ("metadata", {"extra": ["-metadata", "title=Example"]}),
            ("metadata", {"extra": ["-metadata", "copyright=Example Creator"]}),
            ("metadata", {"extra": ["-metadata", "album=Example Album"]}),
            ("metadata", {"extra": ["-metadata", "composer=Example Composer"]}),
            ("metadata", {"extra": ["-metadata:s:v:0", "handler_name=CustomModel"]}),
            ("videoCodec", {"codec": "mpeg4"}),
            ("fps", {"fps": 5}),
            ("no measurable soundtrack", {"extra": ["-af", "volume=0"]}),
        ]:
            with self.subTest(message=message, options=options):
                render(self.a, **options)
                self.package(error=message)
                self.assertFalse(self.out.exists())

        # Corrupt / non-media input should report a clean error, not a Python traceback.
        self.a.write_bytes(b"not a valid video file")
        result = subprocess.run(
            [sys.executable, self.bench / "tools" / "import_run.py"],
            cwd=self.root,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("ffprobe failed", result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_reject_unknown_model_in_importer(self):
        self.prepare()
        self.first["model"] = "unknown-model"
        self.first["executedModel"] = "unknown-model"
        self.package(error="Unknown model ID")

    def test_tag_allowlist(self):
        sys.path.insert(0, str(BENCH / "tools"))
        try:
            import import_run
        finally:
            sys.path.pop(0)
        self.assertEqual(
            import_run.check_tags(
                {
                    "major_brand": "isom",
                    "minor_version": "512",
                    "compatible_brands": "isomiso2avc1mp41",
                    "encoder": "Lavf63.1.102",
                },
                import_run.ALLOWED_FORMAT_TAGS,
            ),
            [],
        )
        self.assertTrue(
            import_run.check_tags(
                {"encoder": "CustomModelEncoder"}, import_run.ALLOWED_FORMAT_TAGS
            )
        )
        self.assertTrue(
            import_run.check_tags(
                {"handler_name": "Claude Video"}, import_run.ALLOWED_STREAM_TAGS
            )
        )
        self.assertTrue(
            import_run.check_tags(
                {"vendor_id": "custom"}, import_run.ALLOWED_STREAM_TAGS
            )
        )

    def test_run_models_dry_run_all_five(self):
        all_models = (
            "claude-fable-5-2",
            "claude-opus-5-5",
            "gemini-4-neon",
            "gpt-6.3-astra",
            "gpt-6.2-sol",
        )
        self.cli(
            "init_run.py",
            RUN,
            "--subjects",
            "Regex",
            "--models",
            *all_models,
            "--seed",
            "7",
        )
        stdout = self.cli("run_models.py", RUN, "--dry-run")
        self.assertIn("claude -p --model claude-fable-5-2 --effort high", stdout)
        self.assertIn("claude -p --model claude-opus-5-5 --effort high", stdout)
        self.assertIn("agy --model gemini-4-neon-high --effort high", stdout)
        self.assertIn("codex exec -m gpt-6.3-astra", stdout)
        self.assertIn("codex exec -m gpt-6.2-sol", stdout)
        self.assertIn('model_reasoning_effort="high"', stdout)

    def test_run_models_executes_validates_and_packages(self):
        self.cli(
            "init_run.py",
            RUN,
            "--subjects",
            "Regex",
            "--models",
            "claude-opus-5-5",
            "gpt-6.2-sol",
            "--seconds",
            "1",
            "--width",
            "80",
            "--height",
            "144",
            "--fps",
            "10",
            "--seed",
            "9",
        )
        # Provide fake claude + codex executables on PATH that render valid 1s MP4s.
        bin_dir = self.root / "fakebin"
        bin_dir.mkdir()
        for name, color in (("claude", "red"), ("codex", "blue")):
            script = bin_dir / name
            script.write_text(
                "#!/bin/sh\n"
                "set -e\n"
                f'ffmpeg -v error -nostdin -y -f lavfi -i "color=c={color}:s=80x144:r=10:d=1" '
                '-f lavfi -i "sine=frequency=440:sample_rate=48000:duration=1" '
                "-c:v libx264 -threads 2 -pix_fmt yuv420p -c:a aac -ac 2 -movflags +faststart edit.mp4\n"
                'echo "{}"\n',
                encoding="utf-8",
            )
            script.chmod(0o755)
        env = dict(os.environ, PATH=f"{bin_dir}:{os.environ.get('PATH', '')}")
        result = subprocess.run(
            [
                sys.executable,
                self.bench / "tools" / "run_models.py",
                RUN,
                "--workers",
                "2",
                "--package",
                "--sync-web",
            ],
            cwd=self.root,
            env=env,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        run = read_json(self.directory / "run.json")
        self.assertEqual(
            [
                (e["model"], e["provider"], e["executedModel"])
                for e in run["submissions"]
            ],
            [
                ("claude-opus-5-5", "claude", "claude-opus-5-5"),
                ("gpt-6.2-sol", "codex", "gpt-6.2-sol"),
            ],
        )
        self.assertTrue((self.out / "run.json").is_file())
        self.assertTrue((self.web / "run.json").is_file())
        for entry in run["submissions"]:
            self.assertTrue((self.directory / "logs" / f"{entry['id']}.log").is_file())

    def test_unconfirmed_execution(self):
        self.prepare()
        self.first["executedModel"] = MODELS[1]
        self.package(error="Unconfirmed model")
        self.first["executedModel"] = None
        self.second["provider"] = "example"
        self.package(error="Unconfirmed model")

    def test_duplicate_submissions(self):
        self.prepare()
        render(self.a)
        shutil.copyfile(self.a, self.b)
        self.package(error="Duplicate submissions")
        self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
