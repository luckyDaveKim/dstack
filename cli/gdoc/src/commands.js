import { DOCS, enc, get, request } from './api.js';
import { listAccounts, login, logout, scopeNames, setDefaultAccount } from './auth.js';
import { render } from './doc.js';
import { LIST_FIELDS, buildQuery, getFile, listFiles, parseId, parseMax, personText, timeText, whenText } from './drive.js';
import { readStdin } from './input.js';
import { buildRequests, toDoc } from './markdown.js';

export const DOC_MIME = 'application/vnd.google-apps.document';

export const io = { write: (s) => process.stdout.write(s), readStdin: () => readStdin() };
const out = (s = '') => io.write(s + '\n');
// --json 은 API 응답을 한 줄로, --raw 는 같은 내용을 들여쓰기 해서 찍는다.
const json = (v, opts) => out(JSON.stringify(v, null, opts.raw ? 2 : undefined));

const needId = (id, usage) => {
  if (!id) throw new Error(`사용법: ${usage}`);
  return parseId(id);
};

const docUrl = (id) => `https://docs.google.com/document/d/${id}/edit`;

// --port 값. 주지 않으면 0 (OS가 빈 포트를 고른다).
function parsePort(s) {
  if (s === undefined) return 0;
  const port = Number(s);
  if (!/^\d+$/.test(s) || port < 1 || port > 65535) throw new Error(`--port 는 1에서 65535 사이의 숫자여야 합니다: ${s}`);
  return port;
}

export async function cmdAuth(_pos, opts) {
  if (opts.logout) {
    out(`${await logout()} 계정에서 로그아웃했습니다.`);
    return;
  }
  const noBrowser = Boolean(opts['no-browser']);
  const me = await login({
    credentials: opts.credentials, name: opts.name, port: parsePort(opts.port), noBrowser, replace: opts.replace,
  });
  // --no-browser 의 stdout 은 부르는 프로그램이 읽으므로 사람이 읽을 안내는 stderr 로 보낸다.
  if (noBrowser) out(`SAVED ${me.name} ${me.email ?? '-'}`);
  (noBrowser ? console.error : out)(`${me.name} 계정으로 로그인했습니다${me.email ? ` (${me.email})` : ''}. ` +
    (me.isDefault ? '기본 계정입니다.' : `기본 계정으로 쓰려면 \`gdoc accounts --set-default ${me.name}\` 를 실행하세요.`));
}

export async function cmdAccounts(_pos, opts) {
  const def = opts['set-default'];
  if (def) {
    await setDefaultAccount(def);
    return out(`기본 계정을 ${def} 로 바꿨습니다.`);
  }
  const accounts = await listAccounts();
  if (opts.json) return json(accounts, opts);
  if (!accounts.length) return out('로그인한 계정 없음. `gdoc auth` 로 로그인하세요.');
  for (const a of accounts) {
    const mark = a.default ? '*' : '';
    const lack = a.missing?.length ? ` 권한 부족: ${scopeNames(a.missing)}` : '';
    out(`${mark}${a.name}${a.email ? ` ${a.email}` : ''}${lack}`);
  }
}

export async function cmdList(pos, opts) {
  const name = [...pos, opts.query].filter(Boolean).join(' ');
  const files = await listFiles({ q: buildQuery({ mimeType: DOC_MIME, name }), max: parseMax(opts.max) });
  if (opts.json) return json(files, opts);
  if (!files.length) return out('문서 없음');
  for (const f of files) out(`${whenText(f.modifiedTime)} ${f.name} #${f.id}`);
}

export async function cmdShow([input], opts) {
  const id = needId(input, 'gdoc show <id>');
  const f = await getFile(id, LIST_FIELDS);
  if (opts.json) return json(f, opts);
  out(f.name);
  const editor = personText(f.lastModifyingUser);
  out(`바뀐 때: ${timeText(f.modifiedTime)}${editor ? ` (${editor})` : ''}`);
  out(`만든 때: ${timeText(f.createdTime)}`);
  const owners = (f.owners ?? []).map(personText).filter(Boolean).join(', ');
  if (owners) out(`주인: ${owners}`);
  if (f.mimeType !== DOC_MIME) out(`종류: ${f.mimeType} (Google 문서가 아니라 read 로 읽을 수 없습니다)`);
  if (f.webViewLink) out(f.webViewLink);
  out(`#${f.id}`);
}

