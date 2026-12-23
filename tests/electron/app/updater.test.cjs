const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { mkdtemp, readFile, readdir, rm, writeFile, mkdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { appBundlePath, compareVersions, createUpdater, installerName, parseChecksum, parseVersion, selectRelease } = require('../../../electron/app/updater.cjs')

const base = 'https://github.com/dpm14092006-UIT/latex/releases/download'
function release(version, overrides = {}) {
  const name = installerName(version)
  return {
    tag_name: `v${version}`, name: `Viet Latex Studio ${version}`, body: 'Ghi chú', draft: false, prerelease: false,
    assets: [
      { name, size: 11, browser_download_url: `${base}/v${version}/${name}` },
      { name: `${name}.sha256`, size: 90, browser_download_url: `${base}/v${version}/${name}.sha256` },
    ],
    ...overrides,
  }
}

test('versions compare numerically and reject malformed input', () => {
  assert.deepEqual(parseVersion('v0.5.10'), [0, 5, 10])
  assert.equal(parseVersion('0.5'), null)
  assert.equal(parseVersion('0.5.6-beta'), null)
  assert.equal(compareVersions('0.5.10', '0.5.9'), 1)
  assert.equal(compareVersions('v1.0.0', '1.0.0'), 0)
  assert.equal(compareVersions('0.9.9', '1.0.0'), -1)
  assert.throws(() => compareVersions('x', '1.0.0'))
})

test('selectRelease only accepts newer published releases with trusted assets', () => {
  assert.equal(selectRelease(release('0.5.6'), '0.5.6'), null)
  assert.equal(selectRelease(release('0.5.5'), '0.5.6'), null)
  assert.equal(selectRelease(release('0.5.7', { draft: true }), '0.5.6'), null)
  assert.equal(selectRelease(release('0.5.7', { prerelease: true }), '0.5.6'), null)
  assert.equal(selectRelease(release('0.5.7', { tag_name: 'nightly' }), '0.5.6'), null)
  const found = selectRelease(release('0.5.7'), '0.5.6')
  assert.equal(found.version, '0.5.7')
  assert.equal(found.installer.size, 11)
  assert.match(found.pageUrl, /releases\/tag\/v0\.5\.7$/)
  const foreign = release('0.5.7')
  foreign.assets[0].browser_download_url = 'https://evil.example/Viet-Latex-Studio-0.5.7-universal.dmg'
  assert.equal(selectRelease(foreign, '0.5.6').installer, null, 'assets outside the repository release are ignored')
  const noChecksum = release('0.5.7')
  noChecksum.assets.pop()
  assert.equal(selectRelease(noChecksum, '0.5.6').installer, null)
})

test('start removes installers of this version or older and keeps the newer one', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vls-updater-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const downloads = join(directory, 'downloads')
  await mkdir(downloads)
  const names = [installerName('0.5.5'), installerName('0.5.6', 'win32'), `${installerName('0.5.6')}.part`, installerName('0.5.7'), 'notes.txt']
  for (const name of names) await writeFile(join(downloads, name), 'x')
  const updater = createUpdater({ app: { isPackaged: false }, directory, currentVersion: '0.5.6', fetch: fakeFetch({}) })
  await updater.start({ automatic: false })
  assert.deepEqual((await readdir(downloads)).sort(), [installerName('0.5.7'), 'notes.txt'].sort())
})

test('parseChecksum reads shasum output for the named file only', () => {
  const hash = 'a'.repeat(64)
  assert.equal(parseChecksum(`${hash}  file.dmg\n`, 'file.dmg'), hash)
  assert.equal(parseChecksum(`${'B'.repeat(64)} *file.dmg`, 'file.dmg'), 'b'.repeat(64))
  assert.throws(() => parseChecksum(`${hash}  other.dmg\n`, 'file.dmg'))
})

test('appBundlePath finds the .app around the executable', () => {
  assert.equal(appBundlePath('/Applications/Viet Latex Studio.app/Contents/MacOS/Viet Latex Studio'), '/Applications/Viet Latex Studio.app')
  assert.equal(appBundlePath('/usr/local/bin/electron'), null)
})

function fakeFetch(routes) {
  return async url => {
    const body = routes[url]
    if (body === undefined) return new Response('missing', { status: 404 })
    return typeof body === 'object' && !(body instanceof Uint8Array) ? Response.json(body) : new Response(body, { headers: { 'content-length': String(Buffer.byteLength(body)) } })
  }
}

