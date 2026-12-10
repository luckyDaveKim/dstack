// --since 값을 Date로 바꾼다.
// 원본은 cli/shared/since.js 이고 각 CLI 의 src/since.js 는 그 복사본이다. 고칠 때는 원본을 고치고 `node cli/shared/sync.mjs` 로 복사한다.
//   2026-12-01            그 날 0시 (로컬)
//   2026-12-01T09:00      로컬 시각 (시간대를 붙이면 그 시간대)
//   2026-12-01T09:00:00Z  시간대가 붙은 ISO 시각
//   1764547200000         Unix 밀리초
//   30m 12h 7d            지금부터 그만큼 전
export function parseSince(input, now = new Date()) {
  const s = String(input ?? '').trim();
  let m = s.match(/^(\d+)\s*(m|h|d)$/i);
  if (m) {
    const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2].toLowerCase()];
    return new Date(now.getTime() - Number(m[1]) * unit);
  }
  if (/^\d{12,}$/.test(s)) return new Date(Number(s));
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])) return d;
  } else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) {
    const d = new Date(s.replace(' ', 'T'));
    if (!Number.isNaN(d.getTime())) return d;
  }
  throw new Error(`--since 를 알아듣지 못했습니다: "${s}" (예: 2026-12-01, 2026-12-01T09:00, 2026-12-01T00:00:00Z, 1764547200000, 7d, 12h, 30m)`);
}
