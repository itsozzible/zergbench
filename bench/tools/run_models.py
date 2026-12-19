"""Run pending benchmark submissions via local model CLIs and validate outputs."""

import argparse
import concurrent.futures
import json
import shlex
import subprocess
import sys
import threading
from pathlib import Path

import import_run

ROOT = Path(__file__).resolve().parent.parent
MODEL_DRIVERS = {
    "claude-opus-5-5": ("claude", "claude-opus-5-5"),
    "claude-fable-5-2": ("claude", "claude-fable-5-2"),
    "gpt-6.3-astra": ("codex", "gpt-6.3-astra"),
    "gpt-6.2-sol": ("codex", "gpt-6.2-sol"),
    "gemini-4-neon": ("antigravity", "gemini-4-neon"),
}


def build_prompt(run, entry, brief_text):
    task = run["prompt"].format(subject=entry["subject"])
    return (
        f"{task}\n\n"
        "Work only in your current working directory (./). "
        "Do not inspect or modify anything outside it.\n\n"
        f"{brief_text.strip()}\n"
    )


def build_invocation(model, effort, prompt, submission_dir):
    if model not in MODEL_DRIVERS:
        supported = ", ".join(sorted(MODEL_DRIVERS))
        raise ValueError(f"Unsupported model {model!r} (supported: {supported})")
    provider, cli_model = MODEL_DRIVERS[model]
    if provider == "claude":
        cmd = [
            "claude",
            "-p",
            "--model",
            cli_model,
            "--effort",
            effort,
            "--permission-mode",
            "bypassPermissions",
            "--no-session-persistence",
            "--disable-slash-commands",
            "--disallowedTools",
            "Agent",
            "WebFetch",
            "WebSearch",
            "--output-format",
            "json",
        ]
        return provider, cli_model, cmd, prompt
    if provider == "codex":
        cmd = [
            "codex",
            "exec",
            "-m",
            cli_model,
            "-c",
            f'model_reasoning_effort="{effort}"',
            "--sandbox",
            "workspace-write",
            "--skip-git-repo-check",
            "--ephemeral",
            "--no-subagents",
            "-C",
            str(submission_dir),
            "--json",
            "-",
        ]
        return provider, cli_model, cmd, prompt
    if provider == "antigravity":
        executed = f"{cli_model}-{effort}"
        cmd = [
            "agy",
            "--model",
            executed,
            "--effort",
            effort,
            "--dangerously-skip-permissions",
            "--disable-slash-commands",
            "--output-format",
            "json",
            f"--print={prompt}",
        ]
        return provider, executed, cmd, None
    raise ValueError(f"Unknown provider {provider!r}")


def format_command(cmd):
    def display(part):
        if part.startswith("--print="):
            return "--print=<prompt>"
        return part

    return " ".join(shlex.quote(display(part)) for part in cmd)


