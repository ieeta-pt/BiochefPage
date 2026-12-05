// Builds /llms-full.txt from the pages this build has just written, so it can
// never drift from the site: every page's <main> is turned into plain Markdown.
// The input is this site's own HTML, so a small tokenizer is enough.
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = 'https://home.biochef.app';
const SKIP_TAGS = new Set(['script', 'style', 'svg', 'video', 'audio', 'noscript', 'template', 'select', 'button', 'form', 'input', 'nav', 'img', 'picture']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'figure', 'figcaption', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'details', 'summary', 'main', 'aside', 'br']);
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr', 'area', 'base', 'col', 'embed', 'param', 'track']);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rarr: '→', larr: '←', middot: '·', mdash: '-', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', times: '×', copy: '©' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()] ?? m;
  });

function attrs(raw) {
  const out = {};
  for (const m of raw.matchAll(/([:\w-]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+))?/g)) out[m[1].toLowerCase()] = decode(m[3] ?? m[4] ?? m[2] ?? '');
  return out;
}

function toMarkdown(html) {
  const main = html.match(/<main[^>]*>([\s\S]*)<\/main>/i);
  if (!main) return '';
  const src = main[1];
  let out = '';
  let skip = 0;
  const stack = [];
  const lists = [];
  let pre = 0;
  let link = null;
  let boundary = false;
  const nl = (n = 1) => {
    if (/(^|\n)\s*(- |\d+\. )$/.test(out)) return; // just opened a list item
    const trailing = out.match(/\n*$/)[0].length;
    if (trailing < n) out += '\n'.repeat(n - trailing);
  };
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g;
  for (const m of src.matchAll(re)) {
    if (m[0].startsWith('<!--')) continue;
    if (m[5] !== undefined) {
      if (skip) continue;
      let text = decode(m[5]);
      if (!pre) text = text.replace(/\s+/g, ' ');
      if (!pre && /^\s*$/.test(text) && /(^|\n)\s*$/.test(out)) continue;
      // Text from two elements with no whitespace between them reads as one word.
      if (boundary && /[\w).\]]$/.test(out) && /^[\w(\[]/.test(text)) out += ' ';
      boundary = false;
      out += text;
      continue;
    }
    const closing = m[1] === '/';
    boundary = true;
    const tag = m[2].toLowerCase();
    const a = closing ? {} : attrs(m[3]);
    const selfClosing = m[4] === '/' || VOID.has(tag);
    if (!closing && (a['aria-hidden'] === 'true' || 'hidden' in a)) {
      if (!selfClosing) {
        stack.push({ tag, skipped: true });
        skip++;
      }
      continue;
    }
    if (!closing && SKIP_TAGS.has(tag)) {
      if (!selfClosing) {
        stack.push({ tag, skipped: true });
        skip++;
      }
      continue;
    }
    if (closing) {
      // Pop to the matching open tag.
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          const popped = stack.splice(i);
          for (const p of popped) if (p.skipped) skip--;
          break;
        }
      }
      if (skip) continue;
      if (tag === 'a' && link) {
        if (link.href && !link.href.startsWith('#')) out += `](${link.href})`;
        link = null;
      } else if (tag === 'pre') {
        pre--;
        nl();
        out += '```';
        nl(2);
      } else if (tag === 'code' && !pre) out += '`';
      else if (tag === 'strong' || tag === 'b') out += '**';
      else if (tag === 'em' || tag === 'i') out += '*';
      else if (tag === 'ul' || tag === 'ol') {
        lists.pop();
        nl(2);
      } else if (/^h[1-6]$/.test(tag)) nl(2);
      else if (tag === 'td' || tag === 'th') out += ' | ';
      else if (tag === 'dt') out += ':';
      else if (BLOCK.has(tag)) nl(tag === 'li' || tag === 'tr' || tag === 'dd' ? 1 : 2);
      continue;
    }
    if (skip) {
      if (!selfClosing) stack.push({ tag, skipped: false });
      continue;
    }
    if (!selfClosing) stack.push({ tag, skipped: false });
    if (/^h[1-6]$/.test(tag)) {
      nl(2);
      out += '#'.repeat(Number(tag[1])) + ' ';
    } else if (tag === 'li') {
      nl();
      const l = lists[lists.length - 1];
      out += '  '.repeat(Math.max(0, lists.length - 1)) + (l && l.ordered ? `${++l.n}. ` : '- ');
    } else if (tag === 'ul' || tag === 'ol') {
      nl(lists.length ? 1 : 2);
      lists.push({ ordered: tag === 'ol', n: 0 });
    } else if (tag === 'pre') {
      nl(2);
      out += '```\n';
      pre++;
    } else if (tag === 'code' && !pre) out += '`';
    else if (tag === 'strong' || tag === 'b') out += '**';
    else if (tag === 'em' || tag === 'i') out += '*';
    else if (tag === 'br') out += '\n';
    else if (tag === 'a') {
      let href = a.href ?? '';
      if (href.startsWith('/')) href = SITE + href;
      link = { href };
      if (href && !href.startsWith('#')) {
        if (/[\w).\]]$/.test(out)) out += ' ';
        out += '[';
        boundary = false;
      }
    } else if (tag === 'tr') nl();
    else if (tag === 'td' || tag === 'th') {
      if (/\n$/.test(out) || out === '') out += '| ';
    } else if (BLOCK.has(tag)) nl(tag === 'dd' ? 1 : 2);
  }
  return out
    .replace(/\*\*\s*\*\*/g, '')
    .replace(/\[\s*\]\([^)]*\)/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+(?=[^\s-\d])/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

// Page order in the file; anything else follows alphabetically.
const ORDER = ['/', '/why/', '/architecture/', '/workflows/', '/tools/', '/developers/', '/community/', '/news/', '/privacy/'];

export default function llmsFull() {
  return {
    name: 'llms-full',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const pages = [];
        for (const file of await walk(root)) {
          const rel = '/' + relative(root, file).split(sep).join('/');
          if (rel === '/404.html') continue;
          const html = await readFile(file, 'utf8');
          if (/http-equiv="refresh"/i.test(html)) continue; // redirect stubs
          const path = rel.replace(/index\.html$/, '');
          const title = decode(html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? path).trim();
          const description = decode(html.match(/<meta name="description" content="([^"]*)"/i)?.[1] ?? '');
          const body = toMarkdown(html);
          if (body) pages.push({ path, title, description, body });
        }
        const rank = (p) => {
          const i = ORDER.indexOf(p.path);
          return i === -1 ? ORDER.length : i;
        };
        pages.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
        const head = [
          '# BioChef · full content',
          '',
          '> Open, signed bioinformatics tools that run in your browser as WebAssembly, with nothing uploaded. Running the same tools next to the data, with the BioChef agent, is in development.',
          '',
          `This file is generated when the site is built, from the text of every page of <${SITE}/>, so it matches the site. The index is <${SITE}/llms.txt>. The BioChef web app itself is <https://biochef.app/>.`,
          ''
        ].join('\n');
        const text =
          head +
          pages
            .map((p) => `\n---\n\n## Page: ${p.title} (${SITE}${p.path})\n\n${p.description ? `> ${p.description}\n\n` : ''}${p.body}\n`)
            .join('');
        await writeFile(join(root, 'llms-full.txt'), text);
        logger.info(`wrote llms-full.txt from ${pages.length} pages (${Math.round(text.length / 1024)} KiB)`);
      }
    }
  };
}
