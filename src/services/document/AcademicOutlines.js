import { createProject, createTask, uniqueProjectName } from '../workspace/WorkspaceData.js'

export const academicOutlines = [
  ['Khóa luận tốt nghiệp', [
    ['Giới thiệu','Lý do chọn đề tài','Mục tiêu và phạm vi'],
    ['Cơ sở lý thuyết','Khái niệm và mô hình','Công trình liên quan'],
    ['Phương pháp nghiên cứu','Thiết kế và dữ liệu','Tiêu chí đánh giá'],
    ['Kết quả và thảo luận','Kết quả thực nghiệm','Hạn chế'],
    ['Kết luận','Đóng góp','Hướng phát triển'],
  ]],
  ['Báo cáo thí nghiệm', [
    ['Mục tiêu và cơ sở lý thuyết'], ['Thiết bị và phương pháp'], ['Kết quả đo','Số liệu','Đánh giá sai số'], ['Kết luận'],
  ]],
  ['Đồ án chuyên ngành', [
    ['Mô tả bài toán','Yêu cầu','Phạm vi'], ['Phân tích và thiết kế','Kiến trúc','Mô hình dữ liệu'],
    ['Triển khai'], ['Kiểm thử và đánh giá','Kịch bản kiểm thử','Kết quả'], ['Kết luận và hướng phát triển'],
  ]],
  ['Giáo trình toán học', [
    ['Kiến thức nền tảng','Ký hiệu','Định nghĩa'], ['Định lý và chứng minh','Phát biểu','Chứng minh'],
    ['Ví dụ và ứng dụng'], ['Bài tập','Cơ bản','Nâng cao'], ['Hướng dẫn giải'],
  ]],
]

export function addAcademicProject(workspace, [name, chapters]) {
  const tasks = chapters.map(headings => {
    const content = headings.flatMap((text,i) => [
      {type:'heading',attrs:{level:i ? 2 : 1},content:[{type:'text',text}]},
      {type:'paragraph'},
    ])
    const task = createTask(headings[0],{type:'doc',content})
    return {...task, activeDocumentTemplateId:'research-report'}
  })
  const project = {...createProject(uniqueProjectName(workspace.projects,name),tasks[0]),tasks}
  return {...workspace,projects:[...workspace.projects,project],activeProjectId:project.id}
}
