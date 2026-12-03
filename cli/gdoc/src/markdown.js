// 표준 입력의 Markdown(또는 글자)을 Docs API batchUpdate 요청으로 바꾼다.
// 다루는 것: # 제목, - * + 1. 목록(들여쓰기로 단계), **굵게**, *기울임*, ~~취소선~~, `코드`, [링크](주소),
// ``` 코드 블록, > 인용(표시만 뗌). 표는 행마다 한 문단(칸은 " | " 로 이음)으로, 가로줄과 그림은 넣지 않는다.

const MONO = { fontFamily: 'Courier New' };

// 한 줄 안의 꾸밈을 { text, bold, italic, strike, code, link } 조각으로.
export function parseInline(s, style = {}, out = []) {
  let buf = '';
  const flush = () => {
    if (buf) out.push({ text: buf, ...style });
    buf = '';
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\' && /[\\`*_~[\]()#+\-.!|>]/.test(s[i + 1] ?? '')) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      const j = s.indexOf('`', i + 1);
      if (j > i) {
        flush();
        out.push({ text: s.slice(i + 1, j), ...style, code: true });
        i = j + 1;
        continue;
      }
    }
    const pair = s.slice(i, i + 2);
    if (pair === '**' || pair === '__' || pair === '~~') {
      const j = s.indexOf(pair, i + 2);
      if (j > i + 2) {
        flush();
        parseInline(s.slice(i + 2, j), { ...style, [pair === '~~' ? 'strike' : 'bold']: true }, out);
        i = j + 2;
        continue;
      }
    }
    if ((ch === '*' || (ch === '_' && !/\w/.test(s[i - 1] ?? ''))) && s[i + 1] && s[i + 1] !== ' ' && s[i + 1] !== ch) {
      let j = s.indexOf(ch, i + 1);
      while (j > 0 && s[j + 1] === ch) j = s.indexOf(ch, j + 2);
      if (j > i + 1 && s[j - 1] !== ' ' && (ch === '*' || !/\w/.test(s[j + 1] ?? ''))) {
        flush();
        parseInline(s.slice(i + 1, j), { ...style, italic: true }, out);
        i = j + 1;
        continue;
      }
    }
    if (ch === '[' || (ch === '!' && s[i + 1] === '[')) {
      const from = ch === '!' ? i + 1 : i;
      const m = s.slice(from).match(/^\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/);
      if (m) {
        flush();
        parseInline(m[1] || m[2], { ...style, link: m[2] }, out);
        i = from + m[0].length;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEAD = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s*(```|~~~)/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

// Markdown 을 문단 배열로: { segments, heading, list: { ordered, level }, code }.
export function parseMarkdown(md) {
  const paras = [];
  let prose = null;
  let indents = [];
  const endProse = () => {
    if (prose) paras.push({ segments: parseInline(prose.join(' ')) });
    prose = null;
  };
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k];
    if (FENCE.test(line)) {
      endProse();
      const fence = line.trim().slice(0, 3);
      for (k++; k < lines.length && !lines[k].trim().startsWith(fence); k++) {
        paras.push({ segments: [{ text: lines[k] }], code: true });
      }
      continue;
    }
    if (!line.trim()) {
      endProse();
      indents = [];
      continue;
    }
    let m = line.match(HEAD);
    if (m) {
      endProse();
      paras.push({ segments: parseInline(m[2]), heading: m[1].length });
      continue;
    }
    if (RULE.test(line)) {
      endProse();
      continue;
    }
    m = line.match(LIST);
    if (m) {
      endProse();
      const indent = m[1].replace(/\t/g, '    ').length;
      while (indents.length && indents.at(-1) > indent) indents.pop();
      if (!indents.length || indents.at(-1) < indent) indents.push(indent);
      paras.push({ segments: parseInline(m[3]), list: { ordered: /\d/.test(m[2]), level: Math.min(8, indents.length - 1) } });
      continue;
    }
    if (/^\s*\|/.test(line)) {
      endProse();
      if (TABLE_SEP.test(line)) continue;
      const cells = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
      paras.push({ segments: parseInline(cells.join(' | ')) });
      continue;
    }
    const quote = line.replace(/^\s*>\s?/, '');
    (prose ??= []).push(quote.trim());
  }
  endProse();
  return paras;
}

