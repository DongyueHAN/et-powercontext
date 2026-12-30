import test from 'node:test'
import assert from 'node:assert/strict'
import { parseFact, updateRecord, recall } from './facts.js'

function save(previous, text, seq, time = seq) {
  return updateRecord(previous, parseFact(text), { session: 'chat', seq, time })
}

test('extract owner and project statements, distinguish explicit intent', () => {
  const explicit = parseFact('请记住：项目 X的语言是中文。')
  assert.equal(explicit.id, parseFact('项目X的语言改为英文').id)
  assert.equal(explicit.explicit, true)
  assert.equal(explicit.value, '中文')
  assert.notEqual(explicit.id, parseFact('我的语言是中文').id)
  assert.notEqual(explicit.id, parseFact('项目Y的语言是中文').id)
  assert.equal(parseFact('我的称呼是小张').explicit, false)
  for (const text of ['我的地址是什么', '如果我的名字是小唐', '我的密码是123', '我的名字是A吗？', '记住：我的口令是B', '项目X的语言是中文，暂时用英文']) {
    assert.equal(parseFact(text), undefined)
  }
})

test('explicit conflicts preserve both values and evidence, a newer explicit update wins', () => {
  const english = save(undefined, '我的语言是英文', 1)
  const chinese = save(english, '记住我的语言是中文', 2)
  const rejected = save(chinese, '我的语言是日文', 3)
  assert.equal(rejected.current, 1)
  assert.equal(rejected.history[2].accepted, false)
  const revised = save(rejected, '记住我的语言改为德文', 4)
  assert.equal(revised.current, 3)
  assert.equal(revised.history[0].quote, '我的语言是英文')
  const results = recall([['key', revised]], '我的语言以前是什么？')
  assert.equal(results[0].value, '德文')
  assert.equal(results[0].revisions[1].seq, 2)
  assert.equal(results[0].current.session, 'chat')
  assert.equal(recall([['key', revised]], '我的语言是什么？')[0].revisions, undefined)
})

test('automatic revisions reject late evidence and replayed events', () => {
  const first = save(undefined, '我的职业是工程师', 1)
  const second = save(first, '我的职业是设计师', 2)
  assert.equal(second.current, 1)
  assert.equal(save(second, '我的职业是工程师', 1), second)
  assert.equal(save(second, '我的职业是设计师', 3), second)
  assert.equal(save(second, '我的职业是画家', 4, 0).current, 1)
})

test('relevant project outranks newer unrelated entries', () => {
  const rows = Array.from({ length: 9 }, (_, i) => [String(i), save(undefined, `项目A${i}的语言是英文`, i)])
  const results = recall(rows, '项目A0的语言是什么？')
  assert.equal(results.length, 6)
  assert.equal(results[0].entity, '项目A0')
})
