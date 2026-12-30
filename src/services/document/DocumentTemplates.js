export const starter = { type: 'doc', content: [{ type: 'paragraph' }] }
export const builtInTemplates = [
  { id: 'example', name: 'Tập hợp có chỉ số', latex: 'X_t^{selected} = S_t^{(n)} \\cup E_t^{(k)}', type: 'block' },
  { id: 'fraction', name: 'Phân số', latex: '\\frac{a}{b}', type: 'inline' },
  { id: 'square-root', name: 'Căn bậc hai', latex: '\\sqrt{x}', type: 'inline' },
  { id: 'integral', name: 'Tích phân', latex: '\\int_0^1 f(x)\\,dx', type: 'block' },
]
export const defaultDocumentTemplate = String.raw`\documentclass[{{fontSize}}pt,{{paper}}]{article}
\usepackage[margin={{margin}}mm]{geometry}
\usepackage{fontspec}
\setmainfont{Latin Modern Roman}

% Core packages
\usepackage{amsmath,amssymb}
\linespread{{{lineSpacing}}}

% Paragraphs
\setlength{\parindent}{0pt}
\setlength{\parskip}{0.5\baselineskip}

\title{{{title}}}
\author{{{author}}}
\date{{{date}}}

\begin{document}
\maketitle
{{abstract}}
{{toc}}

{{content}}

\end{document}`

// IEEEtran's zero after-skip runs level-three headings into the next paragraph.
// A positive skip keeps both regular and starred headings on their own line.
const ieeeBlockHeading = String.raw`\makeatletter
\renewcommand{\subsubsection}{\@startsection{subsubsection}{3}{\parindent}%
  {0.7ex plus 0.5ex}{0.5ex plus 0.2ex}{\normalfont\normalsize\itshape}}
\makeatother`

const ieeeDocumentTemplate = String.raw`\documentclass[conference]{IEEEtran}
\usepackage{amsmath,amssymb}
\usepackage{fontspec}
\setmainfont{Latin Modern Roman}
\usepackage{graphicx}
${ieeeBlockHeading}

\title{{{title}}}
\author{\IEEEauthorblockN{{{author}}}}

\begin{document}
\maketitle

{{abstract}}

\begin{IEEEkeywords}
% Add three to five keywords here.
\end{IEEEkeywords}

{{toc}}
{{content}}
\end{document}`

const researchReportTemplate = String.raw`\documentclass[12pt,a4paper]{report}
\usepackage[margin=25mm]{geometry}
\usepackage{fontspec}
\setmainfont{Latin Modern Roman}
\usepackage{amsmath,amssymb,graphicx,booktabs}
\usepackage{setspace}
\setstretch{1.25}
\usepackage[hidelinks]{hyperref}

\title{{{title}}}
\author{{{author}}}
\date{{{date}}}

\begin{document}
\maketitle
\pagenumbering{roman}
{{abstract}}
{{toc}}
\clearpage
\pagenumbering{arabic}
% Trình bày bối cảnh, câu hỏi nghiên cứu và đóng góp chính.
\chapter{Introduction}

{{content}}
\end{document}`

const researchArticleTemplate = String.raw`\documentclass[12pt,a4paper]{article}
\usepackage[margin=25mm]{geometry}
\usepackage{fontspec}
\setmainfont{Latin Modern Roman}
\usepackage{amsmath,amssymb,graphicx,booktabs}
\usepackage{setspace}
\setstretch{1.15}
\usepackage[hidelinks]{hyperref}

\title{{{title}}}
\author{{{author}}}
\date{{{date}}}

\begin{document}
\maketitle
{{abstract}}
\noindent\textbf{Keywords:} % Thêm 3--6 từ khóa.

{{toc}}
% Nêu vấn đề, khoảng trống nghiên cứu và mục tiêu.
\section{Introduction}

{{content}}
\end{document}`

