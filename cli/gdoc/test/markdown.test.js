// Markdown 을 Docs batchUpdate 요청으로 바꾸기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRequests, layout, parseInline, parseMarkdown, parseText, toDoc } from '../src/markdown.js';

test('parseInline: 굵게, 기울임, 취소선, 코드, 링크, escape, 단어 안의 _', () => {
  assert.deepEqual(parseInline('a **b _c_** ~~d~~ `e*` [f](https://x.y) \\*g snake_case_name'), [
    { text: 'a ' },
    { text: 'b ', bold: true },
    { text: 'c', bold: true, italic: true },
    { text: ' ' },
    { text: 'd', strike: true },
    { text: ' ' },
    { text: 'e*', code: true },
    { text: ' ' },
    { text: 'f', link: 'https://x.y' },
    { text: ' *g snake_case_name' },
  ]);
  assert.deepEqual(parseInline('![그림](https://i.png) 2 * 3'), [{ text: '그림', link: 'https://i.png' }, { text: ' 2 * 3' }]);
});

test('parseMarkdown: 제목, 문단 이어 붙이기, 목록 단계, 코드 블록, 인용, 표, 가로줄', () => {
  const paras = parseMarkdown([
    '## 제목 ##', '첫 줄', '둘째 줄', '', '- a', '    - b', '  - c', '1) d', '', '```js', 'x = 1;', '```',
    '> 인용', '---', '| 가 | 나 |', '|---|:-:|', '| 1 | 2 |',
  ].join('\n'));
  const brief = paras.map((p) => [p.segments.map((s) => s.text).join(''), p.heading ?? p.list ?? (p.code ? 'code' : '')]);
  assert.deepEqual(brief, [
    ['제목', 2],
    ['첫 줄 둘째 줄', ''],
    ['a', { ordered: false, level: 0 }],
    ['b', { ordered: false, level: 1 }],
    ['c', { ordered: false, level: 1 }],
    ['d', { ordered: true, level: 0 }],
    ['x = 1;', 'code'],
    ['인용', ''],
    ['가 | 나', ''],
    ['1 | 2', ''],
  ]);
});

test('parseText: 한 줄이 한 문단, 빈 줄도 문단', () => {
  assert.deepEqual(layout(parseText('# 그대로\n\n**글**\n')).text, '# 그대로\n\n**글**');
});

test('layout, buildRequests: 위치, 제목, 꾸밈, 목록 탭과 뒤 묶음부터 만들기', () => {
  const doc = toDoc('# T\n- a **b**\n  - c\n\n본문\n1. n\n');
  assert.equal(doc.text, 'T\na b\n\tc\n본문\nn');
  const reqs = buildRequests(doc, 1);
  assert.deepEqual(reqs[0], { insertText: { location: { index: 1 }, text: doc.text } });
  assert.deepEqual(reqs[1].updateParagraphStyle.range, { startIndex: 1, endIndex: 1 + doc.text.length + 1 });
  assert.ok(reqs[2].deleteParagraphBullets);
  assert.deepEqual(reqs[3].updateTextStyle.textStyle, {});
  assert.deepEqual(reqs[4], { updateParagraphStyle: { range: { startIndex: 1, endIndex: 3 }, paragraphStyle: { namedStyleType: 'HEADING_1' }, fields: 'namedStyleType' } });
  assert.deepEqual(reqs[5], { updateTextStyle: { range: { startIndex: 5, endIndex: 6 }, textStyle: { bold: true }, fields: 'bold' } });
  const bullets = reqs.filter((r) => r.createParagraphBullets).map((r) => r.createParagraphBullets);
  assert.deepEqual(bullets, [
    { range: { startIndex: 13, endIndex: 15 }, bulletPreset: 'NUMBERED_DECIMAL_ALPHA_ROMAN' },
    { range: { startIndex: 3, endIndex: 10 }, bulletPreset: 'BULLET_DISC_CIRCLE_SQUARE' },
  ]);
  assert.equal(doc.text[13 - 1], 'n', '번호 목록은 문서 위치 13 (글자 12)');
});

test('buildRequests: 끝에 붙일 때는 앞의 \\n 을 빼고 범위를 잡는다, 빈 본문은 요청 없음', () => {
  const reqs = buildRequests(toDoc('글', { text: true }), 20, '\n');
  assert.deepEqual(reqs[0], { insertText: { location: { index: 20 }, text: '\n글' } });
  assert.deepEqual(reqs[1].updateParagraphStyle.range, { startIndex: 21, endIndex: 23 });
  assert.deepEqual(buildRequests(toDoc(''), 1), []);
});

test('코드는 Courier New, 링크는 link.url', () => {
  const reqs = buildRequests(toDoc('`x` [y](https://z)'), 1);
  const styles = reqs.filter((r) => r.updateTextStyle && r.updateTextStyle.fields !== 'bold,italic,strikethrough,underline,link,weightedFontFamily');
  assert.deepEqual(styles.map((r) => r.updateTextStyle.textStyle), [
    { weightedFontFamily: { fontFamily: 'Courier New' } },
    { link: { url: 'https://z' } },
  ]);
});
