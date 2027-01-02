import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { parse } from 'yaml'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const sha256 = data => createHash('sha256').update(data).digest('hex')
// 报告与心跳一律按北京时间表述，避免 UTC 跨日导致日期对不上。
export const cstStamp = (time = Date.now()) =>
  new Date(new Date(time).getTime() + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ') + ' CST'
export const cstDate = (time = Date.now()) =>
  new Date(new Date(time).getTime() + 8 * 3600000).toISOString().slice(0, 10)
export const readJson = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
const { sources } = readJson(join(root, 'watchlist.json'))

// Fail closed on credential-like values. Never include the matched text in an error.
export function publicOnly(value) {
  const text = JSON.stringify(value).replace(/\\"/g, '"')
  if (/(?:\b(?:cookie|set-cookie|authorization|password|passwd|secret|[\w-]*token|api[_-]?key|session[_-]?id|signature)["']?\s*[:=]|\bBearer\s+[\w.-]+|https?:\/\/[^\s/"]+@|\beyJ[\w-]+\.[\w-]+\.[\w-]+)/i.test(text))
    throw Error('拒绝记录疑似凭据')
  return value
}

export function writeJson(path, data) {
  const text = JSON.stringify(publicOnly(data), null, 2) + '\n'
  if (!path) return process.stdout.write(text)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

export function readLatest(data) {
  const yml = parse(data.toString(), { maxAliasCount: 0, prettyErrors: false })
  const { version, releaseNotes, releaseDate, path, sha512, files } = yml
  if (!version || typeof releaseNotes !== 'string') throw Error('latest.yml 缺少版本或变更说明')
  return publicOnly({
    version: String(version), releaseNotes, releaseDate, path, sha512,
    files: files?.map(({ url, size, sha512 }) => ({ url, size, sha512 }))
  })
}

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw Error('公开资源请求失败 HTTP ' + res.status)
  return Buffer.from(await res.arrayBuffer())
}

function multipost() {
  // TODO: 取得公开扩展包后读取 injectUrl 登记表。本轮不发请求。
  return { source: 'multipost', skipped: true, version: null, description: null,
    fetchedAt: null, hash: null, elapsedMs: 0 }
}

async function probe(source, type, download) {
  if (source === 'multipost') return multipost()
  const url = new URL(sources[source].probe)
  const yxe = source === 'yixiaoer'
  if (yxe) url.searchParams.set('type', type)
  const start = performance.now()
  const data = await get(url)
  const elapsedMs = Math.round(performance.now() - start)
  const fetchedAt = new Date().toISOString()
  const latest = yxe ? JSON.parse(data).latestVersion : readLatest(data)
  const description = yxe ? latest?.description : latest.releaseNotes
  if (!/^[\w.-]+$/.test(latest?.version ?? '') || typeof description !== 'string')
    throw Error(source + ' 缺少版本或变更说明')
  const result = publicOnly({ source, ...(yxe && { type }), version: latest.version,
    description, fetchedAt, hash: sha256(data), elapsedMs })
  if (download) {
    const name = yxe ? type + '-' + latest.version + '.js' : 'latest.yml'
    let bytes = data
    if (yxe) {
      const link = new URL(latest.downloadUrl)
      if (link.protocol !== 'https:' || link.username || link.password ||
          !link.pathname.endsWith('/index.js')) throw Error('不是公开的 CRAWLER 包')
      bytes = await get(link)
    }
    mkdirSync(join(root, 'tmp'), { recursive: true })
    writeFileSync(join(root, 'tmp', name), bytes)
    result.file = 'tmp/' + name
    result.fileHash = sha256(bytes)
    result.bytes = bytes.length
  }
  return result
}

if (import.meta.main) {
  const { values: { source, type, out, download } } = parseArgs({ options: {
    source: { type: 'string' }, type: { type: 'string', default: 'CRAWLER' },
    out: { type: 'string' }, download: { type: 'boolean' }
  } })
  if (!['CRAWLER', 'RPA', 'DESKTOP'].includes(type) ||
      (source && !Object.hasOwn(sources, source))) throw Error('不支持的探测参数')
  if (download && type !== 'CRAWLER') throw Error('本轮仅下载 CRAWLER 和 latest.yml')
  const keys = source ? [source] : ['yixiaoer', 'crebee', 'multipost']
  const results = await Promise.all(keys.map(key => probe(key, type, download)))
  if (out) writeJson(out, results)
  writeJson(null, results)
}
