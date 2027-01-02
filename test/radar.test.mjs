import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { publicOnly, readJson, root, sha256 } from '../scripts/probe.mjs'
import { snapshot } from '../scripts/snapshot.mjs'
import { diff } from '../scripts/diff.mjs'
import { render } from '../scripts/report.mjs'

const probes = readJson(join(root, 'state/probes.json'))
const yxe = probes.find(p => p.source === 'yixiaoer')
const file = join(root, 'snapshots/yixiaoer/CRAWLER-' + yxe.version + '.json')
const baseline = readJson(file)
const entry = readJson(join(root, 'watchlist.json')).platforms.find(p => p.id === 'douyin')
const cli = (name, ...args) => execFileSync(process.execPath, [join(root, 'scripts', name + '.mjs'), ...args],
  { cwd: root, encoding: 'utf8' }).trim()
const temporary = () => {
  mkdirSync(join(root, 'tmp'), { recursive: true })
  return mkdtempSync(join(root, 'tmp', 'test-'))
}

test('three source records, snapshot digests and versions agree', () => {
  const versions = readJson(join(root, 'state/versions.json'))
  assert.equal(probes.length, 3)
  for (const p of probes) {
    const v = versions[p.source]
    if (p.source === 'multipost') {
      assert.equal(p.skipped, true)
      assert.equal(v.sha256, null)
      continue
    }
    assert.equal(v.version, p.version)
    assert.equal(v.fetchedAt, p.fetchedAt)
    const path = join(root, 'snapshots', p.source, (p.type ?? 'latest') + '-' + p.version + '.json')
    const { sha256: hash, ...body } = readJson(path)
    assert.equal(sha256(JSON.stringify(body)), hash)
    assert.equal(v.sha256, hash)
    assert.equal(body.fileHash, p.fileHash)
    if (p.source === 'crebee') assert.equal(body.releaseNotes, p.description)
    if (existsSync(join(root, p.file))) {
      assert.deepEqual(snapshot(join(root, p.file), { probes: join(root, 'state/probes.json') }), readJson(path))
    }
  }
})

