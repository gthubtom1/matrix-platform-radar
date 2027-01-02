import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { kinds, levelOf } from './diff.mjs'
import { cstStamp, publicOnly, readJson, root, sha256, writeJson } from './probe.mjs'

const date = time => new Date(new Date(time).getTime() + 8 * 3600000).toISOString().slice(0, 10)
const names = {
  toutiaohao: '头条号', douyin: '抖音', xiaohongshu: '小红书', kuaishou: '快手',
  bilibili: '哔哩哔哩', dongchedi: '懂车帝', toutiao: '今日头条', weibo: '微博',
  baijiahao: '百家号', dayuhao: '大鱼号', qiehao: '企鹅号', zhihu: '知乎', dewu: '得物',
  sohutv: '搜狐视频', iqiyi: '爱奇艺', tencentvideo: '腾讯视频', gongzhonghao_official: '微信公众号',
  shipinhao: '视频号', souhuhao: '搜狐号', wangyihao: '网易号'
}
const sources = { yixiaoer: '蚁小二', crebee: 'CreBee', multipost: 'MultiPost' }
const labels = { signPort: '签名端口表', injectUrl: 'injectUrl', endpoint: '端点',
  fieldNames: '字段名', statusWords: '状态词', exports: '导出表', platforms: 'Platforms 枚举' }

function evidence({ kind, before, after }) {
  const show = v => typeof v === 'string' ? v : JSON.stringify(v)
  const change = before == null ? '新增 ' + show(after) : after == null ? '删除 ' + show(before)
    : '由 ' + show(before) + ' 改为 ' + show(after)
  return '  - ' + labels[kind] + change
}

function entry(p, items, probe) {
  const level = levelOf(items)
  const upstream = [sources[probe.source], probe.type, probe.version].filter(Boolean).join(' ')
  const advice = {
    L1: '仅记录变更，需人工判断',
    L2: '核对并适配' + [...new Set(items.map(i => labels[i.kind]))].join('、') + '，签名仍走本地页面计算',
    L3: '核对平台登记清单，回归通过后再启用'
  }
  return [
    '平台: ' + (p.name ?? names[p.id] ?? p.id),
    '级别: ' + level,
    '上游: ' + upstream + ' (' + date(probe.fetchedAt) + ')',
    '变更单原文: "' + probe.description + '"',
    '证据:', ...items.map(evidence),
    '受影响: 我方 ' + p.id + ' 目录（' + (p.ours === 'K3' ? 'K3 页面轨' : p.ours) + '）',
    '建议: ' + advice[level],
    '必须保留: ' + p.ourCustomizations.join('、'),
    '不采纳（附理由）: 需人工判断，清单差异无法证明其他改动适用',
    '验收建议: 登录 → 内容 → 回执 → 作品回读，四条全通'
  ].join('\n')
}

export function render(diff, platforms, probe) {
  if (!diff.changed || probe?.skipped) return ''
  if (!probe) throw Error('缺少变更源的探测记录')
  const entries = []
  for (const p of platforms) {
    if (p.enabled !== true || !p.sources.includes(probe.source)) continue
    const items = diff.items.filter(i => i.platform === p.id && kinds.includes(i.kind) && p.watch.includes(i.kind))
    if (items.length) entries.push(entry(p, items, probe))
  }
  return publicOnly(entries.join('\n\n'))
}

function versions(dir, probes, previous) {
  const current = { ...previous }
  for (const p of probes) {
    if (p.skipped) {
      current[p.source] = { skipped: true, version: null, sha256: null, fetchedAt: null }
      continue
    }
    const file = (p.type ?? 'latest') + '-' + p.version + '.json'
    const path = join(dir, 'snapshots', p.source, file)
    const { sha256: digest, ...body } = readJson(path)
    if (sha256(JSON.stringify(body)) !== digest || body.fileHash !== p.fileHash ||
        body.version !== p.version || body.type !== p.type || body.source !== p.source)
      throw Error('探测与清单不一致，请重新生成 ' + file)
    current[p.source] = { ...(p.type && { type: p.type }), version: p.version,
      sha256: digest, fetchedAt: p.fetchedAt }
  }
  return current
}

// 没有可报条目时也要留一份「今天查过、结论是没变」的记录，
// 否则 latest.md 会长期停留在上一次真变化那天，读的人会误以为那是今天的结论。
function noChange(before, after) {
  const lines = ['状态: no-change', '检查时间: ' + cstStamp(), '各源:']
  for (const [source, v] of Object.entries(after)) {
    const name = [source, v.type].filter(Boolean).join('/')
    if (v.skipped) { lines.push('  - ' + name + ' 未探测'); continue }
    const prev = before?.[source]?.version
    lines.push('  - ' + name + ' ' + (prev === v.version ? v.version + '（未变）'
      : (prev ?? '—') + ' → ' + v.version))
  }
  return lines.join('\n') + '\n'
}

export function report(diff, dir, source) {
  const { platforms } = readJson(join(dir, 'watchlist.json'))
  const probes = readJson(join(dir, 'state/probes.json'))
  const state = join(dir, 'state/versions.json')
  const previous = existsSync(state) ? readJson(state) : {}
  const next = versions(dir, probes, previous)
  const text = render(diff, platforms, probes.find(p => p.source === source))
  const reports = join(dir, 'reports')
  mkdirSync(reports, { recursive: true })
  const markdown = text ? '~~~text\n' + text + '\n~~~\n' : noChange(previous, next)
  writeFileSync(join(reports, 'latest.md'), markdown)
  if (text) writeFileSync(join(reports, date(Date.now()) + '.md'), markdown)
  writeJson(state, next)
  return text || 'no-change'
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    root: { type: 'string', default: root }, source: { type: 'string', default: 'yixiaoer' }
  } })
  if (positionals.length !== 1) throw Error('请传入差异 JSON 文件')
  console.log(report(readJson(positionals[0]), values.root, values.source))
}
