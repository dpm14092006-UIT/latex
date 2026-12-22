import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import LensLayer from '../sheet/LensLayer.jsx'
import { PortalSlot, usePortalHost } from '../shared/PortalSlot.jsx'

export default function WorkspacePanes({ isCompact, layout, defaultLayout, onLayoutChanged, jumpToPdf, jumpToDraft, draftPane, pdfPane, lens = null }) {
  const editorHost = usePortalHost()
  const pdfHost = usePortalHost()
  return (
    <div className="mono-workspace-content min-h-0 flex-1 overflow-hidden">
      {!isCompact && layout === 'split'
        ? <Group
            className="flex h-full min-h-0 w-full"
            orientation="horizontal"
            defaultLayout={defaultLayout}
            onLayoutChanged={onLayoutChanged}
          >
            <Panel id="editor" defaultSize="50%" minSize="28%" className="flex min-h-0 min-w-0 flex-col">
              <PortalSlot host={editorHost} />
            </Panel>
            <Separator className="studio-separator split-divider" aria-label="Kéo để thay đổi độ rộng hai khung">
              <span className="split-jumps" onPointerDown={event => event.stopPropagation()}>
                <button type="button" onClick={jumpToPdf} title="Xem đoạn đang soạn trong PDF" aria-label="Xem đoạn đang soạn trong PDF"><ArrowRight size={13} /></button>
                <button type="button" onClick={jumpToDraft} title="Đưa bản thảo tới trang đang xem trong PDF" aria-label="Đưa bản thảo tới trang đang xem trong PDF"><ArrowLeft size={13} /></button>
              </span>
            </Separator>
            <Panel id="preview" defaultSize="50%" minSize="28%" className="flex min-h-0 min-w-0"><PortalSlot host={pdfHost} /></Panel>
          </Group>
        : layout === 'preview' ? <PortalSlot host={pdfHost} /> : <div className="flex h-full min-h-0 w-full flex-col"><PortalSlot host={editorHost} /></div>}
      {lens && <LensLayer {...lens} pdfHost={pdfHost} />}
      {createPortal(draftPane, editorHost)}
      {createPortal(pdfPane, pdfHost)}
    </div>
  )
}