test('static extraction retains public contract names and only URL paths', () => {
  assert.ok(baseline.exports.includes('Platforms'))
  assert.ok(baseline.platforms.DouYin)
  assert.ok(baseline.signPort.douyin.every(Number.isInteger))
  assert.ok(baseline.endpoint.length)
  assert.deepEqual(baseline.endpoint, [...new Set(baseline.endpoint)].sort())
  assert.ok(baseline.endpoint.every(s => !/[?#@\s]/.test(s)))
})

test('CreBee multiline notes and nested preload hashes', () => {
  const dir = temporary(), yml = join(dir, 'latest.yml'), preload = join(dir, 'preload')
  mkdirSync(join(preload, 'sub'), { recursive: true })
  writeFileSync(yml, 'version: 1.0.0\nreleaseNotes: |-\n  一\n  二\n')
  writeFileSync(join(preload, 'a.js'), 'one')
  writeFileSync(join(preload, 'sub/b.js'), 'two')
  const m = snapshot(yml, { preload })
  assert.equal(m.releaseNotes, '一\n二')
  assert.deepEqual(m.preload, { 'a.js': sha256('one'), 'sub/b.js': sha256('two') })
})

test('only seven kinds participate, sets ignore order, additions differ from replacement', () => {
  assert.deepEqual(diff({ version: '1', exports: ['a', 'b'] }, { version: '2', exports: ['b', 'a'] }),
    { changed: false, items: [], level: 'L1' })
  const a = { injectUrl: { douyin: 'a' } }
  assert.equal(diff(a, {}).level, 'L3')
  assert.equal(diff({}, a).level, 'L3')
  assert.equal(diff(a, { injectUrl: { douyin: 'b' } }).level, 'L2')
  assert.equal(diff({}, { platforms: { DouYin: 'DouYin' } }).level, 'L3')
  assert.equal(diff({}, { exports: ['Platforms'] }).level, 'L1')
  for (const kind of ['signPort', 'statusWords', 'fieldNames', 'endpoint'])
    assert.equal(diff({}, { [kind]: { douyin: ['value'] } }).level, 'L2')
  assert.throws(() => diff({ source: 'crebee' }, { source: 'yixiaoer' }))
})

test('report filters source, platform, enablement and watch, then grades per platform', () => {
  const result = diff({}, { fieldNames: { douyin: ['title'], missing: ['ignore'] },
    platforms: { missing: 'missing' }, signPort: { douyin: [1] } })
  assert.equal(result.level, 'L3')
  for (const p of [{ ...entry, enabled: false }, { ...entry, watch: [] }, { ...entry, sources: [] }])
    assert.equal(render(result, [p], yxe), '')
  const text = render(result, [entry], yxe)
  assert.ok(text.includes('级别: L2'))
  assert.ok(text.includes(yxe.description))
  assert.ok(entry.ourCustomizations.every(s => text.includes(s)))
  assert.doesNotMatch(text, /ignore|missing|签名端口表/)
})

test('self comparison still records no-change, synthetic L2 writes dated and latest', () => {
  const dir = temporary(), reports = join(dir, 'reports')
  for (const name of ['watchlist.json', 'state', 'snapshots'])
    cpSync(join(root, name), join(dir, name), { recursive: true })
  const json = join(dir, 'diff.json'), old = join(dir, 'old.json')
  const run = () => cli('report', json, '--root', dir)
  cli('diff', file, file, '--out', json)
  assert.deepEqual(readJson(json), { changed: false, items: [], level: 'L1' })
  assert.equal(run(), 'no-change')
  assert.match(readFileSync(join(reports, 'latest.md'), 'utf8'), /状态: no-change/)
  assert.equal(readdirSync(reports).length, 1)
  const url = baseline.endpoint.find(u => new URL(u).hostname === 'creator.douyin.com')
  assert.ok(url)
  writeFileSync(old, JSON.stringify({ ...baseline, endpoint: baseline.endpoint.filter(u => u !== url) }))
  cli('diff', old, file, '--out', json)
  assert.deepEqual(readJson(json), { changed: true, level: 'L2',
    items: [{ platform: 'douyin', kind: 'endpoint', before: null, after: url }] })
  assert.match(run(), /平台: 抖音\n级别: L2/)
  const daily = readdirSync(reports).find(name => /^\d{4}-\d\d-\d\d\.md$/.test(name))
  const latest = readFileSync(join(reports, 'latest.md'))
  assert.deepEqual(latest, readFileSync(join(reports, daily)))
  cli('diff', file, file, '--out', json)
  assert.equal(run(), 'no-change')
  assert.match(readFileSync(join(reports, 'latest.md'), 'utf8'), /状态: no-change/)
  assert.deepEqual(readFileSync(join(reports, daily)), latest)
})

test('heartbeat records baseline, real change and aborted run without guessing', () => {
  const dir = temporary(), state = join(dir, 'state')
  cpSync(join(root, 'state'), state, { recursive: true })
  // 仓库本身已经有真实心跳，这里要的是一次干净的首轮。
  const kept = join(state, 'heartbeat.json')
  if (existsSync(kept)) unlinkSync(kept)
  const beat = (...args) => cli('heartbeat', '--root', dir, ...args)
  const run = () => readJson(join(state, 'heartbeat.json')).runs.at(-1)
  assert.equal(beat(), 'baseline')
  assert.equal(run().baseline, true)
  assert.equal(run().changed, false)
  assert.equal(run().sources['yixiaoer/CRAWLER'].version, '5.8.13')
  assert.equal(run().sources.multipost.skipped, true)
  const probes = readJson(join(state, 'probes.json'))
  writeFileSync(join(state, 'probes.json'), JSON.stringify(probes.map(p =>
    p.source === 'yixiaoer' ? { ...p, version: '5.9.0', hash: sha256('later') } : p)))
  assert.equal(beat(), 'changed')
  assert.equal(run().changed, true)
  assert.equal(run().sources['yixiaoer/CRAWLER'].prevVersion, '5.8.13')
  assert.equal(beat('--error', '上游 503').trim(), 'error')
  assert.equal(run().status, 'error')
  assert.equal(run().changed, null)
  assert.equal(run().sources['yixiaoer/CRAWLER'].version, '5.9.0')
})

test('credential-shaped values fail closed, no input included in errors', () => {
  for (const value of ['Cookie: placeholder', 'Authorization: placeholder', 'access_token=placeholder',
    { password: 'placeholder' }, JSON.stringify({ password: 'placeholder' })])
    assert.throws(() => publicOnly(value), /^Error: 拒绝记录疑似凭据$/)
})