const ieeeJournalTemplate = String.raw`\documentclass[journal]{IEEEtran}
\usepackage{amsmath,amssymb,graphicx}
\usepackage{fontspec}
\setmainfont{Latin Modern Roman}
${ieeeBlockHeading}

\title{{{title}}}
\author{{{author}}}

\begin{document}
\maketitle
{{abstract}}
\begin{IEEEkeywords}
% Thêm các từ khóa của bài báo.
\end{IEEEkeywords}

{{toc}}
{{content}}
\end{document}`

function starterDocument(headings) {
  return {
    type: 'doc',
    content: headings.flatMap(([level, title]) => [
      { type: 'heading', attrs: { level }, content: [{ type: 'text', text: title }] },
      { type: 'paragraph' },
    ]),
  }
}

export const builtInDocumentTemplates = [
  {
    id: 'ieee-conference', name: 'IEEE Conference', description: 'IEEEtran · hội nghị hai cột · dàn bài sẵn', builtIn: true, source: ieeeDocumentTemplate,
    starterDocument: starterDocument([
      [1, 'Introduction'], [1, 'Related Work'], [1, 'Methodology'],
      [2, 'Research Design'], [2, 'Data and Measures'], [1, 'Results'],
      [1, 'Discussion'], [1, 'Conclusion'],
    ]),
  },
  {
    id: 'research-report', name: 'Báo cáo nghiên cứu khoa học', description: 'Report · 6 chương, tóm tắt và mục lục', builtIn: true, source: researchReportTemplate,
    starterDocument: starterDocument([
      [1, 'Giới thiệu'], [2, 'Bối cảnh và vấn đề nghiên cứu'], [2, 'Mục tiêu và câu hỏi nghiên cứu'],
      [2, 'Phạm vi và đóng góp'], [1, 'Cơ sở lý thuyết và nghiên cứu liên quan'],
      [2, 'Khung lý thuyết'], [2, 'Các nghiên cứu trước'], [1, 'Phương pháp nghiên cứu'],
      [2, 'Thiết kế nghiên cứu'], [2, 'Dữ liệu và mẫu nghiên cứu'], [2, 'Biến số và phương pháp phân tích'],
      [1, 'Kết quả nghiên cứu'], [2, 'Thống kê mô tả'], [2, 'Kết quả chính'], [2, 'Kiểm định độ bền'],
      [1, 'Thảo luận'], [2, 'Đối chiếu với nghiên cứu trước'], [2, 'Hàm ý của kết quả'],
      [1, 'Kết luận và kiến nghị'], [2, 'Hạn chế và hướng nghiên cứu tiếp theo'],
    ]),
  },
  {
    id: 'research-article', name: 'Bài báo nghiên cứu quốc tế', description: 'Article · abstract, keywords và dàn bài tạp chí', builtIn: true, source: researchArticleTemplate,
    starterDocument: starterDocument([
      [1, 'Introduction'], [2, 'Research Background'], [2, 'Research Questions and Hypotheses'],
      [1, 'Literature Review'], [2, 'Theoretical Framework'], [2, 'Hypothesis Development'],
      [1, 'Methodology'], [2, 'Research Design'], [2, 'Data and Sample'], [2, 'Measures and Analysis'],
      [1, 'Results'], [2, 'Descriptive Statistics'], [2, 'Main Findings'],
      [1, 'Discussion'], [2, 'Theoretical and Practical Implications'],
      [1, 'Conclusion'], [2, 'Limitations and Future Research'],
    ]),
  },
  {
    id: 'ieee-journal', name: 'IEEE Journal', description: 'IEEEtran · bài tạp chí hai cột · dàn bài sẵn', builtIn: true, source: ieeeJournalTemplate,
    starterDocument: starterDocument([
      [1, 'Introduction'], [1, 'Related Work'], [1, 'Methodology'],
      [2, 'Problem Formulation'], [2, 'Proposed Approach'], [1, 'Experimental Setup'],
      [1, 'Results and Discussion'], [2, 'Comparison with Baselines'],
      [1, 'Conclusion and Future Work'],
    ]),
  },
]