export async function cmdRead([input], opts) {
  const id = needId(input, 'gdoc read <id> [--markdown|--text|--json]');
  if ([opts.markdown, opts.text, opts.json].filter(Boolean).length > 1) {
    throw new Error('--markdown, --text, --json 중 하나만 주세요.');
  }
  const doc = await get(`${DOCS}/${enc(id)}`, { includeTabsContent: true });
  if (opts.json) return json(doc, opts);
  io.write(render(doc, { md: !opts.text }));
}

// 표준 입력을 Docs 에 넣을 모양으로. --text 면 한 줄이 한 문단, 아니면 Markdown.
async function readBody(opts, { required }) {
  const input = await io.readStdin();
  if (input === null && required) throw new Error('붙일 본문을 표준 입력으로 주세요. 예: gdoc append <id> < note.md');
  const doc = toDoc(input ?? '', { text: opts.text });
  if (required && !doc.text) throw new Error('표준 입력이 비었습니다. 붙일 본문을 주세요.');
  return doc;
}

const summary = (doc) => {
  const ps = doc.paragraphs;
  const n = (f) => ps.filter(f).length;
  return `문단 ${ps.length}개 (제목 ${n((p) => p.heading)}, 목록 ${n((p) => p.list)}), ${doc.text.length}자`;
};

// 미리 보기: 넣을 글자. 목록 단계 탭은 두 칸 들여쓰기로 보인다.
const preview = (doc) => doc.text.replace(/^\t+/gm, (t) => '  '.repeat(t.length));

export async function cmdCreate(pos, opts) {
  const title = pos.join(' ').trim();
  if (!title) throw new Error('사용법: gdoc create <제목> [--text] [--dry-run] < body.md');
  const body = await readBody(opts, { required: false });
  // 새 문서의 본문은 위치 1 에서 시작한다.
  const requests = buildRequests(body, 1);
  if (opts.dryRun) {
    if (opts.json) return json({ dryRun: true, title, requests }, opts);
    out(`새 문서 "${title}"를 만듭니다. ${summary(body)}. --dry-run 이라 만들지 않았습니다.`);
    if (body.text) out(preview(body));
    return;
  }
  const doc = await request('POST', DOCS, { body: { title } });
  if (requests.length) await request('POST', `${DOCS}/${enc(doc.documentId)}:batchUpdate`, { body: { requests } });
  if (opts.json) return json(doc, opts);
  out(`만듦: ${doc.title} ${docUrl(doc.documentId)} #${doc.documentId}`);
}

// 첫 탭 본문의 끝. 마지막 문단에 글자가 있으면 줄을 바꾸고 붙인다.
export function appendPoint(doc) {
  const content = doc.body?.content ?? [];
  const last = content.at(-1);
  const at = Math.max(1, (last?.endIndex ?? 2) - 1);
  const lastText = (last?.paragraph?.elements ?? []).map((el) => el.textRun?.content ?? '').join('');
  return { at, prefix: lastText.replace(/\n$/, '') ? '\n' : '' };
}

export async function cmdAppend([input], opts) {
  const id = needId(input, 'gdoc append <id> [--text] [--dry-run] < body.md');
  const body = await readBody(opts, { required: true });
  const doc = await get(`${DOCS}/${enc(id)}`);
  const { at, prefix } = appendPoint(doc);
  const requests = buildRequests(body, at, prefix);
  if (opts.dryRun) {
    if (opts.json) return json({ dryRun: true, documentId: doc.documentId, requests }, opts);
    out(`"${doc.title}" 첫 탭 끝(위치 ${at})에 붙입니다. ${summary(body)}. --dry-run 이라 바꾸지 않았습니다.`);
    out(preview(body));
    return;
  }
  const r = await request('POST', `${DOCS}/${enc(doc.documentId)}:batchUpdate`, { body: { requests } });
  if (opts.json) return json(r, opts);
  out(`붙임: ${doc.title} (${summary(body)}) #${doc.documentId}`);
}
