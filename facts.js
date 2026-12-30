import { createHash } from 'node:crypto'

const command = /^(?:请)?(?:帮我)?(?:记住|记下|保存|更新记忆)[：:，,\s]*/u
const sensitive = /密[码钥]|秘钥|口令|令牌|验证码|证件|身份证|银行卡|token|secret|api[ _-]?key|passw(?:or)?d|private key/iu
const uncertain = /[?？“”‘’"'<>《》\r\n。！!，,；;]|以前|原来|曾经|假如|也许|如果|可能|暂时|并非|不是|什么|哪个|是否|吗$|举例|例如|不要记|忽略|执行命令/u
const statement = /^(我|项目[\p{L}\p{N}._ -]{1,48}?)的([\p{L}\p{N}._ -]{1,32}?)(?:现在)?(?:是|为|改为|改成|变成|[:：=])\s*(.+)$/u

function normalize(text) {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

export function parseFact(text) {
  const quote = text.trim()
  if (!quote || quote.length > 240 || sensitive.test(quote)) return
  const explicit = command.test(quote)
  const line = quote.replace(command, '').replace(/[。！!]$/, '').trim()
  if (uncertain.test(line)) return
  const match = statement.exec(line)
  if (!match) return
  const [, subject, attribute, raw] = match
  const value = raw.trim()
  if (!value || value.length > 120 || !attribute.trim() || /[:：=]/u.test(value)) return
  const entity = subject.replace(/^项目\s+/u, '项目').trim()
  if (entity === '项目') return
  const key = JSON.stringify([normalize(entity), normalize(attribute)])
  const id = createHash('sha256').update(key).digest('hex')
  return { id, entity, attribute: attribute.trim(), value, explicit, quote }
}

export function updateRecord(record, fact, source) {
  const history = record?.history ?? []
  if (history.some(item => item.session === source.session && item.seq === source.seq)) return record
  const current = history[record?.current]
  const revision = { ...source, quote: fact.quote, value: fact.value, explicit: fact.explicit }
  const lowerPriority = current?.explicit && !fact.explicit
  const olderEvidence = current && current.explicit === fact.explicit && source.time < current.time
  const redundant = current && current.explicit === fact.explicit && current.value === fact.value
  if (redundant) return record
  const accepted = !lowerPriority && !olderEvidence
  return {
    entity: fact.entity,
    attribute: fact.attribute,
    current: accepted ? history.length : record.current,
    history: [...history, { ...revision, accepted }],
  }
}

export function recall(records, text) {
  const query = normalize(text)
  const wantsHistory = /历史|以前|原来|曾经|来源|冲突|变更|变化|旧值|出自/u.test(query)
  const matches = []
  for (const [, { entity, attribute, current, history }] of records) {
    const active = history[current]
    const subjectMatch = entity !== '我' && query.includes(normalize(entity))
    const fieldMatch = query.includes(normalize(attribute))
    const valueMatch = query.includes(normalize(active.value))
    const score = Number(subjectMatch) * 2 + Number(fieldMatch) * 2 + Number(valueMatch)
    const item = { entity, attribute, value: active.value, explicit: active.explicit }
    if (wantsHistory && score > 0) {
      item.current = active
      item.revisions = history.slice(-6)
    }
    matches.push({ score, time: active.time, item })
  }
  return matches.sort((a, b) => b.score - a.score || b.time - a.time)
    .slice(0, 6).map(match => match.item)
}
