// Conservative, offline suggestions. Never change text without an explicit edit.
const phrases = new Map([
  ['xữ lý','xử lý'], ['xữ lí','xử lí'], ['xử lý dử liệu','xử lý dữ liệu'],
  ['dử liệu','dữ liệu'], ['dữ liêu','dữ liệu'], ['nghiêng cứu','nghiên cứu'],
  ['nghiên cúu','nghiên cứu'], ['lý thuyêt','lý thuyết'], ['giã thuyết','giả thuyết'],
  ['giả thuyêt','giả thuyết'], ['kết qủa','kết quả'],
  ['phân tích dử liệu','phân tích dữ liệu'], ['đặc điễm','đặc điểm'], ['kĩ thuât','kĩ thuật'],
  ['kỹ thuât','kỹ thuật'], ['sữ dụng','sử dụng'], ['áp dung','áp dụng'],
  ['khã năng','khả năng'], ['thực tiển','thực tiễn'], ['diển giải','diễn giải'],
  ['diển đạt','diễn đạt'], ['biễu đồ','biểu đồ'], ['thuật tóan','thuật toán'],
  ['sắp sếp','sắp xếp'], ['bổ xung','bổ sung'], ['bỗ sung','bổ sung'],
  ['cơ sỡ','cơ sở'], ['cơ sờ','cơ sở'], ['chĩnh sửa','chỉnh sửa'], ['chỉnh sữa','chỉnh sửa'],
  ['trích dẩn','trích dẫn'], ['hướng dẩn','hướng dẫn'], ['tài liêu','tài liệu'],
  ['tham khão','tham khảo'], ['kiễm tra','kiểm tra'], ['dẩn chứng','dẫn chứng'],
  ['xác xuất','xác suất'], ['sát suất','xác suất'], ['sai xót','sai sót'],
  ['hổ trợ','hỗ trợ'], ['hiệu xuất','hiệu suất'],
  ['kết luận rằng rằng','kết luận rằng'], ['mô phõng','mô phỏng'], ['nổ lực','nỗ lực'],
  ['đề suất','đề xuất'], ['chính tã','chính tả'],
])
const phrasePattern = new RegExp('(?<![\\p{L}\\p{M}])(' + [...phrases.keys()].join('|') + ')(?![\\p{L}\\p{M}])','giu')
// Vietnamese doubles many words on purpose (luôn luôn, từ từ, xanh xanh), so
// only report words that are never doubled in correct writing.
const neverDoubled = ['và','của','các','những','được','bị','cho','với','trong','là','thì','mà','để','khi','nếu','vì','nên','hoặc','tại','theo','bởi','rằng','này','về','đến','từng',
  'lỗi','toán','liệu','pháp','thuyết','nghiên','cứu','trình','phương','thống','luận','giả','mô','thức','hàm','biến','số','bảng','hình','chương','mục','dữ','kết','phân','tích',
  'the','of','and','is','are','was','for','with','that','this']
const doubledPattern = new RegExp('(?<![\\p{L}\\p{M}])(' + neverDoubled.join('|') + ') +\\1(?![\\p{L}\\p{M}])', 'iu')
const abbreviations = new Set(['al','etc','vs','fig','figs','eq','eqs','tab','sec','ch','vol','no','pp','ed','eds','cf','ca','approx','resp','ref','refs','dr','mr','mrs','ms','prof','st','inc','ltd','co','dept','univ',
  'ts','ths','pgs','gs','cn','bs','ks','tp','tr','vd','nxb','ncs','sv','gv'])
// A single letter (v.v., i.e., p.) or a known abbreviation does not end a sentence.
const sentencePattern = /(?<![\p{L}\p{M}.])([\p{L}\p{M}]{2,})[.!?] +\p{Ll}/gu
export function checkVietnamese(value, issue) {
  const text = value.normalize('NFC').replace(/(?:https?:\/\/|www\.)\S+|(?<!\S)\S+@\S+|\$[^$\n]*\$/giu,'◊')
  if (!text.trim()) return
  for (const match of text.matchAll(phrasePattern)) {
    issue('Kiểm tra chính tả · “' + match[0] + '” → “' + phrases.get(match[0].toLocaleLowerCase('vi')) + '”')
  }
  function warn(regex, label, accept = () => true) {
    const match = regex.global ? [...text.matchAll(regex)].find(accept) : text.match(regex)
    if (match) issue(label + ' · ' + text.slice(Math.max(0, match.index - 20), match.index + 42))
  }
  warn(/ {2,}/u, 'Khoảng trắng thừa')
  warn(/(?<! ) +[,.;:!?]/u, 'Khoảng trắng trước dấu câu')
  warn(doubledPattern, 'Kiểm tra từ lặp')
  warn(/\b(?:TODO|FIXME)\b/iu, 'Việc chưa hoàn tất')
  warn(/(?<![\p{L}\p{N}_])\d+(?:[.,]\d+)?(?:kg|cm|km|mm|mL|µm|MHz|kHz|GHz|kW|mg|ms)(?![\p{L}\p{N}_])/u, 'Nên cách số và đơn vị đo')
  warn(sentencePattern, 'Kiểm tra viết hoa đầu câu', match => !abbreviations.has(match[1].toLowerCase()))
}
