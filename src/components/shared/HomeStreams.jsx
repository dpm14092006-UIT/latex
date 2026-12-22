// Documents and CVs are two separate shelves with the same switch on both.
export default function HomeStreams({ stream, onChange }) {
  return <div className="home-streams" role="group" aria-label="Khu làm việc">
    <button type="button" aria-pressed={stream === 'documents'} onClick={() => onChange('documents')}>Tài liệu</button>
    <button type="button" data-testid="stream-cv" aria-pressed={stream === 'cv'} onClick={() => onChange('cv')}>CV</button>
  </div>
}
