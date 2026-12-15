const names = {table:'Bảng', math:'Công thức', image:'Hình ảnh', box:'Nội dung'}

export function layoutReport(raw) {
  if (typeof raw !== 'string') return ''
  const messages = []
  for (const entry of raw.split(',').slice(0,64)) {
    const match = /^(table|image|math|box):([hv]):([0-9.]{1,18}):(\d{1,7})$/u.exec(entry)
    if (!match || !Number.isFinite(Number(match[3]))) continue
    const [,kind,axis,size,line] = match
    messages.push(names[kind] + (line === '0' ? '' : ' · dòng LaTeX ' + line) + ' · vượt ' +
      (axis === 'h' ? 'chiều ngang ' : 'chiều cao ') + Number(size).toLocaleString('vi',{maximumFractionDigits:2}) + ' pt')
  }
  return messages.length ? ['Kiểm tra bố cục PDF · ' + messages.length + (messages.length === 64 ? '+' : '') + ' cảnh báo', ...messages,
    'XeLaTeX báo vùng nội dung quá khổ. Loại nội dung được ước tính theo dòng mã. Hãy kiểm tra trang in.'].join('\n') : ''
}
