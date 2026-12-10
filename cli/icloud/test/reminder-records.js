// CloudKit changes/zone 이 주는 List, Reminder 레코드 모양을 만든다 (reminders.test.js, fake-apple.js 가 쓴다).
import { titleDocument } from './proto.js';

const ref = (recordName) => ({ type: 'REFERENCE', value: { recordName, action: 'NONE', zoneID: { zoneName: 'Reminders' } } });
const int = (n) => ({ type: 'INT64', value: n });
const time = (ms) => ({ type: 'TIMESTAMP', value: ms });
const meta = { created: { timestamp: Date.parse('2026-11-01T00:00:00Z') }, modified: { timestamp: Date.parse('2026-11-02T00:00:00Z') } };

export function listRecord(id, name, { deleted = false } = {}) {
  return {
    recordName: id, recordType: 'List', recordChangeTag: '1', ...meta,
    fields: { Name: { type: 'STRING', value: name }, Deleted: int(deleted ? 1 : 0) },
  };
}

/**
 * opts: list(목록 id), due(ms), allDay, completed(끝난 시각 ms), priority, flagged, deleted, notes, parent(부모 id)
 */
export function reminderRecord(id, title, opts = {}) {
  const fields = {
    TitleDocument: { type: 'BYTES', value: titleDocument(title) },
    Completed: int(opts.completed ? 1 : 0),
    Priority: int(opts.priority ?? 0),
    Flagged: int(opts.flagged ? 1 : 0),
    Deleted: int(opts.deleted ? 1 : 0),
    CreationDate: time(Date.parse('2026-11-01T00:00:00Z')),
    LastModifiedDate: time(Date.parse('2026-11-02T00:00:00Z')),
  };
  if (opts.list) fields.List = ref(opts.list);
  if (opts.due !== undefined) Object.assign(fields, { DueDate: time(opts.due), AllDay: int(opts.allDay ? 1 : 0) });
  if (opts.completed) fields.CompletionDate = time(opts.completed);
  if (opts.notes) fields.NotesDocument = { type: 'BYTES', value: titleDocument(opts.notes) };
  if (opts.parent) fields.ParentReminder = ref(opts.parent);
  return { recordName: id, recordType: 'Reminder', recordChangeTag: '1', ...meta, fields };
}