def run_submission(directory, run, entry, brief_text, effort, timeout, logs_dir):
    sub_id = entry["id"]
    sub_dir = directory / sub_id
    sub_dir.mkdir(parents=True, exist_ok=True)
    prompt = build_prompt(run, entry, brief_text)
    provider, executed_model, cmd, stdin_text = build_invocation(
        entry["model"], effort, prompt, sub_dir
    )
    print(f"[{sub_id}] starting {entry['model']} ({entry['subject']})", flush=True)
    try:
        proc = subprocess.run(
            cmd,
            cwd=sub_dir,
            input=stdin_text,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as error:
        logs_dir.mkdir(parents=True, exist_ok=True)
        log_path = logs_dir / f"{sub_id}.log"
        log_path.write_text(
            f"TIMEOUT after {timeout}s\n\nSTDOUT:\n{error.stdout or ''}\n\nSTDERR:\n{error.stderr or ''}\n",
            encoding="utf-8",
        )
        return sub_id, None, None, f"timed out after {timeout}s (log: {log_path})"
    except FileNotFoundError as error:
        return sub_id, None, None, f"CLI not found: {error.filename}"

    logs_dir.mkdir(parents=True, exist_ok=True)
    log_path = logs_dir / f"{sub_id}.log"
    log_path.write_text(
        f"EXIT: {proc.returncode}\n\nSTDOUT:\n{proc.stdout}\n\nSTDERR:\n{proc.stderr}\n",
        encoding="utf-8",
    )
    if proc.returncode != 0:
        return (
            sub_id,
            None,
            None,
            f"CLI exited with status {proc.returncode} (log: {log_path})",
        )

    video = sub_dir / "edit.mp4"
    if not video.is_file():
        return sub_id, None, None, f"missing edit.mp4 (log: {log_path})"
    try:
        metrics = import_run.inspect_video(video, run["format"])
    except ValueError as error:
        return sub_id, None, None, f"validation failed: {error} (log: {log_path})"

    clip = metrics["sha256"][:16]
    print(
        f"[{sub_id}] ok {entry['model']} ({entry['subject']}) -> {clip} ({metrics['integratedLUFS']:.1f} LUFS)",
        flush=True,
    )
    return sub_id, provider, executed_model, None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", nargs="?", help="Run ID (optional for a single run)")
    parser.add_argument("--runs-dir", type=Path, default=ROOT / "runs")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "out")
    parser.add_argument(
        "--effort",
        default="high",
        choices=("low", "medium", "high"),
        help="Reasoning effort for all models (default: high)",
    )
    parser.add_argument("--only", nargs="+", help="Run only these submission IDs")
    parser.add_argument(
        "--workers", type=int, default=1, help="Parallel submissions (default: 1)"
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=1800,
        help="Per-submission timeout in seconds (default: 1800)",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Print commands without executing"
    )
    parser.add_argument(
        "--package",
        action="store_true",
        help="Run import_run.py once all submissions succeed",
    )
    parser.add_argument(
        "--sync-web",
        action="store_true",
        help="With --package, also sync the packaged run into web/",
    )
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers must be at least 1")
    if args.timeout < 1:
        parser.error("--timeout must be at least 1")
    if args.sync_web and not args.package:
        parser.error("--sync-web requires --package")

    directory = import_run.run_directory(args.runs_dir, args.run)
    run_file = directory / "run.json"
    run = json.loads(run_file.read_text(encoding="utf-8"))
    brief_text = (directory / run["brief"]).read_text(encoding="utf-8")

    submissions = run["submissions"]
    if args.only:
        wanted = set(args.only)
        known = {entry["id"] for entry in submissions}
        missing = sorted(wanted - known)
        if missing:
            parser.error(f"unknown submission ID(s): {', '.join(missing)}")
        selected = [entry for entry in submissions if entry["id"] in wanted]
    else:
        selected = [entry for entry in submissions if not entry.get("executedModel")]

    if not selected:
        print("No pending submissions to run.")
        if args.package and not args.dry_run:
            import_run.package(directory, args.out_dir, args.sync_web)
        return

    if args.dry_run:
        for entry in selected:
            sub_dir = directory / entry["id"]
            prompt = build_prompt(run, entry, brief_text)
            provider, executed, cmd, _ = build_invocation(
                entry["model"], args.effort, prompt, sub_dir
            )
            print(
                f"[{entry['id']}] {entry['model']} ({entry['subject']}) -> {provider} / {executed}"
            )
            print(f"  cwd: {sub_dir}")
            print(f"  cmd: {format_command(cmd)}")
        return

    logs_dir = directory / "logs"
    lock = threading.Lock()
    failures = []
    by_id = {entry["id"]: entry for entry in submissions}

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [
            pool.submit(
                run_submission,
                directory,
                run,
                dict(entry),
                brief_text,
                args.effort,
                args.timeout,
                logs_dir,
            )
            for entry in selected
        ]
        for future in concurrent.futures.as_completed(futures):
            sub_id, provider, executed_model, error = future.result()
            if error:
                failures.append((sub_id, error))
                print(f"[{sub_id}] FAILED: {error}", file=sys.stderr, flush=True)
                continue
            with lock:
                by_id[sub_id]["provider"] = provider
                by_id[sub_id]["executedModel"] = executed_model
                import_run.atomic_write(run_file, import_run.pretty(run) + "\n")

    if failures:
        parser.exit(1, f"{len(failures)} submission(s) failed.\n")

    if args.package:
        try:
            import_run.package(directory, args.out_dir, args.sync_web)
        except (OSError, ValueError, subprocess.CalledProcessError) as error:
            parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
