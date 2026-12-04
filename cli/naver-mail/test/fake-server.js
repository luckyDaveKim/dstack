// 테스트용 가짜 IMAP 서버. 네트워크 없이 Duplex 스트림 하나로 클라이언트와 주고받는다.
import { Duplex } from 'node:stream';
import { parseInternalDate } from '../src/imap.js';

const crlf = (s) => s.replace(/\r?\n/g, '\r\n');

export const MESSAGES = {
  INBOX: [
    {
      uid: 3,
      flags: [],
      internal: '01-Dec-2026 14:30:00 +0900',
      raw: crlf(
        'From: =?UTF-8?B?7ZmN6ri464+Z?= <hong@naver.com>\n' +
        'To: me@naver.com\n' +
        'Subject: =?UTF-8?B?7ZqM7J2YIOyekOujjA==?=\n' +
        'Date: Tue, 1 Dec 2026 14:30:00 +0900 (KST)\n' +
        'Content-Type: text/plain; charset=utf-8\n' +
        'Content-Transfer-Encoding: base64\n' +
        '\n' +
        Buffer.from('안녕하세요.\n자료 보냅니다.').toString('base64') + '\n',
      ),
    },
    {
      uid: 2,
      flags: ['\\Seen'],
      internal: '30-Nov-2026 09:05:00 +0900',
      raw: crlf(
        'From: news@example.com\n' +
        'Subject: Weekly news\n' +
        'Date: Mon, 30 Nov 2026 09:05:00 +0900\n' +
        'Content-Type: text/html; charset=utf-8\n' +
        '\n' +
        '<p>Hello<br>world</p>\n',
      ),
    },
    {
      uid: 1,
      flags: ['\\Seen'],
      internal: '29-Nov-2026 08:00:00 +0900',
      raw: crlf(
        'From: old@example.com\n' +
        'Subject: old\n' +
        'Date: Sun, 29 Nov 2026 08:00:00 +0900\n' +
        '\n' +
        'old body\n',
      ),
    },
  ],
};

// 메일함마다 UIDVALIDITY 가 다르다.
export const UIDVALIDITY = { INBOX: '1700000000', '&xcW7NA-': '1700000099' };

function headerFields(raw) {
  return raw.slice(0, raw.indexOf('\r\n\r\n') + 4);
}

// LIST 에 답할 메일함 (플래그, 인코딩한 이름)
export const MAILBOXES = [
  ['\\HasNoChildren', 'INBOX'],
  ['\\HasNoChildren \\Sent', 'Sent Messages'],
  ['\\Noselect', '[Gmail]'],
  ['\\HasNoChildren', '&xcW7NA-'], // 업무
];

export class FakeServer extends Duplex {
  constructor({
    user = 'me', password = 'pw', messages = MESSAGES, uidValidity = UIDVALIDITY, mailboxes = MAILBOXES,
  } = {}) {
    super();
    this.mailboxes = mailboxes;
    this.uidValidity = uidValidity;
    this.user = user;
    this.password = password;
    this.messages = messages;
    this.commands = []; // 받은 명령 (literal 포함해 이어 붙인 글자)
    this.inbuf = Buffer.alloc(0);
    this.pending = ''; // literal 을 기다리는 명령 앞부분
    this.selected = null;
    this.push('* OK IMAP4rev1 fake ready\r\n');
  }

  _read() {}

  _write(chunk, _enc, cb) {
    this.inbuf = Buffer.concat([this.inbuf, chunk]);
    for (;;) {
      if (this.need) {
        if (this.inbuf.length < this.need) break;
        this.pending += '"' + this.inbuf.subarray(0, this.need).toString('utf8') + '"';
        this.inbuf = this.inbuf.subarray(this.need);
        this.need = 0;
        continue;
      }
      const eol = this.inbuf.indexOf('\r\n');
      if (eol < 0) break;
      const line = this.inbuf.subarray(0, eol).toString('utf8');
      this.inbuf = this.inbuf.subarray(eol + 2);
      const m = line.match(/\{(\d+)\}$/);
      if (m) {
        this.pending += line.slice(0, -m[0].length);
        this.need = Number(m[1]);
        this.push('+ go ahead\r\n');
        continue;
      }
      const full = this.pending + line;
      this.pending = '';
      this.handle(full);
    }
    cb();
  }

