// "/" quick-insert menu for the draft editor: the command list, the trigger
// rule and the filter. Pure functions so they run under node --test; the
// editor wiring lives in components/SlashMenu.jsx and EditorPane.jsx.
import { foldSearchText } from './TextSearch.js'

const SLASH_QUERY_MAX_LENGTH = 32

// `requires`: schema node the command inserts; `needs`: editor capability
// (a callback prop or menu) that must be present. Missing ones hide the item.
export const SLASH_COMMANDS = [
  { id: 'heading-1', label: 'Tiêu đề 1', hint: 'Tiêu đề lớn', keywords: ['h1', 'heading', 'section', 'chuong', 'muc'], requires: 'heading' },
  { id: 'heading-2', label: 'Tiêu đề 2', hint: 'Tiêu đề vừa', keywords: ['h2', 'heading', 'subsection', 'muc con'], requires: 'heading' },
  { id: 'heading-3', label: 'Tiêu đề 3', hint: 'Tiêu đề nhỏ', keywords: ['h3', 'heading', 'subsubsection'], requires: 'heading' },
  { id: 'paragraph', label: 'Đoạn văn', hint: 'Chữ thường', keywords: ['p', 'paragraph', 'text', 'van ban'], requires: 'paragraph' },
  { id: 'bullet-list', label: 'Danh sách', hint: 'Gạch đầu dòng', keywords: ['ul', 'list', 'bullet', 'itemize', 'gach dau dong'], requires: 'bulletList' },
  { id: 'ordered-list', label: 'Danh sách đánh số', hint: '1. 2. 3.', keywords: ['ol', 'list', 'numbered', 'enumerate', 'so thu tu'], requires: 'orderedList' },
  { id: 'blockquote', label: 'Khối trích dẫn', hint: 'Đoạn trích thụt lề', keywords: ['quote', 'blockquote', 'quotation'], requires: 'blockquote' },
  { id: 'code-block', label: 'Khối mã', hint: 'Mã nguồn, giữ nguyên khoảng trắng', keywords: ['code', 'verbatim', 'lap trinh'], requires: 'codeBlock' },
  { id: 'formula', label: 'Công thức', hint: 'Toán học', keywords: ['math', 'formula', 'equation', 'latex', 'toan', 'phuong trinh'], needs: 'formula' },
  { id: 'table', label: 'Bảng 3 × 3', hint: 'Bảng trống có hàng tiêu đề', keywords: ['table', 'tabular', 'grid', 'bang'], requires: 'table' },
  { id: 'table-library', label: 'Bảng từ thư viện', hint: 'Chọn mẫu bảng', keywords: ['table', 'template', 'mau', 'thu vien'], needs: 'tableLibrary' },
  { id: 'image', label: 'Hình ảnh', hint: 'Chèn ảnh từ máy', keywords: ['image', 'picture', 'figure', 'anh', 'hinh'], needs: 'image' },
  { id: 'citation', label: 'Trích dẫn', hint: 'Trích dẫn tài liệu tham khảo', keywords: ['cite', 'citation', 'reference', 'tai lieu', 'tham khao'], needs: 'references' },
  { id: 'cross-reference', label: 'Tham chiếu chéo', hint: 'Số mục, công thức, hình, bảng', keywords: ['ref', 'cross reference', 'label', 'nhan', 'xem muc'], requires: 'crossReference' },
  { id: 'footnote', label: 'Chú thích chân trang', hint: 'In ở cuối trang', keywords: ['footnote', 'note', 'ghi chu'], requires: 'footnote' },
  { id: 'page-break', label: 'Ngắt trang', hint: 'Sang trang mới', keywords: ['page break', 'newpage', 'clearpage', 'trang moi'], requires: 'pageBreak' },
  { id: 'horizontal-rule', label: 'Đường kẻ ngang', hint: 'Đường phân cách', keywords: ['hr', 'rule', 'divider', 'line', 'phan cach'], requires: 'horizontalRule' },
  { id: 'date', label: 'Ngày hôm nay', hint: 'dd/mm/yyyy', keywords: ['date', 'today', 'ngay', 'hom nay'] },
  { id: 'symbols', label: 'Ký hiệu đặc biệt', hint: 'Ký tự và ký hiệu toán', keywords: ['symbol', 'character', 'omega', 'ky tu'], needs: 'symbols' },
]

// The "/query" ending at the caret, given the text block's text before the caret.
// "/" opens only at the start of a block or after whitespace; the query cannot
// contain another "/" or a line break and stays short.
export function findSlashQuery(textBeforeCaret) {
  const text = String(textBeforeCaret ?? '')
  const slash = text.lastIndexOf('/')
  if (slash === -1) return null
  if (slash > 0 && !/\s/u.test(text[slash - 1])) return null
  const query = text.slice(slash + 1)
  if (query.length > SLASH_QUERY_MAX_LENGTH || /[\n\r\t]/u.test(query) || /^\s/u.test(query)) return null
  return { offset: slash, query }
}

// Lower rank sorts first: label prefix, then a label word prefix, then a label
// substring, then keywords. Ties keep the list order.
function rankCommand(command, needle) {
  const label = foldSearchText(command.label)
  if (label.startsWith(needle)) return 0
  if (label.split(/\s+/u).some(word => word.startsWith(needle))) return 1
  if (label.includes(needle)) return 2
  const keywords = (command.keywords || []).map(foldSearchText)
  if (keywords.some(keyword => keyword.startsWith(needle))) return 3
  if (keywords.some(keyword => keyword.includes(needle)) || foldSearchText(command.hint).includes(needle)) return 4
  return -1
}

export function filterSlashCommands(query, { commands = SLASH_COMMANDS, isAvailable = () => true } = {}) {
  const available = commands.filter(isAvailable)
  const needle = foldSearchText(query).replace(/\s+/gu, ' ')
  if (!needle) return available
  return available
    .map((command, index) => ({ command, index, rank: rankCommand(command, needle) }))
    .filter(item => item.rank !== -1)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(item => item.command)
}

// Whether the menu stays open for this query: a space typed after a query that
// matches nothing closes it (the user is writing prose, e.g. "a / b").
export function slashQueryKeepsMenu(query, matches) {
  return matches.length > 0 || !/\s/u.test(query)
}

export function isSlashCommandAvailable(command, { nodes = {}, capabilities = {} } = {}) {
  if (command.requires && !nodes[command.requires]) return false
  if (command.needs && !capabilities[command.needs]) return false
  return true
}
