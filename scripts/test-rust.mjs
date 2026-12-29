// Runs the Rust tests; on CI it also reports what failed where everybody can read it.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'

const child = spawn('cargo', ['test', '--locked', '--no-fail-fast', ...process.argv.slice(2)], { cwd: join(import.meta.dirname, '../rust'), stdio: ['inherit', 'pipe', 'inherit'] })
let output = ''
child.stdout.on('data', part => { process.stdout.write(part); output += part })
child.on('error', error => { throw error })
child.on('close', code => {
  if (code && process.env.GITHUB_ACTIONS) {
    // Each program lists its failed tests with their messages under "failures:".
    for (const [, text] of output.matchAll(/\nfailures:\n\n(----[\s\S]*?)\n\nfailures:/g)) {
      console.log(`::error title=Rust test::${text.slice(0, 3000).replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`)
    }
  }
  process.exitCode = code ?? 1
})
