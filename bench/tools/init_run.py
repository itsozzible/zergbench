"""Create a private run and print one assignment per submission."""

import argparse
import json
import random
import re
import shutil
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from string import ascii_lowercase

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT.parent / "web"
PROMPT = "Make a hard edit of {subject}. Make no mistakes."
DESCRIPTION = "Each model created its own visuals and soundtrack for a {seconds}-second vertical video."


def known_models(web_dir=WEB):
    """Read known model IDs from web/src/arena/models.ts when available."""
    models_file = web_dir / "src" / "arena" / "models.ts"
    if not models_file.is_file():
        return None
    found = set(
        re.findall(r"\{\s*id:\s*['\"]([^'\"]+)['\"]", models_file.read_text("utf-8"))
    )
    return found or None


def parse_seconds(raw):
    try:
        value = Decimal(raw)
    except InvalidOperation as error:
        raise argparse.ArgumentTypeError(f"invalid seconds: {raw!r}") from error
    if not value.is_finite():
        raise argparse.ArgumentTypeError(f"invalid seconds: {raw!r}")
    return value


def submission_id(number):
    letters, digits = divmod(number, 100)
    first, second = divmod(letters, 26)
    return f"{ascii_lowercase[first]}{ascii_lowercase[second]}{digits:02d}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run_id")
    parser.add_argument("--subjects", nargs="+", required=True, type=str.strip)
    parser.add_argument("--models", nargs="+", required=True, type=str.strip)
    parser.add_argument("--prompt", default=PROMPT, help="Template with {subject}")
    parser.add_argument(
        "--description", default=DESCRIPTION, help="Template with {seconds}"
    )
    parser.add_argument("--seconds", type=parse_seconds, default=Decimal(10))
    parser.add_argument("--width", type=int, default=1080)
    parser.add_argument("--height", type=int, default=1920)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--date", type=date.fromisoformat, default=date.today())
    parser.add_argument("--runs-dir", type=Path, default=ROOT / "runs")
    parser.add_argument("--seed", type=int, help="Reproduce IDs in tests")
    args = parser.parse_args()

    if not re.fullmatch("[a-z0-9][a-z0-9-]*", args.run_id):
        parser.error("invalid run ID (expected [a-z0-9][a-z0-9-]*)")
    if (
        len(args.models) < 2
        or not all(args.models)
        or len(set(args.models)) != len(args.models)
    ):
        parser.error("provide at least two distinct model IDs")
    registry = known_models()
    if registry is not None:
        unknown = [model for model in args.models if model not in registry]
        if unknown:
            known = ", ".join(sorted(registry))
            parser.error(
                f"unknown model ID(s): {', '.join(unknown)} (known in web/src/arena/models.ts: {known})"
            )
    if len(set(args.subjects)) != len(args.subjects) or not all(
        1 <= len(subject) <= 60 for subject in args.subjects
    ):
        parser.error("provide distinct subjects of 1 to 60 characters")
    if (
        not Decimal(0) < args.seconds <= Decimal(600)
        or args.fps <= 0
        or (args.seconds * args.fps) % 1 != 0
    ):
        parser.error("use up to 600 seconds and a positive fps yielding whole frames")
    if any(size <= 0 or size % 2 for size in (args.width, args.height)):
        parser.error("yuv420p needs positive even dimensions")

    seconds = int(args.seconds) if args.seconds % 1 == 0 else float(args.seconds)
    assignment = (
        "Follow BRIEF.md. Work only in the assigned directory {id}/. " + args.prompt
    )
    try:
        description = args.description.format(seconds=seconds)
        lines = [description, *(args.prompt.format(subject=s) for s in args.subjects)]
    except (KeyError, IndexError, AttributeError, ValueError) as error:
        parser.error(f"invalid template: {error}")
    if any(not 1 <= len(line.strip()) <= 400 for line in lines):
        parser.error("the description and each prompt must be 1 to 400 characters")

    count = len(args.subjects) * len(args.models)
    population = range(26 * 26 * 100)
    if count > len(population):
        parser.error("too many submissions for four-character IDs")
    rng = random.SystemRandom() if args.seed is None else random.Random(args.seed)
    numbers = iter(rng.sample(population, count))
    submissions = [
        {
            "id": submission_id(next(numbers)),
            "subject": subject,
            "model": model,
            "executedModel": None,
            "provider": None,
        }
        for subject in args.subjects
        for model in args.models
    ]
    run = {
        "id": args.run_id,
        "date": args.date.isoformat(),
        "brief": "BRIEF.md",
        "prompt": args.prompt,
        "description": description,
        "format": {
            "seconds": seconds,
            "width": args.width,
            "height": args.height,
            "fps": args.fps,
        },
        "assignment": assignment,
        "submissions": submissions,
    }

    directory = args.runs_dir / args.run_id
    try:
        directory.mkdir(parents=True)
    except FileExistsError:
        parser.error(f"{directory} already exists")
    except OSError as error:
        parser.exit(1, f"Cannot create {directory}: {error}\n")
    try:
        shutil.copyfile(ROOT / "BRIEF.md", directory / run["brief"])
        for entry in submissions:
            (directory / entry["id"]).mkdir()
        (directory / "run.json").write_text(
            json.dumps(run, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
    except OSError as error:
        parser.exit(1, f"Cannot initialize {directory}: {error}\n")
    for entry in submissions:
        print(f"[{entry['id']}] {entry['model']}")
        print(assignment.format(**entry))


if __name__ == "__main__":
    main()
