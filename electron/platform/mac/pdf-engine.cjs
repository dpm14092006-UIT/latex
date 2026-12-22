const { join } = require('node:path')

module.exports = {
  tar: '/usr/bin/tar',
  // The engine's libraries are published for Apple silicon only.
  uv: {
    arm64: {
      url: 'https://github.com/astral-sh/uv/releases/download/0.14.0/uv-aarch64-apple-darwin.tar.gz',
      sha256: '9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1',
      member: 'uv-aarch64-apple-darwin/uv',
    },
  },
  scripts: venv => ({ python: join(venv, 'bin', 'python'), kit: join(venv, 'bin', 'mineru-kit') }),
  // Its own process group, so the workers it starts can be stopped with it.
  spawnOptions: { detached: true },
  killTree: child => { try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') } },
}
