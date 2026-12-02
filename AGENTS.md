# AGENTS.md

Mechanics for the PI's personal site and resume; judgment is in TASTE.md and facts about the PI in FACTS.md.

- Run with `npm install` and `npm run dev`. `npm run build` (which also prerenders) and `npm run lint` must pass; the known baseline is two pre-existing `Smoke.tsx` hook warnings.
- Pushing to `main` deploys the public site (`.github/workflows/deploy-portfolio.yml`), so commit or push to `main` only with the PI's OK. Experiments live on `experiment/*` branches off `main`; archive the old `main` before a major swap.
- The resume the site links (`siteConfig.resumeUrl`) is built from `resume/ai.tex`; README "Resume" has the commands.

## Desk clips

- Hover clips live in `public/desk-media/`, listed per card in `clips.json`. `npm run check:clips` enforces the format below, and CI runs it before every deploy.
- Format: 1200x800, 30 fps (60 for fast motion), 5 to 12 s, H.264 High `yuv420p`, BT.709 tagged, no audio, at most 2 MB. A card rests on its cover, a composed still, or without one on its poster, frame 0 of its first clip; `desk.html` shows the same image. Paper figures (vp2, pdfr) keep their own size, frame rate and length.
- Encode with `-an -c:v libx264 -profile:v high -preset slow -crf 23 -maxrate 2M -bufsize 4M -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -movflags +faststart`, and end the filter chain with `setparams=color_primaries=bt709:color_trc=bt709` (ffmpeg 8 leaves primaries and transfer untagged otherwise).
- Real footage only. Shots are joined by 250 ms dissolves, never hard cuts. The first and last half second stay calm. No text or UI in frame.
- Every clip comes from committed code in its project's repo, run with one command that resumes where it stopped:

| Card | Repo | Command |
| --- | --- | --- |
| ray | RayTraceModel | `desk/clip.sh sweep` (`accum` and `bounces` for the alternates) |
| arena | producer-arena | `uv run --with-editable <fl-studio-mcp>/mcp-server tools/trailer/trailer.py <out dir>` (also cuts the trailer) |
| suika | 4dsuika | `make build && make site-clips` |
| sine | FiatLudum | `Tools/Capture/site-clips.sh` |
| rl | RLHandTargetProject | `tools/showcase/site-clips.sh` |
| catapult | catapult-games | `bun scripts/trailer/launch.ts all` (also cuts the launch trailer) |
| slime | SlimeSim3D | `Tools/Capture/site-clips.sh` |
