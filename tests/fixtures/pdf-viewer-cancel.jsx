/* global window, document */
import React from 'react'
import { createRoot } from 'react-dom/client'
import PdfViewer from '../../src/components/pdf/PdfViewer.jsx'

const originalFetch = window.fetch.bind(window)
window.fetch = async input => String(input).includes('mock.pdf')
  ? { ok: true, arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer }
  : originalFetch(input)
window.__pdfRenderTasks = []

window.__pdfApiRef = { current: null }
const controls = document.body.appendChild(document.createElement('div'))
createRoot(document.getElementById('root')).render(React.createElement(PdfViewer, {
  src: 'mock.pdf',
  imageCount: 0,
  imageFocusKey: '',
  imageSyncWarning: '',
  apiRef: window.__pdfApiRef,
  controlsSlot: controls,
}))