  _final(cb) {
    cb();
  }

  handle(line) {
    this.commands.push(line);
    const [, tag, rest] = line.match(/^(\S+) (.*)$/);
    const say = (s) => this.push(crlf(s));
    const verb = rest.toUpperCase();
    if (verb.startsWith('LOGIN')) {
      const [, u, p] = rest.match(/^LOGIN "(.*)" "(.*)"$/) ?? [];
      if (u === this.user && p === this.password) say(`${tag} OK LOGIN completed\n`);
      else say(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\n`);
    } else if (verb.startsWith('LIST')) {
      for (const [flags, name] of this.mailboxes) say(`* LIST (${flags}) "/" "${name}"\n`);
      say(`${tag} OK LIST completed\n`);
    } else if (verb.startsWith('EXAMINE')) {
      const name = rest.match(/^EXAMINE "(.*)"$/)?.[1];
      const box = this.messages[name] ?? (name === '&xcW7NA-' ? [] : undefined);
      if (!box) return say(`${tag} NO Mailbox doesn't exist\n`);
      this.selected = box;
      say(`* ${box.length} EXISTS\n* OK [UIDVALIDITY ${this.uidValidity[name]}] ok\n${tag} OK [READ-ONLY] EXAMINE completed\n`);
    } else if (verb.startsWith('UID SEARCH')) {
      let list = this.selected;
      // SINCE d-Mon-yyyy: 그 날(서버 시간대 +0900) 0시 이후에 받은 메일
      const since = rest.match(/SINCE (\S+)/i)?.[1];
      if (since) {
        const day = parseInternalDate(`${since} 00:00:00 +0900`);
        list = list.filter((msg) => parseInternalDate(msg.internal) >= day);
      }
      const q = rest.match(/SUBJECT "(.*?)" FROM/)?.[1];
      if (q) {
        list = list.filter((msg) => {
          const head = headerFields(msg.raw);
          return head.includes(q) || (q === '회의' && msg.uid === 3);
        });
      }
      say(`* SEARCH ${list.map((msg) => msg.uid).sort((a, b) => a - b).join(' ')}\n${tag} OK SEARCH completed\n`);
    } else if (verb.startsWith('UID FETCH')) {
      const [, set, items] = rest.match(/^UID FETCH (\S+) \((.*)\)$/i);
      const uids = set.split(',').map(Number);
      for (const msg of this.selected.filter((x) => uids.includes(x.uid))) {
        if (!/BODY\.PEEK/i.test(items)) {
          this.push(`* ${msg.uid} FETCH (UID ${msg.uid} INTERNALDATE "${msg.internal}")\r\n`);
          continue;
        }
        const flags = `(${msg.flags.join(' ')})`;
        const full = /BODY\.PEEK\[\]/i.test(items);
        const body = full ? msg.raw : headerFields(msg.raw);
        const key = full ? 'BODY[]' : 'BODY[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID)]';
        const size = Buffer.byteLength(body);
        this.push(`* ${msg.uid} FETCH (UID ${msg.uid} FLAGS ${flags} INTERNALDATE "${msg.internal}" ${key} {${size}}\r\n`);
        this.push(body);
        this.push(')\r\n');
      }
      say(`${tag} OK FETCH completed\n`);
    } else if (verb.startsWith('LOGOUT')) {
      say(`* BYE bye\n${tag} OK LOGOUT completed\n`);
    } else {
      say(`${tag} BAD unknown\n`);
    }
  }
}
