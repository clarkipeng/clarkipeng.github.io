# Taste

Read `~/.agentworld/lab/taste.md` first; this file refines it for this repo.

## Voice

- Show personality, not a list of facts: enthusiastic, casual and human, with no emoji and nothing oversold ("just say I co-run ACM AI"). The PI's own words (the "Interests" line in FACTS.md) set the voice.
- Say what a thing is and what it did, never its ingredient list ("with BVHs, Verlet sphere physics, and a custom shader"), buzzwords (agent counts, GPU models, "H100"), parenthetical asides ("30B MoE (3B active)") or consulting-speak ("like-for-like workload", "end-to-end throughput"). Name models by their real shorthand ("Qwen3.5-VL-30B"); venues and awards go in their own clause.
- No redundancy at any scale: nothing already visible on the page, and nothing a heading already says (under a "UCLA ACM AI" heading the bullet says "Run ACM AI's...").
- No self-evaluation ("strong research footprint", "novel", "award-winning"): let facts establish it, with plain verbs (built, developed, ran - not discovered).
- Numbers need denominators and context or they get cut. Never cite code volume (lines, files, packages, tests); say what the thing does.
- Every claim must survive an interviewer probing it; delete one whose check would embarrass (aggregate citations from 1000+ author papers, "validated when Meta published the same thing").
- Do not dress responsibilities as accomplishments or invent outcomes; with no result, state the activity plainly. One accomplishment per slot; supporting honors compress into headings or footers.
- Resume skills are interview promises: list only tools the PI has used enough to defend.
- Before finishing a writing pass, reread every line asking "would a human write this?" and rewrite what reads like an LLM (parallel clause stacks, qualifier stacks) shorter.

## Facts

- Facts live in FACTS.md. Never invent or infer one: check local repos and existing records first, then ask the PI. Mixing details between projects (Harvey Mudd's batch packing on UCLA NLP) is the worst failure mode. A dependency establishes a project's stack, not personal proficiency in every library.
- When the PI corrects a fact, update FACTS.md at once.
- No email address anywhere on the site: no mailto, no contact field, not in structured data or llms.txt (the PI, 2026-11-17). The linked resume PDF may show it.

## Look

- Minimal, in Inter. The default theme is the tuned minimal "K" slime look with mild colours.
- Every card keeps its own shape with its longest side at one shared cap, and the same size inside and outside the deck (it only turns upright to stack); the sticky note keeps its own small size.
- Motion is smooth and continuous in time and space: choppy trails, flicker, dark bars, mistimed transitions or cursor-aligned artifacts are broken, so fix or revert.
- One invariant per behavior (Smoke appears iff its local area is dark enough), with hysteresis instead of threshold flicker.
- The theme transition is a WebGPU slime-agent diffusion shader (WebGL fallback) whose field moves monotonically toward the target colour, and text and background derive from that same field. React owns theme state sparsely and the shader owns the simulation; shader-driven UI emits low-frequency events and never restarts it.
- The theme icon sits mid-right, borderless. The Smoke nav link is white and non-clickable in light mode, and shows in dark mode only once the field reaches it.
- On hover, a card's thumbnail fades into its video.
- The resume page shows only the PDF; phones get a link instead, since mobile browsers render PDF iframes as one page.
- No sound. Don't run the simulation on hidden pages.
- Check desktop and mobile, light and dark, pixel by pixel before finishing.
