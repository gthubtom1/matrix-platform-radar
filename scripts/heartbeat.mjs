import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { cstDate, cstStamp, publicOnly, readJson, root } from './probe.mjs'

// 保留最近 30 次，一年多的时间足够看出「某天没跑」，又不至于让文件越滚越大。
const MAX_RUNS = 30

// 每个源按「版本 + 响应体哈希」记账：上游可能版本号不动而内容变了，
// 所以哈希才是真正的判据，和 diff 的判据保持一致。
function record(p) {
  const key = [p.source, p.type].filter(Boolean).join('/')
  return [key, p.skipped
    ? { skipped: true, version: null, hash: null }
    : { version: p.version, hash: p.hash, fetchedAt: p.fetchedAt }]
}

function sources(probes) {
  return Object.fromEntries(probes.map(record))
}

function compare(previous, current) {
  let changed = false
  for (const [key, now] of Object.entries(current)) {
    const before = previous?.[key]
    const moved = Boolean(before) && !now.skipped && !before.skipped &&
      (before.version !== now.version || before.hash !== now.hash)
    current[key] = { ...now, prevVersion: before?.version ?? null, prevHash: before?.hash ?? null, changed: moved }
    if (moved) changed = true
  }
  return changed
}

function levels(text) {
  const found = { L1: 0, L2: 0, L3: 0 }
  for (const m of text.matchAll(/^级别: (L[123])$/gm)) found[m[1]] += 1
  return found
}

export function heartbeat(dir = root, { error, note, extra } = {}) {
  const path = join(dir, 'state/heartbeat.json')
  const previous = existsSync(path) ? readJson(path).runs : []
  const last = previous.at(-1)
  const probes = readJson(join(dir, 'state/probes.json'))
  const more = extra ? readJson(extra) : []
  const current = sources([...probes, ...more])
  const latestPath = join(dir, 'reports/latest.md')
  const latest = existsSync(latestPath) ? readFileSync(latestPath, 'utf8') : ''
  const at = Date.now()
  const run = {
    at: new Date(at).toISOString(),
    date: cstDate(at),
    checkedAt: cstStamp(at),
    // error 表示本轮没跑完：当前版本未知，不去猜，直接沿用上次记录的版本。
    status: error ? 'error' : 'ok',
    baseline: !last,
    changed: error ? null : compare(last?.sources, current),
    levels: levels(latest),
    report: existsSync(latestPath) ? 'reports/latest.md' : null,
    sources: error && last?.sources ? last.sources : current,
    note: error ? String(error) : String(note ?? '')
  }
  mkdirSync(join(dir, 'state'), { recursive: true })
  const runs = [...previous, run].slice(-MAX_RUNS)
  const json = publicOnly({ schema: 1, updatedAt: run.at, runs })
  writeFileSync(path, JSON.stringify(json, null, 2) + '\n')
  return run
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    root: { type: 'string', default: root }, error: { type: 'string' },
    note: { type: 'string' }, extra: { type: 'string' }
  } })
  const run = heartbeat(values.root, { error: values.error, note: values.note, extra: values.extra })
  console.log(run.changed === null ? 'error'
    : run.baseline ? 'baseline'
      : run.changed ? 'changed' : 'no-change')
}
