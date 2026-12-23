/** Why the last PDF failed, with the way to the LaTeX line that caused it. */
export default function CompileIssue({ text, line, onOpen }) {
  return <div className="compile-issue" role="alert">
    <code>{text}</code>
    {line && onOpen ? <button type="button" className="sheet-outline" onClick={onOpen}>Đến dòng {line}</button> : null}
  </div>
}
