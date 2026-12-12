// SPDX-License-Identifier: AGPL-3.0-only

// Builds docs/ into the site at https://docs.axti.me (issue #128). The guides stay plain
// Markdown so they read the same on GitHub; anything only the site needs lives here.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitepress';

// Matches GITHUB_REPO in server/src/project.js. The docs site isn't part of the app, so it
// doesn't import it.
const REPO_URL = 'https://github.com/AXtime/axtime-rm';
const SITE_URL = 'https://docs.axti.me';

/**
 * A guide's first paragraph as plain text, for its meta description (what search results and
 * AI answers quote). Guides have no front matter, so they read the same on GitHub; a page that
 * sets `description:` in front matter keeps it. Undefined when the guide opens with a heading.
 * @param {string} file the guide's path under docs/
 * @returns {string | undefined}
 */
function firstParagraph(file) {
  const lines = readFileSync(path.join(import.meta.dirname, '..', file), 'utf8').split('\n');
  const start = lines.findIndex((line, i) => i > 0 && line.trim() !== '');
  if (start < 0 || /^[#|>`<-]/.test(lines[start])) return undefined;
  const end = lines.findIndex((line, i) => i > start && line.trim() === '');
  const text = lines
    .slice(start, end < 0 ? undefined : end)
    .join(' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 200 ? `${text.slice(0, 197).replace(/\s+\S*$/, '')}…` : text;
}

/**
 * Guides link to files outside docs/ (CONTRIBUTING.md, conversion/…) with relative paths that
 * work on GitHub. The site doesn't have those pages, so point them at the file on GitHub.
 * @param {import('markdown-it')} md
 */
function repoLinks(md) {
  md.core.ruler.push('axtime_repo_links', (state) => {
    const page = state.env.relativePath;
    if (!page) return;
    for (const block of state.tokens) {
      for (const token of block.children ?? []) {
        if (token.type !== 'link_open') continue;
        const href = token.attrGet('href');
        if (!href?.startsWith('../')) continue;
        const target = path.posix.normalize(
          path.posix.join('docs', path.posix.dirname(page), href),
        );
        if (target.startsWith('docs/') || target.startsWith('..')) continue;
        const kind = target.endsWith('/') ? 'tree' : 'blob';
        token.attrSet('href', `${REPO_URL}/${kind}/main/${target}`);
      }
    }
  });
}

export default defineConfig({
  title: 'AXti.me RM',
  titleTemplate: ':title · AXti.me RM docs',
  description:
    'Guides for AXti.me RM: offline registration, timing and live results for autocross.',
  lang: 'en-US',
  cleanUrls: true,
  lastUpdated: true,
  // README.md is the folder's index on GitHub; the site's home page is index.md.
  srcExclude: ['README.md'],
  sitemap: { hostname: SITE_URL },
  // Search engines and AI assistants: a description from each guide's first paragraph, and a
  // canonical URL and share card (Open Graph) on every page. robots.txt and llms.txt are in
  // docs/public.
  transformPageData(pageData) {
    if (pageData.frontmatter.description || pageData.frontmatter.layout === 'home') return;
    const description = firstParagraph(pageData.relativePath);
    if (description) pageData.description = description;
  },
  transformHead({ pageData, siteData }) {
    const page = pageData.relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '');
    const url = `${SITE_URL}/${page}`;
    const title =
      pageData.frontmatter.layout === 'home' || !pageData.title
        ? pageData.title || siteData.title
        : `${pageData.title} · AXti.me RM docs`;
    return [
      ['link', { rel: 'canonical', href: url }],
      ['meta', { property: 'og:type', content: 'website' }],
      ['meta', { property: 'og:site_name', content: 'AXti.me RM docs' }],
      ['meta', { property: 'og:title', content: title }],
      [
        'meta',
        { property: 'og:description', content: pageData.description || siteData.description },
      ],
      ['meta', { property: 'og:url', content: url }],
      ['meta', { property: 'og:image', content: `${SITE_URL}/axtime-share.png` }],
      ['meta', { property: 'og:image:width', content: '1200' }],
      ['meta', { property: 'og:image:height', content: '630' }],
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ];
  },
  head: [
    ['link', { rel: 'icon', href: '/favicon.ico', sizes: 'any' }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32x32.png' }],
    ['link', { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }],
    ['meta', { name: 'theme-color', content: '#c2410c' }],
    // Cloudflare Web Analytics (cookieless page-view counts), counted under the axti.me site
    // in Cloudflare. The token is public. This is only on the hosted docs site: the app itself
    // stays offline with no analytics (AGENTS.md §2.2).
    [
      'script',
      {
        type: 'module',
        src: 'https://static.cloudflareinsights.com/beacon.min.js',
        'data-cf-beacon': '{"token": "78ee8b85d3674f78b25f35e97a48ebff"}',
      },
    ],
  ],
  markdown: { config: repoLinks },
  themeConfig: {
    logo: { src: '/axtime-logo.png', alt: 'AXti.me' },
    siteTitle: 'RM docs',
    nav: [
      { text: 'Quick start', link: '/quick-start' },
      { text: 'Features', link: '/features' },
      { text: 'Downloads', link: `${REPO_URL}/releases` },
      { text: 'Live results', link: 'https://live.axti.me' },
      { text: 'axti.me', link: 'https://axti.me' },
    ],
    sidebar: [
      {
        text: 'Get started',
        items: [
          { text: 'Quick start', link: '/quick-start' },
          { text: 'Raspberry Pi', link: '/raspberry-pi' },
          { text: 'Event-day network', link: '/event-network' },
          { text: 'Timing hardware', link: '/timing-hardware' },
          { text: 'The demo club', link: '/demo' },
        ],
      },
      {
        text: 'Running events',
        items: [
          { text: 'Features by screen', link: '/features' },
          { text: 'Results exports', link: '/exports' },
          { text: 'Multi-day events', link: '/multi-day-events' },
          { text: 'Backup and restore', link: '/backup-restore' },
          { text: 'Troubleshooting', link: '/troubleshooting' },
        ],
      },
      {
        text: 'New releases',
        items: [
          { text: 'Upgrading', link: '/upgrading' },
          { text: 'Moving from RM 2.x', link: '/moving-from-rm2' },
        ],
      },
      {
        text: 'Testing a machine',
        collapsed: true,
        items: [
          { text: 'Benchmarks and hardware checks', link: '/benchmarks' },
          { text: 'Race-day load test', link: '/load-test' },
        ],
      },
      {
        text: 'For app developers',
        collapsed: true,
        items: [{ text: 'Connecting an app', link: '/app-api' }],
      },
    ],
    outline: { level: [2, 3] },
    search: { provider: 'local' },
    editLink: {
      pattern: `${REPO_URL}/edit/main/docs/:path`,
      text: 'Suggest a change to this page',
    },
    socialLinks: [{ icon: 'github', link: REPO_URL }],
    footer: {
      message: `AXti.me RM is free software under the <a href="${REPO_URL}/blob/main/LICENSE">AGPL-3.0</a>.`,
      copyright:
        '<a href="https://axti.me">axti.me</a> · <a href="https://live.axti.me">Live results</a> · <a href="https://github.com/AXtime/axtime-rm">GitHub</a>',
    },
  },
});
