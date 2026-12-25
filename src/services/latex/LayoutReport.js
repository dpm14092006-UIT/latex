const names = {table:'Bảng', math:'Công thức', image:'Hình ảnh', box:'Nội dung'}

export function layoutReport(raw) {
  if (typeof raw !== 'string') return ''
  const messages = []
  const missing = []
  for (const entry of raw.split(',').slice(0,64)) {
    const glyph = /^glyph:u:([0-9A-F]{2,6}):(\d{1,7})$/u.exec(entry)
    if (glyph && parseInt(glyph[1], 16) <= 0x10FFFF) {
      missing.push(`Ký tự “${String.fromCodePoint(parseInt(glyph[1], 16))}”${glyph[2] === '0' ? '' : ` · dòng LaTeX ${glyph[2]}`} · phông PDF không có, nên không in ra`)
      continue
    }
    const match = /^(table|image|math|box):([hv]):([0-9.]{1,18}):(\d{1,7})$/u.exec(entry)
    if (!match || !Number.isFinite(Number(match[3]))) continue
    const [,kind,axis,size,line] = match
    messages.push(names[kind] + (line === '0' ? '' : ' · dòng LaTeX ' + line) + ' · vượt ' +
      (axis === 'h' ? 'chiều ngang ' : 'chiều cao ') + Number(size).toLocaleString('vi',{maximumFractionDigits:2}) + ' pt')
  }
  const total = missing.length + messages.length
  return total ? ['Kiểm tra bố cục PDF · ' + total + (total === 64 ? '+' : '') + ' cảnh báo', ...missing, ...messages,
    ...(messages.length ? ['XeLaTeX báo vùng nội dung quá khổ. Loại nội dung được ước tính theo dòng mã. Hãy kiểm tra trang in.'] : [])].join('\n') : ''
}
