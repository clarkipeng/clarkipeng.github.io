// Writes static HTML for each public route so crawlers that do not run JavaScript see real content.
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const ssrDir = 'dist-ssr';
const { pages, redirects, render, renderHead, llmsText, urlOf } = await import(pathToFileURL(`${ssrDir}/entry-server.js`).href);
const template = readFileSync('dist/index.html', 'utf8');
// The last change to what the site serves (not a build date, which moves on every deploy): sitemap lastmod and the
// profile's dateModified. CI checks out full history so this isn't just the head commit.
const modified = execSync('git log -1 --format=%cI -- src public index.html', { encoding: 'utf8' }).trim();
// Google reads dateModified as a full ISO 8601 date-time and flags a bare date.
if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|[+-]\d\d:\d\d)$/.test(modified)) throw new Error(`dateModified is not an ISO 8601 date-time: ${modified}`);

const pageFile = (path) => (path === '/' ? 'dist/index.html' : `dist${path}.html`);
for (const { path, clientOnly } of pages) {
  const html = template
    .replace(/<!--seo-->[\s\S]*?<!--\/seo-->/, renderHead(path, modified))
    .replace('<div id="root"></div>', `<div id="root">${clientOnly ? '' : render(path)}</div>`);
  writeFileSync(pageFile(path), html);
}

// Client navigation can hide broken direct links. GitHub Pages needs a file for every linked route.
const site = new URL(urlOf('/'));
for (const { path } of pages) {
  const html = readFileSync(pageFile(path), 'utf8');
  for (const [, href] of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/gi)) {
    const link = new URL(href, urlOf(path));
    if (link.origin !== site.origin) continue;
    const target = decodeURIComponent(link.pathname);
    if (![pageFile(target), `dist${target}`].some((file) => statSync(file, { throwIfNoEntry: false })?.isFile())) {
      throw new Error(`${path} links to ${target}, which has no static file`);
    }
  }
}

// Old addresses: a tiny page that replaces itself with the new one before anything loads. Google reads an instant
// meta refresh as a permanent redirect; a noindex beside it would be a second, conflicting signal.
// Each is written as both path.html and path/index.html, so it holds with or without a trailing slash, and beside a
// folder of the same name (/portfolio and /portfolio/portfolio-1).
for (const { path, to } of redirects) {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Clark Peng</title>
<link rel="canonical" href="${urlOf(pages.find((page) => page.path === to)?.canonical ?? to)}">
<meta http-equiv="refresh" content="0; url=${to}">
<script>location.replace(${JSON.stringify(to)} + location.search);</script>
</head><body><a href="${to}">Clark Peng</a></body></html>
`;
  for (const file of [`dist${path}.html`, `dist${path}/index.html`]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, html);
  }
}

const urls = pages
  .filter((page) => !page.canonical && !page.clientOnly)
  .map(({ path }) => `  <url><loc>${urlOf(path)}</loc><lastmod>${modified}</lastmod></url>`)
  .join('\n');
writeFileSync('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
writeFileSync('dist/llms.txt', llmsText());
rmSync(ssrDir, { recursive: true, force: true });
console.log(`prerendered ${pages.length} pages and ${redirects.length} redirects`);
