// Docs API 문서(documents.get 응답)를 Markdown 이나 글자로 바꾼다.

// includeTabsContent=true 면 doc.tabs 에 탭마다 본문이 있다. 아니면 doc.body 하나.
export function flattenTabs(doc) {
  if (!doc.tabs?.length) {
    return [{ title: doc.title, depth: 0, body: doc.body, lists: doc.lists }];
  }
  const out = [];
  const walk = (tabs, depth) => {
    for (const t of tabs) {
      out.push({ title: t.tabProperties?.title, depth, body: t.documentTab?.body, lists: t.documentTab?.lists });
      walk(t.childTabs ?? [], depth + 1);
    }
  };
  walk(doc.tabs, 0);
  return out;
}

const HEADING = { TITLE: 1, HEADING_1: 1, HEADING_2: 2, HEADING_3: 3, HEADING_4: 4, HEADING_5: 5, HEADING_6: 6 };

// 앞뒤 공백은 꾸밈 밖에 둔다 (** 굵게 ** 는 Markdown 이 아니다).
function wrap(text, before, after = before) {
  const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return m[2] ? `${m[1]}${before}${m[2]}${after}${m[3]}` : text;
}

function runText(el, { md, inHeading }) {
  if (el.textRun) {
    let t = el.textRun.content.replace(/\n$/, '').replace(/\u000b/g, '\n');
    if (!md || !t.trim()) return t;
    const st = el.textRun.textStyle ?? {};
    if (st.link?.url) t = wrap(t, '[', `](${st.link.url})`);
    if (st.strikethrough) t = wrap(t, '~~');
    if (st.italic) t = wrap(t, '*');
    if (st.bold && !inHeading) t = wrap(t, '**');
    return t;
  }
  if (el.person) return el.person.personProperties?.name || el.person.personProperties?.email || '';
  if (el.richLink) {
    const p = el.richLink.richLinkProperties ?? {};
    return md && p.uri ? `[${p.title || p.uri}](${p.uri})` : p.title || p.uri || '';
  }
  if (el.inlineObjectElement) return '[그림]';
  return '';
}

function isOrdered(lists, bullet) {
  const level = lists?.[bullet.listId]?.listProperties?.nestingLevels?.[bullet.nestingLevel ?? 0];
  return Boolean(level?.glyphType && !['GLYPH_TYPE_UNSPECIFIED', 'NONE'].includes(level.glyphType));
}

const cellText = (cell, opts) =>
  (cell.content ?? [])
    .filter((e) => e.paragraph)
    .map((e) => e.paragraph.elements.map((el) => runText(el, opts)).join(''))
    .filter((t) => t.trim())
    .join(opts.md ? '<br>' : ' ');

function tableBlock(table, opts) {
  const rows = (table.tableRows ?? []).map((r) => (r.tableCells ?? []).map((c) => cellText(c, opts)));
  if (!opts.md) return rows.map((r) => r.join('\t')).join('\n');
  const width = Math.max(1, ...rows.map((r) => r.length));
  const line = (r) => `| ${Array.from({ length: width }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|').replace(/\n/g, '<br>')).join(' | ')} |`;
  return [line(rows[0] ?? []), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n');
}

// 본문 한 덩이를 블록 배열로: { text, list } . list 블록끼리는 빈 줄 없이 붙인다.
function blocks(tab, { md, offset }) {
  const out = [];
  for (const e of tab.body?.content ?? []) {
    if (e.table) {
      out.push({ text: tableBlock(e.table, { md }) });
      continue;
    }
    const p = e.paragraph;
    if (!p) continue;
    const style = p.paragraphStyle?.namedStyleType;
    const level = HEADING[style];
    if (p.elements.some((el) => el.horizontalRule) && !p.elements.some((el) => el.textRun?.content.trim())) {
      out.push({ text: md ? '---' : '' });
      continue;
    }
    const text = p.elements.map((el) => runText(el, { md, inHeading: Boolean(level) })).join('');
    if (p.bullet) {
      const indent = '  '.repeat(p.bullet.nestingLevel ?? 0);
      out.push({ text: `${indent}${isOrdered(tab.lists, p.bullet) ? '1.' : '-'} ${text.trim()}`, list: true });
    } else if (md && level && text.trim()) {
      out.push({ text: `${'#'.repeat(Math.min(6, level + offset))} ${text.trim()}` });
    } else if (md && !text.trim()) {
      // Markdown 에서는 빈 문단(간격)을 버린다.
    } else {
      out.push({ text });
    }
  }
  return out;
}

function joinBlocks(bs, md) {
  if (!md) return bs.map((b) => b.text).join('\n');
  let s = '';
  bs.forEach((b, i) => {
    if (i) s += b.list && bs[i - 1].list ? '\n' : '\n\n';
    s += b.text;
  });
  return s;
}

// 탭이 여럿이면 탭 이름을 제목으로 달고, Markdown 은 문서 안 제목을 그만큼 한 단계씩 내린다.
export function render(doc, { md = true } = {}) {
  const tabs = flattenTabs(doc);
  const many = tabs.length > 1;
  return tabs.map((t) => {
    const offset = many ? t.depth + 1 : 0;
    const body = joinBlocks(blocks(t, { md, offset }), md);
    if (!many) return body;
    const title = t.title || '(제목 없는 탭)';
    return `${md ? `${'#'.repeat(Math.min(6, t.depth + 1))} ` : ''}${title}\n\n${body}`;
  }).join('\n\n').replace(/\s+$/, '') + '\n';
}
