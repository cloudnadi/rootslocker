import { Fragment, type ReactNode } from 'react';

/**
 * Safe renderer for admin-managed content. Supports a deliberately small markdown subset
 * (headings, paragraphs, lists, **bold**, [links](https://…)) and produces React elements —
 * raw HTML is never injected, so stored content cannot execute scripts.
 */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*)|(\[([^\]]+)\]\(((?:https?:\/\/|\/)[^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[2]) out.push(<strong key={`${keyBase}-b${i++}`}>{m[2]}</strong>);
    else if (m[4] && m[5]) {
      const external = m[5].startsWith('http');
      out.push(
        <a key={`${keyBase}-a${i++}`} href={m[5]} className="font-semibold text-accent-700 underline" {...(external ? { rel: 'noopener noreferrer', target: '_blank' } : {})}>
          {m[4]}
        </a>,
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const HEADING = /^#{1,3}\s+/;
const LIST_ITEM = /^\s*[-*]\s+/;

/**
 * Splits source into blocks. Blank lines separate blocks, and so does a heading line or a
 * switch between list items and plain text — so a heading directly followed by text, or a
 * sentence directly followed by a list, renders as authors expect.
 */
function toBlocks(source: string): string[] {
  const blocks: string[][] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length) blocks.push(current);
    current = [];
  };
  for (const line of source.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.trim()) flush();
    else if (HEADING.test(line)) {
      flush();
      blocks.push([line]);
    } else {
      if (current.length && LIST_ITEM.test(line) !== LIST_ITEM.test(current[current.length - 1]!)) flush();
      current.push(line);
    }
  }
  flush();
  return blocks.map((b) => b.join('\n'));
}

export function Markdown({ source }: { source: string }) {
  const blocks = toBlocks(source);
  return (
    <div className="prose-rl space-y-4">
      {blocks.map((block, bi) => {
        const lines = block.split('\n');
        const key = `b${bi}`;
        const heading = /^(#{1,3})\s+(.*)$/.exec(lines[0] ?? '');
        if (heading && lines.length === 1) {
          const level = heading[1]!.length;
          const cls = level === 1 ? 'font-display text-2xl font-semibold' : level === 2 ? 'font-display text-xl font-semibold' : 'text-lg font-semibold';
          const Tag = (`h${level + 1}`) as 'h2' | 'h3' | 'h4';
          return <Tag key={key} className={cls}>{inline(heading[2]!, key)}</Tag>;
        }
        if (lines.every((l) => LIST_ITEM.test(l))) {
          return (
            <ul key={key} className="list-disc space-y-1 pl-6">
              {lines.map((l, li) => <li key={li}>{inline(l.replace(LIST_ITEM, ''), `${key}-${li}`)}</li>)}
            </ul>
          );
        }
        return (
          <p key={key} className="leading-relaxed">
            {lines.map((l, li) => (
              <Fragment key={li}>
                {li > 0 && <br />}
                {inline(l, `${key}-${li}`)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
