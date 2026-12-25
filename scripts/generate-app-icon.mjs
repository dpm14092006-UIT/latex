// Draws the app icon and writes every file the installers use:
//   packaging/assets/app-icon.svg, app-icon.png, packaging/win/resources/app-icon.ico, packaging/mac/resources/app-icon.icns
// The V is Computer Modern Bold, LaTeX's own typeface (KaTeX_Main-Bold, SIL OFL).
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('..', import.meta.url))
const LETTER = 'M592 686Q613 683 724 683Q823 683 835 686H843V624H744L611 315Q503 66 488 33Q473 0 465 -5L460 -7H409L403 -5Q395 0 380 33Q365 66 257 315L124 624H25V686H36Q55 683 190 683Q346 683 364 686H377V624H289L384 403L480 185L492 212Q504 240 529 298Q554 356 575 405L670 624H582V686Z'
const letter = (centerX, centerY, scale) => `<path fill="#fff" transform="translate(${centerX - 434 * scale} ${centerY + 339.5 * scale}) scale(${scale} ${-scale})" d="${LETTER}"/>`
const line = (x, y, width, height, color) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${height / 2}" fill="${color}"/>`
const gradient = (id, top, bottom) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`
const svg = (defs, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>${defs}</defs>${body}</svg>\n`

const block = gradient('block', '#14757d', '#0b4f56')
const page = gradient('page', '#e2eff0', '#bcd8da')

// Windows: a page with the letter block in front.
const windowsIcon = svg(block + page, `<rect x="146" y="24" width="342" height="464" rx="40" fill="url(#page)"/>
${line(330, 92, 110, 24, '#4f979c')}${[156, 216, 276, 336].map(y => line(330, y, 110, 22, '#7fb3b7')).join('')}${line(194, 408, 246, 22, '#7fb3b7')}
<rect x="24" y="126" width="270" height="250" rx="44" fill="url(#block)"/>${letter(159, 251, 0.235)}`)

// 16 to 32 px: a larger block and three thick lines, so nothing turns to grey mush.
const smallIcon = svg(block + page, `<rect x="160" y="16" width="336" height="480" rx="48" fill="url(#page)"/>
${[88, 232, 376].map(y => line(y === 376 ? 208 : 376, y + (y === 376 ? 28 : 0), y === 376 ? 240 : 80, 40, '#6fabaf')).join('')}
<rect x="16" y="96" width="320" height="288" rx="52" fill="url(#block)"/>${letter(176, 240, 0.32)}`)

// macOS 26 puts a grey plate behind any icon that does not fill the standard shape.
const macIcon = svg(gradient('plate', '#ffffff', '#dfe9ea') + block + page, `<rect x="50" y="50" width="412" height="412" rx="93" fill="url(#plate)"/>
<g transform="translate(256 256) scale(.66) translate(-256 -256)"><rect x="146" y="24" width="342" height="464" rx="40" fill="#fff" stroke="#b9d3d5" stroke-width="7"/>
${line(330, 92, 110, 24, '#4f979c')}${[156, 216, 276, 336].map(y => line(330, y, 110, 22, '#7fb3b7')).join('')}${line(194, 408, 246, 22, '#7fb3b7')}
<rect x="24" y="126" width="270" height="250" rx="44" fill="url(#block)"/>${letter(159, 251, 0.235)}</g>`)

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
