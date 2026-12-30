import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from './index.js'

function fixture() {
  const rows = new Map()
  const host = {
    storageDomain: {
      async open(spec) {
        assert.equal(spec.name, 'et_powercontext')
        return {
          table: () => ({
            entries: () => rows.entries(),
            get: key => rows.get(key),
            async put(key, value) {
              await new Promise(resolve => setImmediate(resolve))
              rows.set(key, spec.tables.facts.valueSchema.parse(value))
            },
          }),
          close() { host.closed = true },
        }
      },
    },
    effect(fn) { host.stop = fn() },
    systemPrompt: {
      section(section) { host.rule = section.text },
      context(entry) { host.render = session => entry.text({ session }) },
    },
    on(name, fn) { host[name] = fn },
    send(session, text, seq, source = { kind: 'user' }) {
      host['session/event'](session, {
        type: 'user/message', data: { source, content: [{ type: 'text', text }] }, seq, time: seq,
      })
    },
    async ask(session, query, source = { kind: 'user' }) {
      return host['agent/pre-step']({
        agent: { session }, turn: 1, messages: [{ source, content: query }],
      }, () => host.render(session))
    },
    rows,
  }
  return host
}

test('owner facts persist across workspaces, rejected evidence stays historical', async () => {
  const ctx = fixture()
  const a = { id: 'one', header: { cwd: 'D:/test1' } }
  const b = { id: 'two', header: { cwd: 'D:/test2' } }
  await apply(ctx)
  assert.match(ctx.rule, /PowerContext/)
  ctx.send(a, '记住我的语言是英语', 1)
  ctx.send(b, '我的语言是德语', 2)
  const result = await ctx.ask(b, '我的语言有什么变化')
  assert.match(result, /英语/)
  assert.match(result, /德语/)
  assert.equal(ctx.rows.size, 1)
  assert.equal([...ctx.rows.values()][0].current, 0)
  const stoppedRender = ctx.render
  const stoppedSend = ctx['session/event']
  await ctx.stop()
  assert.equal(ctx.closed, true)
  assert.equal(stoppedRender(b), '')
  stoppedSend(a, { type: 'user/message', seq: 3, time: 3, data: { source: { kind: 'user' }, content: '记住我的语言是中文' } })
  await apply(ctx)
  const restored = await ctx.ask(a, '我的语言是什么？')
  assert.match(restored, /英语/)
  assert.doesNotMatch(restored, /德语|中文/)
  ctx['session/event'](a, { type: 'turn/end' })
  assert.equal(ctx.render(a), '')
  await ctx.stop()
})

test('ignore non-owner, runtime context and subagent input', async () => {
  const ctx = fixture()
  const owner = { id: 'one', header: {} }
  const child = { id: 'two', header: { origin: 'subagent' } }
  const guest = { kind: 'user', principal: { kind: 'guest' } }
  await apply(ctx)
  ctx.send(owner, '我的语言是日文', 1, guest)
  ctx.send(owner, '我的职业是律师', 2, { kind: 'runtime-context' })
  ctx.send(child, '我的语言是法文', 1)
  ctx.send(owner, '我的称呼是小林', 3)
  assert.match(await ctx.ask(owner, '我的称呼是什么'), /小林/)
  assert.equal(ctx.rows.size, 1)
  assert.equal(await ctx.ask(owner, '我的称呼是什么', guest), '')
  assert.equal(await ctx.ask(child, '我的称呼是什么'), '')
  await ctx.stop()
})

test('restricted sessions cannot contribute or receive profile facts', async () => {
  const ctx = fixture()
  await apply(ctx)
  ctx.send({ id: 'public', header: {} }, '我的语言是英语', 1)
  for (const header of [{ hidden: true }, { visibility: 'private' }, { shared: true }, { parentSessionId: 'root' }]) {
    const session = { id: 'restricted', header }
    ctx.send(session, '我的姓名是小林', 2)
    assert.equal(await ctx.ask(session, '我的语言'), '')
  }
  assert.match(await ctx.ask({ id: 'normal', header: {} }, '我的语言'), /英语/)
  assert.equal(ctx.rows.size, 1)
  await ctx.stop()
})