async function harness(t, { payload = Buffer.from('hello world'), checksum, platform = 'linux', skippedVersion, wrapFetch = fetch => fetch, stallMs } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'vls-updater-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  if (skippedVersion) { await writeFile(join(directory, 'settings.json'), JSON.stringify({ autoCheck: true, skippedVersion })) }
  const info = release('0.5.7')
  const sha = checksum || createHash('sha256').update(payload).digest('hex')
  const statuses = [], opened = []
  const routes = {
    'https://feed.test/latest': info,
    [info.assets[0].browser_download_url]: payload,
    [info.assets[1].browser_download_url]: `${sha}  ${info.assets[0].name}\n`,
  }
  const updater = createUpdater({
    app: { getVersion: () => '0.5.6', isPackaged: false, getPath: () => '/tmp', quit: () => {} },
    shell: { openPath: async path => { opened.push(path); return '' } },
    fetch: wrapFetch(fakeFetch(routes)),
    feedUrl: 'https://feed.test/latest', directory, platform, stallMs,
    onStatus: status => statuses.push(status.status),
  })
  await updater.start({ automatic: false })
  return { updater, directory, statuses, opened, routes }
}

test('a manual recheck preserves a verified installer for the same release', async t => {
  const { updater } = await harness(t)
  await updater.check({ manual: true })
  await updater.download()
  assert.equal((await updater.check({ manual: true })).status, 'ready')
  assert.equal((await updater.install()).manual, true)
})

test('a failed manual recheck leaves the verified installer usable', async t => {
  let failFeed = false
  const { updater } = await harness(t, { wrapFetch: fetch => async url => {
    if (failFeed && url === 'https://feed.test/latest') throw new Error('offline')
    return fetch(url)
  } })
  await updater.check({ manual: true })
  await updater.download()
  failFeed = true
  const status = await updater.check({ manual: true })
  assert.equal(status.status, 'ready')
  assert.match(status.error, /offline/)
  assert.equal((await updater.install()).manual, true)
})

const untilAborted = signal => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))

test('a silent update server ends the check with an error', async t => {
  const { updater } = await harness(t, { stallMs: 30, wrapFetch: () => (_url, { signal }) => untilAborted(signal) })
  const status = await updater.check({ manual: true })
  assert.equal(status.status, 'error')
  assert.match(status.error, /không phản hồi/)
})

test('a download that stops midway fails and can be repeated', async t => {
  let stall = true
  const { updater, directory } = await harness(t, { stallMs: 100, wrapFetch: fetch => url => {
    if (!stall || !url.endsWith('.dmg')) return fetch(url)
    return new Response(new ReadableStream({ start: stream => stream.enqueue(Buffer.from('hello')) }))
  } })
  await updater.check({ manual: true })
  await assert.rejects(updater.download(), /không phản hồi/)
  assert.deepEqual(await readdir(join(directory, 'downloads')), [])
  stall = false
  await updater.check({ manual: true })
  assert.equal((await updater.download()).status, 'ready')
})

test('an installer changed after the download is never opened', async t => {
  const { updater, directory, opened } = await harness(t)
  await updater.check({ manual: true })
  await updater.download()
  await writeFile(join(directory, 'downloads', installerName('0.5.7')), 'HELLO WORLD')
  await assert.rejects(updater.install(), /thay đổi/)
  assert.deepEqual(opened, [])
  assert.equal(updater.status().status, 'available')
  await updater.download()
  assert.equal((await updater.install()).manual, true)
})

test('manual checks cannot replace the release during download', async t => {
  let resume, reached
  const held = new Promise(resolve => { resume = resolve })
  const fetching = new Promise(resolve => { reached = resolve })
  let feedRequests = 0
  const { updater, routes } = await harness(t, { wrapFetch: fetch => async url => {
    if (url === 'https://feed.test/latest') feedRequests++
    if (url.endsWith('.dmg')) { reached(); await held }
    return fetch(url)
  } })
  await updater.check({ manual: true })
  const download = updater.download()
  await fetching
  routes['https://feed.test/latest'] = release('0.5.8')
  const checked = await updater.check({ manual: true })
  assert.equal(checked.status, 'downloading')
  assert.equal(checked.version, '0.5.7')
  assert.equal(feedRequests, 1)
  resume()
  assert.equal((await download).status, 'ready')
  assert.equal((await updater.install()).manual, true)
  assert.equal((await updater.check({ manual: true })).version, '0.5.8')
})

