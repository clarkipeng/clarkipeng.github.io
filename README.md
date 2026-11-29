# Clark Peng - Portfolio

This is my personal portfolio website built with **React**, **TypeScript**, **Tailwind CSS**, and **Vite**.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) to view it in the browser.

## Deployment

This site is set up to deploy via **GitHub Actions** to GitHub Pages.
Pushing to the `main` branch will trigger the build and deployment workflow defined in `.github/workflows/deploy-portfolio.yml`.

Ensure your repository Settings > Pages > Source is set to **GitHub Actions**.

## Project Structure

- `src/` - Source code
  - `components/` - UI components, including the theme shader
  - `desk/` - The homepage: one desk of cards (`/` and `/publications`)
  - `pages/` - The resume (`/resume`) and Smoke (`/smoke`) pages
  - `data/` - Configuration files
    - `siteData.ts` - **Edit this file to update content!** (Bio, Projects, Links)
    - `theme.ts` - Design system and colors
- `public/` - Static assets (images, PDFs)
- `resume/` - LaTeX sources: `ai.tex` is the resume the site links, `swe.tex` the SWE variant

## Resume

```bash
tectonic resume/ai.tex --outdir /tmp && cp /tmp/ai.pdf public/files/ClarkPengResearchResume.pdf
tectonic resume/swe.tex --outdir /tmp && cp /tmp/swe.pdf public/files/ClarkPengResume.pdf
```
