/**
 * A rendered site page as Markdown, for agents that ask for it with
 * `Accept: text/markdown`.
 *
 * Deliberately small: the site's pages are headings, paragraphs, lists, links
 * and tables, all of it already server-rendered, so a handful of rules over
 * the page's `<main>` gives an agent the same content for a fraction of the
 * tokens. Navigation, forms, scripts and icons are dropped; nothing here has
 * to round-trip back to HTML.
 */

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'"
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** Text of an HTML fragment, on one line. */
function inlineText(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decodeEntities(m[2] ?? m[3] ?? '') : null;
}

function absolute(href: string, base: string): string {
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
}

/** Arabic slugs as letters, not %D8%…: a third of the tokens, same URL. */
function readable(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

export function htmlToMarkdown(html: string, pageUrl: string): string {
  const title = inlineText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
  const canonical = attr(/<link[^>]*rel="canonical"[^>]*>/i.exec(html)?.[0] ?? '', 'href') || pageUrl;
  const description = attr(/<meta[^>]*name="description"[^>]*>/i.exec(html)?.[0] ?? '', 'content') ?? '';

  let body = /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(html)?.[1] ?? /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;

  body = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|template|iframe|form|button|select|textarea|nav)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(input|source|video|audio)\b[^>]*>/gi, '')
    // A logo's alt is often the only place a partner's name appears.
    .replace(/<img\b[^>]*>/gi, tag => ` ${(attr(tag, 'alt') ?? '').replace(/[<>]/g, '')} `);

  // Links first, while their markup still says where they go.
  body = body.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_m, attrs: string, inner: string) => {
    const text = inlineText(inner);
    const href = attr(`<a ${attrs}>`, 'href');
    if (!text) return '';
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return text;
    return `[${text.replace(/[[\]]/g, '')}](${readable(absolute(href, canonical)).replace(/[\s)]/g, encodeURIComponent)})`;
  });

  body = body
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => {
      const text = inlineText(inner);
      return text ? `\n\n${'#'.repeat(Number(level))} ${text}\n\n` : '';
    })
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner: string) => {
      const text = inlineText(inner);
      return text ? `**${text}**` : '';
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|section|article|header|footer|aside|ul|ol|dl|dt|dd|table|tr|blockquote|figure|figcaption|details|summary)\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ');

  const lines = decodeEntities(body)
    .split('\n')
    .map(line => line.replace(/[ \t ]+/g, ' ').trim());

  // A list item whose content sits in a block element was split from its
  // bullet by the rules above: join them back, then drop empty bullets.
  const out: string[] = [];
  for (const line of lines) {
    const prev = out[out.length - 1];
    if (prev === '-') {
      // A heading is not list content: the bullet was empty.
      if (line) out[out.length - 1] = line === '-' || line.startsWith('- ') || line.startsWith('#') ? line : `- ${line}`;
      continue;
    }
    if (line === '' && prev === '') continue;
    out.push(line);
  }
  if (out[out.length - 1] === '-') out.pop();

  const front = ['---', `title: ${JSON.stringify(title)}`, `url: ${canonical}`];
  if (description) front.push(`description: ${JSON.stringify(description)}`);
  front.push('---');

  return `${front.join('\n')}\n\n${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}
