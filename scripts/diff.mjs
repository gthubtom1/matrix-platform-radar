import { isDeepStrictEqual, parseArgs } from 'node:util'
import { readJson, writeJson } from './probe.mjs'

export const kinds = ['signPort', 'injectUrl', 'endpoint', 'fieldNames', 'statusWords', 'exports', 'platforms']
const aliases = new Map(Object.entries({
  wangyi: 'wangyihao', xinlangweibo: 'weibo', weixingongzhonghao: 'gongzhonghao_official',
  dongchehao: 'dongchedi', aiqiyi: 'iqiyi', tengxunshipin: 'tencentvideo', souhushipin: 'sohutv'
}))
function platformId(name) {
  const id = name.toLowerCase()
  return aliases.get(id) ?? id
}

// Only assign unambiguous hosts. Unmapped changes remain visible in the raw diff.
const hosts = {
  'mp.toutiao.com': 'toutiaohao', 'toutiao.com': 'toutiao', 'douyin.com': 'douyin',
  'xiaohongshu.com': 'xiaohongshu', 'kuaishou.com': 'kuaishou', 'bilibili.com': 'bilibili',
  'mp.dcdapp.com': 'dongchedi', 'weibo.com': 'weibo', 'weibo.cn': 'weibo',
  'baijiahao.baidu.com': 'baijiahao', 'dayu.com': 'dayuhao', 'om.qq.com': 'qiehao',
  'zhihu.com': 'zhihu', 'dewu.com': 'dewu', 'tv.sohu.com': 'sohutv', 'iqiyi.com': 'iqiyi',
  'v.qq.com': 'tencentvideo', 'mp.weixin.qq.com': 'gongzhonghao_official',
  'channels.weixin.qq.com': 'shipinhao', 'mp.sohu.com': 'souhuhao', 'mp.163.com': 'wangyihao'
}
function owner(url) {
  const host = URL.canParse(url) && new URL(url).hostname
  if (!host) return '*'
  const match = Object.keys(hosts).find(domain => host === domain || host.endsWith('.' + domain))
  return hosts[match] ?? '*'
}

export function levelOf(items) {
  if (items.some(i => i.kind === 'platforms' ||
    (i.kind === 'injectUrl' && (i.before == null || i.after == null)))) return 'L3'
  return items.some(i => i.kind !== 'exports') ? 'L2' : 'L1'
}

// Sets from a bundle become one item per addition/removal. Per-platform maps
// retain the old and new values together, including injectUrl replacements.
export function diff(before, after) {
  if (before.source !== after.source || before.type !== after.type)
    throw Error('不能跨来源或类型比较清单')
  const items = []
  for (const kind of kinds) {
    const a = before[kind], b = after[kind]
    if (a == null && b == null) continue
    if (Array.isArray(a) || Array.isArray(b)) {
      const oldSet = new Set(a), newSet = new Set(b)
      for (const value of new Set([...oldSet, ...newSet])) {
        if (oldSet.has(value) && newSet.has(value)) continue
        const platform = kind === 'endpoint' ? owner(value) : kind === 'platforms' ? platformId(value) : '*'
        items.push({ platform, kind, before: oldSet.has(value) ? value : null,
          after: newSet.has(value) ? value : null })
      }
    } else {
      for (const key of Object.keys({ ...a, ...b }).sort()) {
        const left = Object.hasOwn(a ?? {}, key) ? a[key] : null
        const right = Object.hasOwn(b ?? {}, key) ? b[key] : null
        if (!isDeepStrictEqual(left, right))
          items.push({ platform: platformId(key), kind, before: left, after: right })
      }
    }
  }
  return { changed: items.length > 0, items, level: levelOf(items) }
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' } } })
  if (positionals.length !== 2) throw Error('请传入前后两份清单')
  writeJson(values.out, diff(...positionals.map(readJson)))
}
