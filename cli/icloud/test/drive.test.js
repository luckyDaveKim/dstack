import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drive, parseNode } from '../src/drive.js';

// 모양은 pyicloud tests/const/const_drive.py 의 응답을 따른다.
const FILE = {
  drivewsid: 'FILE::com.apple.CloudDocs::33A41112-4131-4938-9691-7F356CE3C51D',
  docwsid: '33A41112-4131-4938-9691-7F356CE3C51D',
  zone: 'com.apple.CloudDocs',
  name: 'Document scanné 2',
  parentId: 'FOLDER::com.apple.CloudDocs::D5AA0425-E84F-4501-AF5D-60F1D92648CF',
  dateModified: '2020-04-27T21:37:36Z',
  dateChanged: '2020-04-27T14:44:29-07:00',
  size: 19876991,
  etag: '2k::2j',
  extension: 'pdf',
  hiddenExtension: true,
  type: 'FILE',
};
const APP = {
  dateCreated: '2019-12-12T14:33:55-08:00',
  drivewsid: 'FOLDER::com.apple.Keynote::documents',
  docwsid: 'documents',
  zone: 'com.apple.Keynote',
  name: 'Keynote',
  parentId: 'FOLDER::com.apple.CloudDocs::root',
  etag: '2m',
  type: 'APP_LIBRARY',
};

test('parseNode: 파일은 확장자를 붙인 이름, 크기, UTC 수정 시각, etag, 내려받을 id 와 zone', () => {
  assert.deepEqual(parseNode(FILE), {
    id: '33A41112-4131-4938-9691-7F356CE3C51D',
    drivewsid: FILE.drivewsid,
    zone: 'com.apple.CloudDocs',
    type: 'file',
    name: 'Document scanné 2.pdf',
    size: 19876991,
    modified: '2020-04-27T21:37:36.000Z',
    etag: '2k::2j',
  });
  assert.equal(parseNode({ ...FILE, dateModified: '2020-04-27T14:37:36-07:00' }).modified, '2020-04-27T21:37:36.000Z');
});

test('parseNode: 앱 보관함과 폴더', () => {
  assert.deepEqual(parseNode(APP), {
    id: 'documents', drivewsid: APP.drivewsid, zone: 'com.apple.Keynote', type: 'app_library', name: 'Keynote', size: 0, modified: null, etag: '2m',
  });
  assert.equal(parseNode({ ...APP, type: 'FOLDER', name: 'Test' }).type, 'folder');
});

test('parseNode: 앱 보관함 목록에 zone, docwsid, 이름이 빠져 있어도 drivewsid 로 찾아 들어갈 수 있다', () => {
  const { zone, docwsid, name, ...bare } = APP;
  assert.deepEqual(parseNode(bare), {
    id: '', drivewsid: APP.drivewsid, zone: 'com.apple.Keynote', type: 'app_library', name: 'com.apple.Keynote', size: 0, modified: null, etag: '2m',
  });
});

test('parseNode: 모르는 type 과 로컬 경로로 쓸 수 없는 이름은 버린다', () => {
  assert.equal(parseNode({ ...FILE, type: 'PACKAGE_X' }), null);
  assert.equal(parseNode({ ...FILE, name: '..', extension: undefined }), null);
  assert.equal(parseNode({ ...FILE, name: 'a/b' }), null);
  assert.equal(parseNode({ ...FILE, docwsid: undefined }), null, '파일은 docwsid 가 없으면 내려받지 못한다');
  assert.equal(parseNode({ ...FILE, zone: undefined }), null);
});

const stubDrive = (body) => new Drive(
  { call: async () => ({ status: 200, ok: true, body }) },
  { webservices: { drivews: 'https://drivews.example', docws: 'https://docws.example' }, clientId: 'c', dsid: '1' },
  'icloud auth',
);

test('Drive.list: 잘린 목록과 읽지 못한 폴더는 멈추고, 버린 이름은 skipped 에 남긴다', async () => {
  await assert.rejects(stubDrive([{ items: [FILE], numberOfItems: 2 }]).list({ drivewsid: 'x', name: 'Big' }), /목록이 잘렸습니다 \(1\/2\)/);
  await assert.rejects(stubDrive([{ drivewsid: 'x', status: 'ID_INVALID' }]).list({ drivewsid: 'x', name: 'Gone' }), /ID_INVALID/);
  assert.deepEqual(await stubDrive([{ items: [FILE, { ...FILE, name: '..', extension: undefined }], numberOfItems: 2 }]).list({ drivewsid: 'x' }),
    { children: [parseNode(FILE)], skipped: ['..'] });
});
