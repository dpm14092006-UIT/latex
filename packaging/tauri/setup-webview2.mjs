// Downloads the small WebView2 installer of Microsoft into tools/webview2. Its
// contents change without notice, so its signature is checked, not a digest.
import { execFileSync } from 'node:child_process'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const folder = fileURLToPath(new URL('../../tools/webview2', import.meta.url))
const response = await fetch('https://go.microsoft.com/fwlink/p/?LinkId=2124703', { signal: AbortSignal.timeout(120_000) })
if (!response.ok) throw new Error(`WebView2: ${response.status}`)
await mkdir(folder, { recursive: true })
const temporary = join(folder, 'download.exe')
try {
  await writeFile(temporary, Buffer.from(await response.arrayBuffer()))
  const check = '$s = Get-AuthenticodeSignature -LiteralPath $env:FILE; "$($s.Status) $($s.SignerCertificate.Subject)"'
  const env = { ...process.env, FILE: temporary }
  // Another PowerShell may have left its own modules here, which this one cannot load.
  delete env.PSModulePath
  const signature = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', check], { env, encoding: 'utf8' }).trim()
  if (!/^Valid .*\bO=Microsoft Corporation\b/.test(signature)) throw new Error(`Chữ ký của bộ cài WebView2 không đúng: ${signature}`)
  await rename(temporary, join(folder, 'MicrosoftEdgeWebview2Setup.exe'))
} finally { await rm(temporary, { force: true }) }
console.log(`WebView2 installer ready: ${folder}`)
