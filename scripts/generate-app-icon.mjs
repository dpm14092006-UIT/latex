// Draws the app icon and writes every file the installers use:
//   packaging/assets/app-icon.svg, app-icon.png, packaging/win/resources/app-icon.ico, packaging/mac/resources/app-icon.icns
// A dark sheet of LaTeX source (the brace) behind the printed page with its text and data.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('..', import.meta.url))
const gradient = (id, from, to, vertical = false) => `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`
const line = (x, y, width, height, opacity = 1) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${height / 2}" fill="#fff" opacity="${opacity}"/>`
const column = (x, top, width, bottom, opacity = 1) => `<rect x="${x}" y="${top}" width="${width}" height="${bottom - top}" rx="14" fill="#fff" opacity="${opacity}"/>`
const brace = (path, width) => `<path d="${path}" fill="none" stroke="#fff" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`
const svg = (defs, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>${defs}</defs>${body}</svg>\n`

const colors = gradient('source', '#3a4be8', '#111a80') + gradient('page', '#6cd8ff', '#2a6cff')
const shadow = '<filter id="shadow" x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#0b1260" flood-opacity=".35"/></filter>'

const sheets = `<rect x="24" y="24" width="318" height="392" rx="72" fill="url(#source)"/>${brace('M142 122C108 122 114 150 114 172C114 194 106 208 82 208C106 208 114 222 114 244C114 266 108 294 142 294', 28)}
<rect x="184" y="100" width="304" height="388" rx="72" fill="url(#page)" filter="url(#shadow)"/>${line(244, 178, 184, 32)}${line(244, 240, 124, 32, 0.75)}
${column(244, 382, 48, 426, 0.7)}${column(312, 348, 48, 426, 0.85)}${column(380, 306, 48, 426)}`
const windowsIcon = svg(colors + shadow, `<g transform="translate(256 256) scale(.96) translate(-256 -256)">${sheets}</g>`)

// 16 to 32 px: one line of text, thicker strokes and no shadow, so nothing turns to grey mush.
const smallIcon = svg(colors, `<rect x="20" y="20" width="330" height="400" rx="76" fill="url(#source)"/>${brace('M142 116C104 116 112 150 112 172C112 194 102 208 78 208C102 208 112 222 112 244C112 266 104 300 142 300', 38)}
<rect x="186" y="104" width="306" height="388" rx="76" fill="url(#page)"/>${line(248, 190, 182, 46)}
${column(248, 366, 50, 422)}${column(314, 328, 50, 422)}${column(380, 286, 50, 422)}`)

// macOS 26 puts a grey plate behind any icon that does not fill the standard shape.
const macIcon = svg(gradient('plate', '#ffffff', '#e3e9f6', true) + colors + shadow, `<rect x="50" y="50" width="412" height="412" rx="93" fill="url(#plate)"/>
<g transform="translate(256 256) scale(.66) translate(-256 -256)">${sheets}</g>`)

function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, png }, index) => {
    const entry = 6 + 16 * index
    header.writeUInt8(size % 256, entry)
    header.writeUInt8(size % 256, entry + 1)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map(image => image.png)])
}

function icns(images) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8)
    head.write(type, 'latin1')
    head.writeUInt32BE(data.length + 8, 4)
    return Buffer.concat([head, data])
  }
  return chunk('icns', Buffer.concat(images.map(({ type, png }) => chunk(type, png))))
}

const browser = await chromium.launch()
try {
  const tab = await browser.newPage()
  const render = async (source, size) => {
    await tab.setViewportSize({ width: size, height: size })
    await tab.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${source}`)
    return tab.screenshot({ omitBackground: true })
  }
  const write = async (path, data) => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), data) }

  await write('packaging/assets/app-icon.svg', windowsIcon)
  await write('packaging/assets/app-icon.png', await render(windowsIcon, 1024))
  const windows = []
  for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256]) windows.push({ size, png: await render(size <= 32 ? smallIcon : windowsIcon, size) })
  await write('packaging/win/resources/app-icon.ico', ico(windows))
  const mac = []
  for (const [type, size] of [['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]) mac.push({ type, png: await render(macIcon, size) })
  await write('packaging/mac/resources/app-icon.icns', icns(mac))
} finally { await browser.close() }
