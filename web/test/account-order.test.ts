import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultSenderId, moveAccount } from '../src/lib/accountOrder.ts';

test('拖到首尾和逐行移动均保留其他邮箱的相对顺序，不修改原列表', () => {
  const list = [4, 8, 1, 3];
  assert.deepEqual(moveAccount(list, 0, 3), [8, 1, 3, 4]);
  assert.deepEqual(moveAccount(list, 3, 0), [3, 4, 8, 1]);
  assert.deepEqual(moveAccount(list, 1, 2), [4, 1, 8, 3]);
  assert.deepEqual(moveAccount(list, 1, 0), [8, 4, 1, 3]);
  assert.deepEqual(list, [4, 8, 1, 3]);
});

test('原位和越界移动不改变顺序', () => {
  const list = [4, 8];
  assert.equal(moveAccount(list, 1, 1), list);
  assert.equal(moveAccount(list, 0, -1), list);
  assert.equal(moveAccount(list, 1, 2), list);
});

test('调整显示顺序不改变默认发件人', () => {
  const list = [{ id: 3 }, { id: 5 }, { id: 8 }];
  assert.equal(defaultSenderId(moveAccount(list, 0, 2)), 3);
  assert.equal(defaultSenderId([]), undefined);
  assert.equal(defaultSenderId(undefined), undefined);
});
