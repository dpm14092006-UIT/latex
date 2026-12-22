const { execFile } = require('node:child_process')
const { join } = require('node:path')

const system = name => join(process.env.SystemRoot || 'C:\\Windows', 'System32', name)

module.exports = {
  // Windows 10 and later ship bsdtar, which also reads zip files.
  tar: system('tar.exe'),
  // Windows on Arm runs the x64 app and therefore the x64 engine.
  uv: {
    x64: {
      url: 'https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip',
      sha256: '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f',
      member: 'uv.exe',
    },
  },
  scripts: venv => ({ python: join(venv, 'Scripts', 'python.exe'), kit: join(venv, 'Scripts', 'mineru-kit.exe') }),
  spawnOptions: { windowsHide: true },
  // The launcher starts Python, which starts workers of its own.
  killTree: child => { execFile(system('taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => child.kill()) },
}
