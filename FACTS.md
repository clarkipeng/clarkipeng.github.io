# Facts

Verified facts about Clark for the site and resume; the rules for using them are in TASTE.md.

## Identity

- UCLA computer science B.S., expected June 2028; GPA 3.95/4.00 (transcript, 2026-11-14).
- U.S. citizen (July 2026 YC application).
- In Clark's words: "I am interested in building, AI research, game dev, and simulations. I also co-run ACM AI!" (2026-11-19).
- X handle: clarkipeng.
- External checks of x.com/clarkipeng may fail because X access is blocked in some environments; the URL is still correct.

## Catapult

- Co-founder and CTO of Catapult (Y Combinator S26), https://playcatapult.io, from June 2026 to present.
- The company is Catapult, never "Catapult Games."
- Catapult pivoted from multiplayer games to Music Arena (https://musicarena.io), where AI models produce music in FL Studio and people vote.
- Clark built the first Music Arena version (producer-arena), its FL Studio plugin/MCP engine, and flpkit on PyPI; Alan Song wrote most of the current musicarena.io app.
- Clark built the game API behind Catapult's benchmark: 19 frontier LLMs from 7 labs, 1K agent games and 257M tokens of reproducible gameplay data.
- Catapult's multiplayer platform has 30 games and idempotent moves for safe retries and reconnection.
- Clark started and wrote most of its room runtime, Cloudflare Durable Objects and Postgres hosting, and game test harness.
- He also built its change-aware CI and reviewed squash-merge flow.
- Production usage from a read-only query on 2026-11-15: 100 player accounts from July 6 through October 12, 525 game rooms across 12 games and 171 ranked matches.
- That usage was small and partly team testing; neither it, Music Arena's 250 votes nor flpkit downloads are resume-worthy.
- Catapult hover clip (2026-11-28): Coop, then a pull-back to a wall of all 30 games and back in. Each game is one seeded bot match recorded offline and replayed in the real game client; the wall tiles start at different points of those recordings. They are separate matches, not run at the same time, so never caption it as concurrent games or attach a count. The card still rests on its Imposter benchmark cover.
- Catapult platform stack: TypeScript, React, Bun/Node.js, PostgreSQL and Cloudflare Workers/Durable Objects, verified from local manifests and `docs/ARCHITECTURE.md`.
- The current platform focuses on human multiplayer games; model research lives separately in `catapult-research`, so the benchmark is past work rather than the current product definition.

## Work

- Camfer internship dates: August through December 2025.
- Camfer's goal was getting information into Qwen2.5-VL and Qwen3-VL through mid-training and post-training for instruction following.
- Clark made training 10x faster through multimodal sequence packing and data preparation, with further gains from FlashAttention-3, Triton, quantization and FSDP tuning.
- He built a sharded synthetic-data pipeline that made 600M+ tokens from 800K CAD parts, covering 60% of pre-training data and all SFT data.
- Adding Onshape support doubled the addressable user base.
- He built asynchronous EC2 rollouts for model error correction and a SolidWorks/Onshape replay layer that caught dozens of errors missed by integration tests (confirmed 2026-11-14).
- "Text-to-CAD models" is an accurate one-line summary (2026-11-25).
- Scale AI intern (Nov 2024 - Aug 2025): authored 100+ expert competitive-programming solutions used as training data for LLMs at frontier labs (not coding-only); later designed judges and rubrics for RL evaluation of coding agents; built deterministic Docker environments; small contribution to Humanity's Last Exam.

## Research

- VideoPhy-2 was accepted to ICLR 2026 and won Best Paper at the ICML 2025 World Models Workshop.
- Clark is co-first author with Hritik Bansal and Yonatan Bitton, per the ICLR talk slides.
- The benchmark has about 3,940 prompts across 197 physical actions and evaluates seven models: five open and two closed.
- Clark built its data-generation pipeline, expanded it 6x, built its automated evaluator and generated all 6,800 videos.
- For the open models, he cloned and quantized their repositories and parallelized inference with Ray and Ring/Ulysses sequence parallelism; he generated Sora and Ray2 videos by hand.
- He ran VLM captioning and trained VideoPhy-2-AutoEval, which outperforms Gemini-2.0-Flash-Exp with 81% and 236% relative correlation gains.
- Semantic Scholar listed 175 citations in November 2026.
- UCLA NLP: all three are separate projects under the same advisor, each led by a different PhD student: (1) routing-alignment training across many MoE models (small and large, including Phi, Granite, Qwen3.5-VL-30B) - interventions for robustness to new languages with better sample efficiency; Clark packed teacher and student batches here; now a paper, "Cross-Lingual Alignment for Decoder-Only Models using MoE Routers" (Lucas Bandarkar, Clark Peng, ..., Nanyun Peng; Clark is second author); the batch packing made training 2.1x faster on the same GPU (measured; Clark confirmed 2026-11-14) and the team adopted it as default; (2) DialectGen (dialect robustness in image and video generation; ResponsibleFM workshop, NeurIPS 2025); (3) VideoPhy-2. Harvey Mudd's packing is a separate, different technique - do not merge details between them.
- Harvey Mudd Music Retrieval Lab: MusicGen steering research across 1M+ audio datapoints.
- Clark proposed self-distillation and DPO adaptations for mechanistic steering rather than only benchmarking existing methods.
- Both HMC and UCLA NLP routing work involved packing, but they are different techniques on different projects; never merge their details or numbers.
- Papers on arXiv (checked 2026-11-18): MoE router paper is arXiv 2610.01921 (Oct 2026); "Variable-Rate Harmonic-Percussive Time-Scale Modification with Real-Time Playback in Python" (Sayema Lubis, Clark Peng, Jared Carreño, TJ Tsai; HMC MIR lab; arXiv 2609.18999, Jul 2026; code HMC-MIR/TSMRealTime); the event-detection paper (arXiv 2408.12792) was retitled in v2 to "Boundary Density Likelihood for Direct Event-Time Supervision". Humanity's Last Exam stays off the site.

## Leadership and competitions

- ACM AI at UCLA: Co-President; 800+ members, 40 officers, events with thousands of participants, secured club sponsors; research tracks and ML hackathons (confirmed by Clark, 2026-11-25).
- Kaggle is past activity; Clark no longer competes (2026-11-19). Top 1% competitor, top-100 notebooks, 5+ gold notebooks with 20k+ forks. His probability-density regression framework was adopted by nearly all top-scoring solutions in the 1,877-team Child Mind Institute sleep-detection competition; it earned a Silver Medal and became a first-author paper. The method began as a Kaggle notebook, and Clark was already top 1% then (2026-11-25).
- ICPC Southern California Regional Top 10 (November 2024, confirmed 2026-11-25); USACO Platinum; USAPhO Silver.
- Codeforces handle werus23; Expert, maximum rating 1720 as of June 2026.

## Projects

- Graphics projects: C++/OpenGL 4D game engine with BVHs, Verlet physics and custom shaders; GPU slime simulation with 1M agents at 120 FPS; C++ raytracers for image and audio propagation.
- The linked RayTraceModel repo is light only and was Clark's first renderer, where he fell in love with graphics and simulation (2026-11-19). Its site card never claims sound (2026-11-25).
- RLHandTargetProject is a simulated arm, not a robot. Clark built its Blender model and trained it in Unity in 2022; it took 50+ attempts and weeks of reward tuning (2026-11-25 and 2026-11-26).
- SlimeSim3D was inspired by Sebastian Lague; the site background is its 2D version (2026-11-26). The slime simulation is built in Unity (2026-11-24).
- Sine Oculus: game for UCLA Fiat Ludum 2025 (72-hour jam, Apr 12-15, 2025, 27 entries), by Lanzalot, Abignerd1, and werus23 (Clark; credited for programming and shaders, with Rahul, Kevin, and Bill); https://lanzalot.itch.io/sine-oculus; playable in the browser (Unity). Placement unknown: do not claim a rank. Other projects that may join the site later: LaserGame and Lightroom (local workspaces and Agentworld gallery renders exist; get facts from those or the PI before writing copy).

## Additional background

- Clark was about to join Modular before Catapult and wrote practice GPU kernels in Mojo/CUDA. This establishes familiarity, not production kernel ownership.
- DialectGen's desk copy, "a benchmark for dialect prompts and a way to fix it," is accurate (2026-11-24).