test('check, download and verify a release, then hand the DMG to Finder when not installable', async t => {
  const { updater, directory, statuses, opened } = await harness(t)
  const checked = await updater.check({ manual: true })
  assert.equal(checked.status, 'available')
  assert.equal(checked.version, '0.5.7')
  assert.equal(checked.downloadable, true)
  assert.equal(checked.canInstall, false)
  const downloaded = await updater.download()
  assert.equal(downloaded.status, 'ready')
  const file = join(directory, 'downloads', installerName('0.5.7'))
  assert.equal(await readFile(file, 'utf8'), 'hello world')
  assert.deepEqual(await readdir(join(directory, 'downloads')), [installerName('0.5.7')])
  const result = await updater.install()
  assert.equal(result.manual, true)
  assert.deepEqual(opened, [file])
  assert.ok(statuses.includes('checking') && statuses.includes('downloading'))
  // A second download reuses the verified file.
  assert.equal((await updater.download()).status, 'ready')
})

test('a checksum mismatch discards the download', async t => {
  const { updater, directory } = await harness(t, { checksum: 'f'.repeat(64) })
  await updater.check({ manual: true })
  await assert.rejects(updater.download(), /SHA-256/)
  assert.equal(updater.status().status, 'error')
  assert.deepEqual(await readdir(join(directory, 'downloads')), [])
  await assert.rejects(updater.install(), /tải bản cập nhật/)
})

test('a skipped version is hidden from automatic checks but not manual ones', async t => {
  const { updater } = await harness(t, { skippedVersion: '0.5.7' })
  assert.equal((await updater.check()).status, 'up-to-date')
  assert.equal((await updater.check({ manual: true })).status, 'available')
})

test('skip and auto-check preferences persist', async t => {
  const { updater, directory } = await harness(t)
  await updater.check({ manual: true })
  assert.equal((await updater.skip()).skippedVersion, '0.5.7')
  assert.equal((await updater.setAutoCheck(false)).autoCheck, false)
  updater.stop()
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'settings.json'), 'utf8')), { autoCheck: false, skippedVersion: '0.5.7' })
})

test('feed errors are reported without throwing', async t => {
  const { updater } = await harness(t)
  const broken = createUpdater({ app: { getVersion: () => '0.5.6', isPackaged: false, getPath: () => '/tmp' }, shell: {}, fetch: async () => new Response('', { status: 503 }), directory: join(tmpdir(), 'unused'), feedUrl: 'https://feed.test/x' })
  const status = await broken.check({ manual: true })
  assert.equal(status.status, 'error')
  assert.match(status.error, /503/)
  assert.equal(updater.status().status, 'idle')
  const empty = createUpdater({ app: { getVersion: () => '0.5.6', isPackaged: false, getPath: () => '/tmp' }, shell: {}, fetch: async () => new Response('', { status: 404 }), directory: join(tmpdir(), 'unused'), feedUrl: 'https://feed.test/x' })
  assert.equal((await empty.check({ manual: true })).status, 'up-to-date', 'no published release yet')
})

test('Windows picks the NSIS Setup.exe asset', () => {
  const info = release('0.5.7')
  const setup = installerName('0.5.7', 'win32')
  assert.equal(setup, 'Viet-Latex-Studio-0.5.7-Setup.exe')
  assert.equal(selectRelease(info, '0.5.6', 'win32').installer, null, 'a DMG-only release has nothing for Windows')
  info.assets.push(
    { name: setup, size: 11, browser_download_url: `${base}/v0.5.7/${setup}` },
    { name: `${setup}.sha256`, size: 90, browser_download_url: `${base}/v0.5.7/${setup}.sha256` },
  )
  assert.equal(selectRelease(info, '0.5.6', 'win32').installer.name, setup)
  assert.equal(selectRelease(info, '0.5.6', 'darwin').installer.name, installerName('0.5.7'))
})

