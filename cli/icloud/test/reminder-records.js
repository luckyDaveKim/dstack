// CloudKit changes/zone 이 주는 List, Reminder 레코드 모양을 만든다 (reminders.test.js, fake-apple.js 가 쓴다).
import { titleDocument } from './proto.js';

const ref = (recordName, action = 'NONE') => ({ type: 'REFERENCE', value: { recordName, action, zoneID: { zoneName: 'Reminders' } } });
// 실제 응답처럼 문서 칸은 ENCRYPTED_BYTES, zlib 압축 (pyicloud tests/fixtures/reminders)
const doc = (text) => ({ type: 'ENCRYPTED_BYTES', value: titleDocument(text, { zlib: true }) });
const int = (n) => ({ type: 'INT64', value: n });
const time = (ms) => ({ type: 'TIMESTAMP', value: ms });
const meta = { created: { timestamp: Date.parse('2026-11-01T00:00:00Z') }, modified: { timestamp: Date.parse('2026-11-02T00:00:00Z') } };

export function listRecord(id, name, { deleted = false, group = false } = {}) {
  return {
    recordName: id, recordType: 'List', recordChangeTag: '1', ...meta,
    fields: { Name: { type: 'STRING', value: name }, Deleted: int(deleted ? 1 : 0), IsGroup: int(group ? 1 : 0) },
  };
}

/**
 * opts: list(목록 id), due(ms), allDay, timeZone(IANA, 없으면 floating), completed(끝난 시각 ms), priority, flagged, deleted,
 * notes, parent(부모 id)
 */
export function reminderRecord(id, title, opts = {}) {
  const fields = {
    TitleDocument: doc(title),
    Completed: int(opts.completed ? 1 : 0),
    Priority: int(opts.priority ?? 0),
    Flagged: int(opts.flagged ? 1 : 0),
    Deleted: int(opts.deleted ? 1 : 0),
    CreationDate: time(Date.parse('2026-11-01T00:00:00Z')),
    LastModifiedDate: time(Date.parse('2026-11-02T00:00:00Z')),
  };
  if (opts.list) fields.List = ref(opts.list, 'VALIDATE');
  if (opts.due !== undefined) Object.assign(fields, { DueDate: time(opts.due), AllDay: int(opts.allDay ? 1 : 0) });
  if (opts.timeZone) fields.TimeZone = { type: 'STRING', value: opts.timeZone };
  if (opts.completed) fields.CompletionDate = time(opts.completed);
  if (opts.notes) fields.NotesDocument = doc(opts.notes);
  if (opts.parent) fields.ParentReminder = ref(opts.parent);
  return { recordName: id, recordType: 'Reminder', recordChangeTag: '1', ...meta, fields };
}
