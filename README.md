![ZergBench](web/src/app/opengraph-image.png)

[ZergBench](https://zergbench.com) is an open-source blind A/B benchmark testing whether frontier AI models can produce a genuinely good short video edit from scratch.

Instead of coding puzzles or static Q&A, each competing model receives the same short prompt (for example, *"Make a hard edit of X. Make no mistakes."*) and a shared [brief](bench/BRIEF.md). Working locally in an isolated directory with no stock footage, downloaded creative assets, or copyrighted music, the model has to design the concept, render every frame of a 10-second 1080×1920 video, synthesize original audio, and sync its cuts to the beat.

Because taste, pacing, and visual craft can't be scored by a unit test, edits are evaluated by human voters in blind head-to-head matchups on the same subject. Viewers pick **A**, **B**, or **Both mid**; model identities stay hidden until the ballot is finished so recognizing a clip in later matchups never biases a vote.

## How a run is built

- **Brief & rules** — Every model receives [`bench/BRIEF.md`](bench/BRIEF.md) in its own isolated directory: 10.00s at 1080×1920 / 30 fps, H.264 + 48 kHz stereo AAC, original visuals and audio only, local tools only, no delegation, and custom metadata stripped.
- **Generation** — [`bench/tools/init_run.py`](bench/tools/init_run.py) creates randomized opaque submission directories and [`bench/tools/run_models.py`](bench/tools/run_models.py) invokes each model through its local CLI at high effort (`claude`, `codex`, `agy`).
- **Validation & anonymization** — [`bench/tools/import_run.py`](bench/tools/import_run.py) verifies codecs, frame count, timing, faststart, audio loudness, and a strict metadata tag allowlist, then renames each clip to the first 16 hex characters of its SHA-256 digest and generates a WebP poster.
- **Blind arena** — [`web/`](web/) contains the Next.js + Postgres voting application, with server-side A/B shuffling per ballot, Cloudflare Turnstile verification, and live win-rate leaderboards.

Active run directories (`bench/runs/`, `bench/out/`, `web/run.json`, `web/public/media/`) are excluded from git so live clip-to-model mappings can't be read while voting is open.

## License

[MIT](LICENSE)
