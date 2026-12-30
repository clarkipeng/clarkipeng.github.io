import { aboutParagraphs, experience, leadership, portfolioProjects, publications, siteConfig, socialLinks } from './siteData';

type PageMeta = {
  path: string;
  clientOnly?: boolean; // Serve a real HTML entry point, but keep browser-only views out of search.
  canonical?: string; // a page whose prerendered HTML is another page's names that page as the one to index
  title: string;
  description: string;
};

const site = siteConfig.website;
const personId = `${site}/#person`;
const absolute = (href: string) => (href.startsWith('/') ? `${site}${href}` : href);
export const urlOf = (path: string) => (path === '/' ? site : `${site}${path}`);

export const pages: PageMeta[] = [
  {
    path: '/',
    title: 'Clark Peng | CS at UCLA',
    description: 'Clark Peng is a computer science student at UCLA and co-founder and CTO of Catapult (YC S26). He builds simulations and games, and his research includes VideoPhy-2 (ICLR 2026).',
  },
  {
    path: '/publications',
    canonical: '/', // the same desk markup as /, turned to its research page
    title: 'Papers | Clark Peng',
    description: 'Papers by Clark Peng, including VideoPhy-2 at ICLR 2026 and DialectGen at the NeurIPS 2025 ResponsibleFM workshop.',
  },
  {
    path: '/resume',
    title: 'Resume | Clark Peng',
    description: 'Resume of Clark Peng, a computer science student at UCLA and co-founder and CTO of Catapult.',
  },
  {
    path: '/smoke',
    clientOnly: true,
    title: 'Smoke | Clark Peng',
    description: 'An interactive smoke simulation in dark mode.',
  },
];

// Old addresses that now live on the desk; GitHub Pages serves each a static page that sends it there at once.
// The portfolio-N pages are the old Jekyll site's 4D Suika and VideoPhy-2 pages, which Google still lists.
export const redirects = [
  { path: '/portfolio', to: '/' },
  { path: '/desk', to: '/' },
  { path: '/portfolio/portfolio-1', to: '/' },
  { path: '/portfolio/portfolio-2', to: '/publications' },
];

// Each page loads one font stylesheet; two Inter sheets would fight over the same faces. The site's is the default in
// index.html. The desk's (/ and /publications) adds Inter's optical-size axis (the name takes the display cut) and
// Caveat for its notes.
const siteFontsUrl = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
export const deskFontsUrl =
  'https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..800&family=Caveat:wght@500;700&display=swap';
const fontsUrl = (path: string) => (path === '/' || path === '/publications' ? deskFontsUrl : siteFontsUrl);

export const pageMeta = (path: string) => pages.find((page) => page.path === path) ?? pages[0];

const person = {
  '@type': 'Person',
  '@id': personId,
  name: siteConfig.name,
  url: site,
  image: absolute(siteConfig.avatarUrl),
  jobTitle: 'Computer science student',
  description: pages[0].description,
  affiliation: [
    { '@type': 'CollegeOrUniversity', name: 'University of California, Los Angeles', url: 'https://www.ucla.edu' },
    { '@type': 'Organization', name: 'Catapult', url: 'https://playcatapult.io' },
  ],
  sameAs: socialLinks.map((link) => link.href),
};

const scholarlyArticles = publications.map((pub) => ({
  '@type': 'ScholarlyArticle',
  headline: pub.title,
  url: pub.paperUrl,
  datePublished: pub.date,
  description: pub.abstract,
  author: pub.authors.split(', ').map((name) => (name === siteConfig.name ? { '@id': personId } : { '@type': 'Person', name })),
}));

const structuredData = (path: string, modified: string) => {
  const meta = pageMeta(path);
  const graph: object[] = [
    { '@type': 'WebSite', '@id': `${site}/#website`, url: site, name: siteConfig.name, publisher: { '@id': personId } },
    person,
  ];

  if (path === '/') graph.push({ '@type': 'ProfilePage', url: site, name: meta.title, dateModified: modified, mainEntity: { '@id': personId } });
  if (path === '/' || path === '/publications') graph.push(...scholarlyArticles);

  return { '@context': 'https://schema.org', '@graph': graph };
};

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// modified: the date of the last commit to the site's source (scripts/prerender.mjs).
export const renderHead = (path: string, modified: string) => {
  const meta = pageMeta(path);
  const url = urlOf(meta.canonical ?? path);
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const json = JSON.stringify(structuredData(path, modified)).replace(/</g, '\\u003c');

  return `<title>${title}</title>${meta.clientOnly ? '\n    <meta name="robots" content="noindex" />' : ''}
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:type" content="${path === '/' ? 'profile' : 'website'}" />
    <meta property="og:site_name" content="${siteConfig.name}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${absolute(siteConfig.ogImageUrl)}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="Clark Peng's desk of simulations, games, and AI research" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:site" content="@clarkipeng" />
    <meta name="twitter:image" content="${absolute(siteConfig.ogImageUrl)}" />
    <script type="application/ld+json">${json}</script>
    <link rel="stylesheet" href="${escapeHtml(fontsUrl(path))}" />`;
};

export const llmsText = () => {
  const lines = [
    `# ${siteConfig.name}`,
    '',
    `> ${pages[0].description}`,
    '',
    ...aboutParagraphs.flatMap((paragraph) => [paragraph, '']),
    '## Experience',
    '',
    ...experience.map((job) => `- ${job.role}, ${job.company} (${job.period}): ${job.description}`),
    '',
    '## Activities',
    '',
    ...leadership.map((item) => `- ${item.title}, ${item.role} (${item.period}): ${item.description}`),
    '',
    '## Papers',
    '',
    ...publications.map((pub) => `- [${pub.title}](${pub.paperUrl}). ${pub.authors}. ${pub.venue}.`),
    '',
    '## Projects',
    '',
    ...portfolioProjects.map((project) => `- [${project.title}](${project.links[0].href}) (${project.year}): ${project.description}`),
    '',
    '## Links',
    '',
    `- [Resume (PDF)](${absolute(siteConfig.resumeUrl)})`,
    ...socialLinks.map((link) => `- [${link.label}](${link.href})`),
  ];

  return `${lines.join('\n')}\n`;
};