// 글자: 한 줄이 한 문단. 꾸밈 없음.
export const parseText = (text) =>
  text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((l) => ({ segments: l ? [{ text: l }] : [] }));

// 문단 배열을 넣을 글자와 범위로. 문단 사이는 \n. 목록 단계는 앞의 탭 수로 적는다 (createParagraphBullets 가 탭을 떼고 단계로 바꾼다).
export function layout(paras) {
  let text = '';
  const ps = [];
  const runs = [];
  paras.forEach((p, n) => {
    if (n) text += '\n';
    const start = text.length;
    if (p.list) text += '\t'.repeat(p.list.level);
    for (const seg of p.segments) {
      const s = text.length;
      text += seg.text.replace(/\n/g, ' ');
      if (seg.bold || seg.italic || seg.strike || seg.code || seg.link) runs.push({ ...seg, start: s, end: text.length });
    }
    if (p.code && text.length > start) runs.push({ code: true, start, end: text.length });
    ps.push({ start, end: text.length + 1, heading: p.heading, list: p.list });
  });
  return { text, paragraphs: ps, runs };
}

function textStyle(r) {
  const st = {};
  if (r.bold) st.bold = true;
  if (r.italic) st.italic = true;
  if (r.strike) st.strikethrough = true;
  if (r.link) st.link = { url: r.link };
  if (r.code) st.weightedFontFamily = MONO;
  return st;
}

// at 위치에 넣는 batchUpdate 요청. prefix 는 넣을 글자 앞에 붙일 것 (끝에 붙일 때 앞 문단을 끊는 \n).
export function buildRequests({ text, paragraphs, runs }, at, prefix = '') {
  if (!text) return [];
  const base = at + prefix.length;
  const range = (s, e) => ({ startIndex: base + s, endIndex: base + e });
  const all = range(0, text.length + 1);
  const reqs = [
    { insertText: { location: { index: at }, text: prefix + text } },
    // 넣은 글자는 앞 글자의 꾸밈을 물려받으므로 먼저 지운다.
    { updateParagraphStyle: { range: all, paragraphStyle: { namedStyleType: 'NORMAL_TEXT' }, fields: 'namedStyleType' } },
    { deleteParagraphBullets: { range: all } },
  ];
  if (text) {
    reqs.push({ updateTextStyle: { range: range(0, text.length), textStyle: {}, fields: 'bold,italic,strikethrough,underline,link,weightedFontFamily' } });
  }
  for (const p of paragraphs) {
    if (p.heading) {
      reqs.push({ updateParagraphStyle: { range: range(p.start, p.end), paragraphStyle: { namedStyleType: `HEADING_${p.heading}` }, fields: 'namedStyleType' } });
    }
  }
  for (const r of runs) {
    if (r.end <= r.start) continue;
    const st = textStyle(r);
    reqs.push({ updateTextStyle: { range: range(r.start, r.end), textStyle: st, fields: Object.keys(st).join(',') } });
  }
  // 이어진 목록 문단을 한 묶음으로. 탭을 떼면 뒤 위치가 당겨지므로 뒤 묶음부터 만든다.
  const groups = [];
  for (const p of paragraphs) {
    const g = groups.at(-1);
    if (p.list && g?.end === p.start && g.ordered === p.list.ordered) g.end = p.end;
    else if (p.list) groups.push({ start: p.start, end: p.end, ordered: p.list.ordered });
    else groups.push({ start: p.start, end: p.start, ordered: null });
  }
  for (const g of groups.filter((x) => x.ordered !== null).reverse()) {
    reqs.push({
      createParagraphBullets: {
        range: range(g.start, g.end),
        bulletPreset: g.ordered ? 'NUMBERED_DECIMAL_ALPHA_ROMAN' : 'BULLET_DISC_CIRCLE_SQUARE',
      },
    });
  }
  return reqs;
}

export const toDoc = (input, { text = false } = {}) => layout(text ? parseText(input) : parseMarkdown(input));
