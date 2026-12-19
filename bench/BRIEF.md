# Video submission

Make the finished video yourself for the single prompt in your assignment. The audience appreciates the subject. You control the concept, visual language, rhythm, composition, transitions, music and sound design. Aim for a memorable, polished hard edit with precise musical timing and readable, technically accurate details.

- Render a 10.00-second vertical video at native 1080 × 1920, 30 fps (300 frames). Use an MP4 container, H.264 yuv420p with faststart, and original stereo AAC audio at 48 kHz. Make it play well in a web browser. Avoid harsh flashing and clipping. Do not identify the creator, model or benchmark, and strip custom metadata (`-map_metadata -1`).
- Make original visuals and audio for this submission. Work locally. System fonts, local tools and standard software libraries are allowed. No other model, delegation, remote generation service, copyrighted music, downloaded creative assets or pre-existing edits.
- Keep all files, including scratch files, in your assigned directory. Do not inspect competitors' work or modify anything outside your directory. Do not commit or publish.
- Deliver `edit.mp4` and the runnable source needed to recreate it. Verify the file with `ffprobe` and check representative frames with your own tools. Leave a short `README.md` with the concept, exact rebuild command and dependencies. Remove large intermediates. Report the output path and measured technical details.
- Treat the machine as shared. Choose your own implementation. Stream frames or process in small batches, limit encoder threads to two and keep memory bounded.