test('Windows NSIS install runs the verified Setup.exe silently after the app quits', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vls-updater-win-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const payload = Buffer.from('setup bytes')
  const setup = installerName('0.5.7', 'win32')
  const info = release('0.5.7', { assets: [
    { name: setup, size: payload.length, browser_download_url: `${base}/v0.5.7/${setup}` },
    { name: `${setup}.sha256`, size: 90, browser_download_url: `${base}/v0.5.7/${setup}.sha256` },
  ] })
  const calls = []
  let resumeInstall, reachedInstall
  const preparing = new Promise(resolve => { reachedInstall = resolve })
  const held = new Promise(resolve => { resumeInstall = resolve })
  let quitCallback = null
  const exe = join('C:', 'Users', 'u', 'AppData', 'Local', 'Programs', 'viet-latex-studio', 'Viet Latex Studio.exe')
  const updater = createUpdater({
    app: { getVersion: () => '0.5.6', isPackaged: true, getName: () => 'latex-word-studio', getPath: () => exe },
    shell: {}, directory, platform: 'win32', feedUrl: 'https://feed.test/latest', env: {},
    exists: path => path.endsWith('Uninstall Viet Latex Studio.exe'),
    fetch: fakeFetch({
      'https://feed.test/latest': info,
      [info.assets[0].browser_download_url]: payload,
      [info.assets[1].browser_download_url]: `${createHash('sha256').update(payload).digest('hex')}  ${setup}\n`,
    }),
    beforeInstall: async () => { calls.push('backup'); reachedInstall(); await held },
    requestQuit: () => calls.push('quit'),
    onQuit: callback => { quitCallback = callback },
    launch: (file, args, options) => { calls.push({ file, args, detached: options.detached }); return { unref() {} } },
  })
  await updater.start({ automatic: false })
  assert.equal((await updater.check({ manual: true })).canInstall, true)
  await updater.download()
  const install = updater.install()
  await preparing
  assert.equal((await updater.check({ manual: true })).status, 'installing', 'manual checks cannot change a staged release')
  await assert.rejects(updater.download(), /Đang cài/)
  resumeInstall()
  await install
  assert.deepEqual(calls, ['backup', 'quit'], 'nothing runs before the app has quit')
  quitCallback()
  assert.deepEqual(calls[2], { file: join(directory, 'downloads', setup), args: ['/S', '--updated', '--force-run'], detached: true })
})

test('a portable Windows run is not updated in place', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vls-updater-portable-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const updater = createUpdater({
    app: { getVersion: () => '0.5.6', isPackaged: true, getName: () => 'latex-word-studio', getPath: () => join('C:', 'Temp', 'x', 'Viet Latex Studio.exe') },
    shell: {}, fetch: async () => new Response('', { status: 404 }), directory, platform: 'win32',
    env: { PORTABLE_EXECUTABLE_FILE: join('D:', 'Viet-Latex-Studio-0.5.1-Portable.exe') }, exists: () => true,
  })
  assert.equal(updater.status().canInstall, false)
})

async function cancellableInstallHarness(t, platform, { beforeInstall = async () => {}, wrapRun = run => run } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'vls-updater-cancel-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const name = installerName('0.5.7', platform)
  const payload = Buffer.from('hello world')
  const info = release('0.5.7', { assets: [
    { name, size: payload.length, browser_download_url: `${base}/v0.5.7/${name}` },
    { name: `${name}.sha256`, size: 90, browser_download_url: `${base}/v0.5.7/${name}.sha256` },
  ] })
  const callbacks = [], launches = [], unsubscribed = []
  const bundle = join(directory, 'Viet Latex Studio.app')
  const updater = createUpdater({
    app: { getVersion: () => '0.5.6', isPackaged: true, getName: () => 'Viet Latex Studio', getPath: key => key === 'exe' ? join(bundle, 'Contents', 'MacOS', 'Viet Latex Studio') : join(directory, 'appdata') },
    directory, platform, shell: {}, env: {}, exists: () => true,
    feedUrl: 'https://feed.test/latest',
    fetch: fakeFetch({
      'https://feed.test/latest': info,
      [info.assets[0].browser_download_url]: payload,
      [info.assets[1].browser_download_url]: `${createHash('sha256').update(payload).digest('hex')}  ${name}\n`,
    }),
    beforeInstall,
    onQuit: callback => { callbacks.push(callback); return () => unsubscribed.push(callback) },
    requestQuit: () => {},
    launch: (file, args) => { launches.push({ file, args }); return { unref() {} } },
    run: wrapRun(async (file, args) => {
      if (file.endsWith('PlistBuddy')) return { stdout: args[1].includes('CFBundleShortVersionString') ? '0.5.7' : 'vn.vietlatex.studio' }
      if (file.endsWith('ditto')) { await mkdir(args[1], { recursive: true }); await writeFile(join(args[1], 'staged-marker'), 'new app') }
      return { stdout: '', stderr: 'TeamIdentifier=not set' }
    }),
  })
  await updater.start({ automatic: false })
  await updater.check({ manual: true })
  await updater.download()
  return { updater, directory, callbacks, launches, unsubscribed }
}

