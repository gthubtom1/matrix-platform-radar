import { readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { parse } from 'acorn'
import { simple } from 'acorn-walk'
import { publicOnly, readJson, readLatest, sha256, writeJson } from './probe.mjs'

const member = node => node.computed ? node.property.value : node.property.name
const ordered = obj => Object.fromEntries(Object.keys(obj).sort().map(k => [k, obj[k]]))

// Resolve only the entry module and its TypeScript __exportStar re-exports.
// The bundle is parsed as text. No require, import or evaluation of its code.
function exportedNames(tree, text) {
  const body = tree.body[0]?.expression?.callee?.body?.body ?? []
  const declarations = body.flatMap(s => s.declarations ?? [])
  const modules = declarations.find(v => v.id.name === '__webpack_modules__')?.init
  const entry = declarations.find(v => v.id.name === '__webpack_exports__')?.init
  if (!modules?.properties || !entry?.arguments) throw Error('无法识别 CRAWLER 入口')
  const table = new Map(modules.properties.map(p => [p.key.value, p.value]))
  const seen = new Set(), names = new Set()
  function collect(id) {
    if (seen.has(id)) return
    seen.add(id)
    const fn = table.get(id)
    if (!fn) throw Error('缺少重导出模块')
    const [, target, load] = fn.params
    const stars = new Set()
    for (const statement of fn.body.body) {
      for (const v of statement.declarations ?? []) {
        if (text.slice(v.start, v.end).includes('this.__exportStar')) stars.add(v.id.name)
      }
      const expr = statement.expression
      for (let a = expr; a?.type === 'AssignmentExpression'; a = a.right) {
        if (a.left.object?.name === target.name) names.add(member(a.left))
      }
      if (expr?.type !== 'CallExpression') continue
      const [first, second] = expr.arguments
      if (expr.callee.property?.name === 'defineProperty' && first.name === target.name)
        names.add(second.value)
      if (stars.has(expr.callee.name) && first.callee?.name === load.name && second.name === target.name)
        collect(first.arguments[0].value)
    }
  }
  collect(entry.arguments[0].value)
  names.delete('__esModule')
  names.delete('default')
  if (!names.has('Platforms') || names.has(undefined)) throw Error('无法完整解析导出表')
  return [...names].sort()
}

// Only use the enum initializer bound to .Platforms, not every reference to it.
function enumMembers(call) {
  const assignment = call.arguments[0]?.right
  if (assignment?.left?.type !== 'MemberExpression' || member(assignment.left) !== 'Platforms') return
  const members = {}
  for (const { expression: e } of call.callee.body.body) {
    if (e?.type === 'AssignmentExpression' && e.left.object?.name === call.callee.params[0].name
        && e.right.type === 'Literal') members[member(e.left)] = e.right.value
  }
  return ordered(members)
}

function ports(fn) {
  const arrays = new Map(), result = {}
  for (const statement of fn.body.body) {
    for (const v of statement.declarations ?? []) {
      if (v.init?.type === 'ArrayExpression') arrays.set(v.id.name, v.init.elements.map(e => Number(e.value)))
    }
    for (const branch of statement.cases ?? []) {
      if (!branch.test) continue
      const value = branch.consequent.find(s => s.type === 'ReturnStatement')?.argument
      const pool = value?.expressions?.map(e => arrays.get(e.object?.name)).find(Boolean)
      if (!pool?.length || !pool.every(n => Number.isInteger(n) && n > 0 && n <= 65535))
        throw Error('无法解析签名端口分支')
      result[branch.test.value] = pool.sort((a, b) => a - b)
    }
  }
  return ordered(result)
}

// Preserve public HTTP(S) host + path only. Discard queries, fragments, userinfo,
// dynamic identifiers and static assets. Never request a discovered URL.
function endpoint(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return
  const base = value.split(/[?#]/, 1)[0]
  if (!/^https?:\/\/[\w.-]+\.[a-z]{2,}(?:\/[a-z0-9_./:~-]*)?$/i.test(base)) return
  const { origin, hostname, pathname } = new URL(base)
  if (/^\/(:param\/?)*$/.test(pathname) || /\.(?:jpg|jpeg|png|gif|svg|css|js|ico|woff2?|mp4|webp)$/i.test(pathname)) return
  if (/(?:^|\.)(?:w3\.org|github\.com|example\.com)$|^docs\.|(?:^|[.-])staging\./.test(hostname)) return
  if (/(?:^|\/)(?:[\w-]{28,}|\d{6,})(?:\/|$)/.test(pathname)) return
  return origin + pathname
}

function crawler(data) {
  const text = data.toString()
  const tree = parse(text, { ecmaVersion: 'latest' })
  const names = exportedNames(tree, text)
  let platforms, signPort
  const urls = new Set()
  function add(value) {
    const url = endpoint(value)
    if (url) urls.add(url)
  }
  simple(tree, {
    CallExpression(call) {
      if (call.callee.type === 'FunctionExpression') platforms = enumMembers(call) ?? platforms
    },
    VariableDeclarator(v) {
      if (v.id.name === 'getSignServerUrl') signPort = ports(v.init)
    },
    Literal(node) { add(node.value) },
    TemplateLiteral(node) { add(node.quasis.map(q => q.value.cooked).join(':param')) }
  })
  if (!Object.keys(platforms ?? {}).length || !Object.keys(signPort ?? {}).length || !urls.size)
    throw Error('CRAWLER 清单不完整，请人工核对包结构')
  return { exports: names, platforms, signPort, endpoint: [...urls].sort() }
}

function preloadHashes(dir, prefix = '') {
  const files = {}
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name), name = prefix + entry.name
    if (entry.isDirectory()) Object.assign(files, preloadHashes(path, name + '/'))
    if (entry.isFile()) files[name] = sha256(readFileSync(path))
  }
  return ordered(files)
}

export function snapshot(path, { version, probes, preload } = {}) {
  const data = readFileSync(path), fileHash = sha256(data)
  const source = /\.ya?ml$/i.test(path) ? 'crebee' : 'yixiaoer'
  const probe = probes && readJson(probes).find(p => p.source === source)
  if (probes && (probe?.fileHash !== fileHash || (source === 'yixiaoer' && probe.type !== 'CRAWLER')))
    throw Error('包与探测结果不一致')
  let body
  if (source === 'crebee') {
    body = { source, fileHash, ...readLatest(data) }
    if (preload) body.preload = preloadHashes(preload)
  } else {
    const inferred = /^CRAWLER-(.+)\.js$/.exec(basename(path))?.[1] ??
      /^\d+(?:\.\d+)+$/.exec(basename(dirname(path)))?.[0]
    body = { source, type: 'CRAWLER', version: version ?? probe?.version ?? inferred ?? null,
      fileHash, ...crawler(data) }
  }
  if (probe && probe.version !== body.version) throw Error('版本与探测记录不一致')
  return publicOnly({ ...body, sha256: sha256(JSON.stringify(body)) })
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    version: { type: 'string' }, probes: { type: 'string' }, preload: { type: 'string' },
    out: { type: 'string' }
  } })
  if (positionals.length !== 1) throw Error('请传入 CRAWLER 文件或 latest.yml 路径')
  writeJson(values.out, snapshot(positionals[0], values))
}