for (const platform of ['win32', 'darwin']) test(`${platform} cancelled quit disarms installation, cleans staging and allows retry`, async t => {
  const { updater, directory, callbacks, launches, unsubscribed } = await cancellableInstallHarness(t, platform)
  await updater.install()
  assert.equal(updater.status().status, 'installing')
  assert.equal(launches.length, 0, 'no installer/helper starts before quit is accepted')
  const cancelled = callbacks[0]
  assert.equal((await updater.cancelInstall('Lưu tài liệu thất bại.')).status, 'ready')
  assert.match(updater.status().error, /Lưu tài liệu/)
  assert.deepEqual(unsubscribed, [cancelled])
  assert.deepEqual((await readdir(directory)).filter(name => /^\.Viet Latex Studio-update-/.test(name)), [])
  cancelled()
  assert.equal(launches.length, 0, 'a later ordinary quit cannot trigger the cancelled update')
  assert.equal((await updater.check({ manual: true })).status, 'ready')
  await updater.install()
  cancelled()
  assert.equal(launches.length, 0, 'old callbacks cannot trigger a newer installation attempt')
  callbacks[1]()
  callbacks[1]()
  assert.equal(launches.length, 1, 'accepted quit starts exactly one installer')
})

test('cancelling during preparation prevents late quit registration and allows retry', async t => {
  let resume, reached, preparations = 0
  const held = new Promise(resolve => { resume = resolve })
  const preparing = new Promise(resolve => { reached = resolve })
  const { updater, callbacks, launches } = await cancellableInstallHarness(t, 'win32', { beforeInstall: async () => {
    if (++preparations === 1) { reached(); await held }
  } })
  const install = updater.install()
  await preparing
  const cancellation = updater.cancelInstall()
  assert.equal(updater.status().status, 'ready')
  resume()
  await Promise.all([install, cancellation])
  assert.equal(callbacks.length, 0)
  assert.equal(launches.length, 0)
  await updater.install()
  callbacks[0]()
  assert.equal(launches.length, 1)
})

test('macOS cancellation stops an active staging command before removing its partial copy', async t => {
  let reached
  const copying = new Promise(resolve => { reached = resolve })
  const { updater, directory, callbacks, launches } = await cancellableInstallHarness(t, 'darwin', { wrapRun: run => async (file, args, options) => {
    const result = await run(file, args, options)
    if (file.endsWith('ditto')) {
      reached()
      await new Promise((_, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('copy cancelled')), { once: true })
        if (options.signal.aborted) reject(new Error('copy cancelled'))
      })
    }
    return result
  } })
  const install = updater.install()
  await copying
  const cancellation = updater.cancelInstall()
  await Promise.all([install, cancellation])
  assert.equal(updater.status().status, 'ready')
  assert.equal(callbacks.length, 0)
  assert.equal(launches.length, 0)
  assert.deepEqual((await readdir(directory)).filter(name => /^\.Viet Latex Studio-update-/.test(name)), [])
})

test('macOS detaches a partially mounted image when attach is cancelled', async t => {
  let reached
  const attaching = new Promise(resolve => { reached = resolve })
  const mountActions = []
  const { updater, callbacks, launches } = await cancellableInstallHarness(t, 'darwin', { wrapRun: run => async (file, args, options) => {
    if (file.endsWith('hdiutil')) {
      mountActions.push({ action: args[0], mount: args[args[0] === 'attach' ? args.length - 1 : 1], aborted: options.signal?.aborted })
      if (args[0] === 'attach') {
        reached()
        await new Promise((_, reject) => {
          options.signal.addEventListener('abort', () => reject(new Error('attach cancelled after mount')), { once: true })
        })
      }
    }
    return run(file, args, options)
  } })
  const install = updater.install()
  await attaching
  await Promise.all([install, updater.cancelInstall()])
  assert.deepEqual(mountActions.map(item => item.action), ['attach', 'detach'])
  assert.equal(mountActions[0].mount, mountActions[1].mount)
  assert.equal(mountActions[1].aborted, undefined, 'cleanup must not inherit the aborted installation signal')
  assert.equal(updater.status().status, 'ready')
  assert.equal(callbacks.length, 0)
  assert.equal(launches.length, 0)
})
