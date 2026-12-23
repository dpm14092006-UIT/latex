import { MoreHorizontal, X } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import ToggleChoice from '../shared/ToggleChoice.jsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SpellcheckClient } from '../../services/spellcheck/SpellcheckClient.js'
import { createSpellcheckPlugin, spellcheckPluginKey, showRichSpellcheckErrors } from '../../services/spellcheck/SpellcheckExtension.js'
import { richSpellcheckSegments, locateSpellcheckErrors, replaceRichSpelling, replaceSpellingField } from '../../services/spellcheck/SpellcheckSegments.js'
import { sanitizeSpellcheckSettings, sanitizePersonalWords, combineSpellcheckWords, parsePersonalWords, MAX_PERSONAL_FILE_BYTES } from '../../services/spellcheck/SpellcheckSettings.js'
import { loadPersonalDictionary, mutatePersonalDictionary, watchPersonalDictionary } from '../../services/spellcheck/PersonalDictionary.js'
import { downloadBlob } from '../../services/workspace/ArchiveService.js'

const occurrenceKey = error => `${error.target.kind}:${error.target.from ?? error.target.pos ?? ''}:${error.from}:${error.original}`

export default function SpellcheckTools({ editor, sourceView, source, sourceMode, title, onTitle, settings, onSettings, projectWords: rawProjectWords = [], onProjectWords, readOnly = false, drawerOpen = false, onCloseDrawer, margin = null }) {
  const preference = sanitizeSpellcheckSettings(settings.spellcheck)
  const enabled = preference.enabled && !readOnly
  const [version, setVersion] = useState(0)
  const [personal, setPersonal] = useState({ words: [], revision: 0 })
  const [dictionaryReady, setDictionaryReady] = useState(false)
  const [errors, setErrors] = useState([])
  const [status, setStatus] = useState('')
  const [notice, setNotice] = useState('')
  const [truncated, setTruncated] = useState(false)
  const [dictionaryPanel, setDictionaryPanel] = useState(false)
  const [dictionaryScope, setDictionaryScope] = useState('personal')
  const [wordInput, setWordInput] = useState('')
  const [wordFilter, setWordFilter] = useState('')
  const [fieldUndo, setFieldUndo] = useState(null)
  const [popup, setPopup] = useState(null)
  const [suggestions, setSuggestions] = useState(null)
  const [ignoredWords, setIgnoredWords] = useState(new Set())
  const [ignoredOnce, setIgnoredOnce] = useState(new Set())
  const [composing, setComposing] = useState(false)
  const client = useRef(null)
  const revision = useRef(0)
  const suggestionFor = useRef(null)
  const current = useRef(null)
  const importInput = useRef(null)
  const focusReturn = useRef(null)
  const popupRef = useRef(null)
  const projectDictionary = useMemo(() => sanitizePersonalWords(rawProjectWords), [rawProjectWords])
  current.current = { source, editor, title, settings, errors, sourceMode, personal, locale: preference.locale, projectDictionary }

  useEffect(() => {
    const worker = new SpellcheckClient()
    client.current = worker
    return () => { worker.destroy(); client.current = null }
  }, [])

  useEffect(() => {
    let active = true
    void loadPersonalDictionary().then(value => {
      if (!active) return
      setPersonal(value); setDictionaryReady(true)
      if (value.warning) setNotice(value.warning)
    }).catch(error => { if (active) { setNotice(error.message); setStatus('Không khả dụng: từ điển cá nhân không đọc được.') } })
    const stop = watchPersonalDictionary(value => { if (active) { setPersonal(value); setDictionaryReady(true) } })
    return () => { active = false; stop() }
  }, [])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    editor.registerPlugin(createSpellcheckPlugin())
    // Every keystroke lands here. Bail out of unchanged state and coalesce the
    // rescan into one timer so fast typing cannot chain synchronous renders
    // (React #185 when a burst of DOM-observer transactions arrives at once).
    let rescan = 0
    const changed = ({ transaction }) => {
      if (!transaction.docChanged) return
      revision.current++; client.current?.cancel()
      setErrors(previous => previous.length ? [] : previous)
      setPopup(previous => previous ? null : previous)
      setIgnoredOnce(previous => previous.size ? new Set() : previous)
      if (!rescan) rescan = window.setTimeout(() => { rescan = 0; setVersion(value => value + 1) }, 0)
    }
    editor.on('transaction', changed)
    return () => {
      window.clearTimeout(rescan)
      editor.off('transaction', changed)
      if (!editor.isDestroyed) editor.unregisterPlugin(spellcheckPluginKey)
    }
  }, [editor])

  useEffect(() => {
    const surfaces = [editor?.view?.dom, sourceView?.dom].filter(Boolean)
    const begin = () => { revision.current++; client.current?.cancel(); setComposing(true); setErrors([]); setPopup(null) }
    const end = () => { setComposing(false); setVersion(value => value + 1) }
    for (const surface of surfaces) { surface.addEventListener('compositionstart', begin); surface.addEventListener('compositionend', end) }
    return () => { for (const surface of surfaces) { surface.removeEventListener('compositionstart', begin); surface.removeEventListener('compositionend', end) } }
  }, [editor, sourceView])

  // The LaTeX source only matters while the source editor is shown; in the rich
  // editor it is regenerated after every snapshot and must not trigger rescans.
  const scannedSource = sourceMode ? source : null
  const scannedText = useRef(null)
  useEffect(() => {
    revision.current++
    const requestRevision = revision.current
    client.current?.cancel()
    // A rescan with the same text and the same word lists (opening the Errors
    // tab, the dictionary finishing loading, an IME composition ending) keeps
    // the current list until it is replaced instead of blinking empty. Real
    // changes - text, locale, dictionary or ignore lists - clear it at once.
    // Document edits clear it in the transaction handler.
    const text = JSON.stringify([enabled, sourceMode, scannedSource, title, settings.abstract, settings.abstractEnabled, preference.locale, personal.words, projectDictionary, [...ignoredWords], [...ignoredOnce]])
    if (scannedText.current !== text) { scannedText.current = text; setPopup(null); setErrors([]); setTruncated(false) }
    if (!enabled) { client.current?.destroy(); setStatus(readOnly ? 'Tổng hợp chỉ xem — kiểm tra ở tab gốc.' : 'Đã tắt'); return }
    if (!dictionaryReady || composing || !editor || (sourceMode && !sourceView)) return
    setStatus('Đang kiểm tra…')
    const timer = setTimeout(async () => {
      if (requestRevision !== revision.current) return
      const document = editor.state.doc
      const segments = sourceMode ? [] : richSpellcheckSegments(document, { title, abstract: settings.abstract, abstractEnabled: settings.abstractEnabled })
      try {
        const result = await client.current.request('scan', { locale: preference.locale, words: combineSpellcheckWords(personal.words, projectDictionary), source: scannedSource ?? undefined, segments: segments.map(({ id, text }) => ({ id, text })) })
        if (requestRevision !== revision.current || editor.isDestroyed || editor.state.doc !== document || (sourceMode && current.current.source !== scannedSource)) return
        const caret = sourceMode ? sourceView?.hasFocus ? sourceView.state.selection.main.head : null : editor.view.hasFocus() ? editor.state.selection.from : null
        const located = (sourceMode ? result.errors : locateSpellcheckErrors(result.errors, segments)).filter(error => {
          if (ignoredWords.has(error.original) || ignoredOnce.has(occurrenceKey(error))) return false
          return caret == null || error.position == null || caret <= error.position || caret > error.position + error.original.length
        }).map((error, index) => ({ ...error, id: `spelling-${requestRevision}-${index}` }))
        setErrors(located); setTruncated(result.truncated); setStatus(located.length ? `${located.length} từ nghi sai` : 'Đã kiểm tra — không thấy lỗi chính tả')
      } catch (error) {
        if (requestRevision === revision.current && error.name !== 'AbortError') setStatus(`Không khả dụng: ${error.message}`)
      }
    }, 350)
    return () => { clearTimeout(timer); client.current?.cancel() }
  }, [enabled, readOnly, dictionaryReady, composing, editor, sourceView, sourceMode, scannedSource, title, settings.abstract, settings.abstractEnabled, preference.locale, personal, projectDictionary, version, ignoredWords, ignoredOnce])

  useEffect(() => {
    showRichSpellcheckErrors(editor, sourceMode ? [] : errors)
    sourceView?.showSpelling(sourceMode ? errors : [])
    return () => {
      showRichSpellcheckErrors(editor, [])
      sourceView?.showSpelling([])
    }
  }, [editor, sourceView, errors, sourceMode])

  const openError = useCallback(async (error, anchor) => {
    if (!error) return
    focusReturn.current = anchor instanceof HTMLElement ? anchor : null
    const rect = anchor?.getBoundingClientRect?.()
    suggestionFor.current = error.id
    setPopup({ error, left: Math.max(8, Math.min(rect?.left || 24, window.innerWidth - 320)), top: Math.max(8, Math.min((rect?.bottom || 160) + 6, window.innerHeight - 300)) })
    setSuggestions(null)
    try {
      const state = current.current
      const result = await client.current.request('suggest', { word: error.original, locale: state.locale, words: combineSpellcheckWords(state.personal.words, state.projectDictionary) })
      // Kept while the popup still shows this word, even if a rescan started meanwhile.
      if (suggestionFor.current === error.id) setSuggestions(result.suggestions)
    } catch (failure) { if (failure.name !== 'AbortError' && suggestionFor.current === error.id) { setNotice(failure.message); setSuggestions([]) } }
  }, [])

  useEffect(() => {
    margin?.set({ spelling: sourceMode ? [] : errors, openSpelling: openError })
    return () => margin?.set({ spelling: [], openSpelling: null })
  }, [margin, errors, sourceMode, openError])

  useEffect(() => {
    const listener = event => {
      if (event.target.closest?.('input, textarea, select')) return
      const anchor = event.target.closest?.('[data-spellcheck-id]')
      if (!anchor) return
      const error = current.current.errors.find(item => item.id === anchor.dataset.spellcheckId)
      if (error) { event.preventDefault(); void openError(error, anchor) }
    }
    document.addEventListener('click', listener)
    return () => document.removeEventListener('click', listener)
  }, [openError])

  const closePopup = useCallback(() => {
    setPopup(null)
    if (focusReturn.current?.isConnected && focusReturn.current.matches('button, a[href], input, textarea, select, [tabindex]')) focusReturn.current.focus()
    else if (current.current.sourceMode) sourceView?.focus()
    else editor?.commands.focus()
  }, [editor, sourceView])

  useEffect(() => {
    if (!popup) return
    popupRef.current?.querySelector('button')?.focus()
    const dismiss = event => {
      if (event.key === 'Escape') { event.preventDefault(); closePopup() }
      if (event.key === 'Tab') {
        const buttons = [...popupRef.current.querySelectorAll('button:not(:disabled)')]
        const first = buttons[0], last = buttons.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    const outside = event => { if (!popupRef.current?.contains(event.target) && !event.target.closest?.('[data-spellcheck-id]')) setPopup(null) }
    document.addEventListener('keydown', dismiss)
    document.addEventListener('pointerdown', outside)
    return () => { document.removeEventListener('keydown', dismiss); document.removeEventListener('pointerdown', outside) }
  }, [popup, closePopup])

  const changeDictionary = async (action, input) => {
    try {
      if (dictionaryScope === 'personal') {
        const value = await mutatePersonalDictionary(action, input)
        setPersonal(value); setDictionaryReady(true); setNotice('Đã lưu từ điển cá nhân.')
      } else {
        const existing = projectDictionary
        const incoming = action === 'merge' ? sanitizePersonalWords(input) : sanitizePersonalWords([input])
        const words = action === 'remove'
          ? existing.filter(word => word !== incoming[0])
          : sanitizePersonalWords([...existing, ...incoming])
        onProjectWords(words)
        setNotice('Đã lưu thuật ngữ cho toàn dự án.')
      }
      setDictionaryReady(true); setWordInput(''); setPopup(null)
    } catch (error) { setNotice(`Không lưu được: ${error.message}`) }
  }
  const replace = replacement => {
    const error = popup?.error
    if (!error || !enabled || !current.current.errors.some(item => item.id === error.id)) return
    let done = false
    if (error.target.kind === 'source') {
      done = sourceView?.replaceSpelling(error.position, error.original, replacement) ?? false
    } else if (['title', 'abstract'].includes(error.target.kind)) {
      const value = error.target.kind === 'title' ? current.current.title : current.current.settings.abstract
      if (value.slice(error.from, error.to) === error.original) {
        const corrected = replaceSpellingField(value, error, replacement, error.target.kind === 'title' ? 160 : 20_000)
        if (corrected === null) { setNotice('Sửa này vượt giới hạn độ dài của trường. Hãy giảm nội dung trước.'); return }
        setFieldUndo({ kind: error.target.kind, before: value, after: corrected })
        if (error.target.kind === 'title') onTitle(corrected)
        else onSettings(previous => ({ ...previous, abstract: corrected }))
        done = true
      }
    } else done = replaceRichSpelling(editor, error, replacement)
    setPopup(null)
    if (!done) setNotice('Không áp dụng được sửa: nội dung đã thay đổi hoặc vượt giới hạn độ dài. Hãy kiểm tra lại.')
  }
  const jump = (error, anchor) => {
    if (error.target.kind === 'source' && sourceView) sourceView.selectSpelling(error.position, error.original.length)
    else if (error.position != null) editor?.commands.setTextSelection({ from: error.position, to: error.position + error.original.length })
    else if (error.target.kind === 'attribute') editor?.commands.setNodeSelection(error.target.pos)
    if (error.target.kind === 'rich' || error.target.kind === 'attribute') editor?.commands.scrollIntoView()
    void openError(error, anchor)
  }
  const selectedWords = dictionaryScope === 'personal' ? personal.words : projectDictionary
  const exportWords = () => {
    downloadBlob(new Blob([JSON.stringify({ version: 1, words: selectedWords }, null, 2)], { type: 'application/json' }), dictionaryScope === 'personal' ? 'personal-dictionary.json' : 'project-terms.json')
  }
  const importWords = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      if (file.size > MAX_PERSONAL_FILE_BYTES) throw new Error('Tệp từ điển vượt giới hạn 1 MiB.')
      await changeDictionary('merge', parsePersonalWords(await file.text()))
    } catch (error) { setNotice(error.message) }
  }
  const filteredWords = selectedWords.filter(word => word.toLocaleLowerCase('vi').includes(wordFilter.toLocaleLowerCase('vi')))
  const undoField = () => {
    if (!fieldUndo || readOnly) return
    const value = fieldUndo.kind === 'title' ? title : settings.abstract
    if (value !== fieldUndo.after) { setNotice('Trường đã được sửa tiếp; hãy dùng trình sửa của trường để hoàn tác.'); setFieldUndo(null); return }
    if (fieldUndo.kind === 'title') onTitle(fieldUndo.before)
    else onSettings(previous => ({ ...previous, abstract: fieldUndo.before }))
    setFieldUndo(null)
  }

  const vietnamese = preference.locale === 'vi-VN'
  const language = vietnamese ? 'tiếng Việt' : 'tiếng Anh'
  const scopeName = dictionaryScope === 'personal' ? 'cá nhân' : 'dự án'
  const changePreference = next => onSettings(previous => ({ ...previous, spellcheck: { ...preference, ...next } }))
  return <>
    {drawerOpen && <aside className="tool-drawer spellcheck-tools" aria-label="Chính tả">
      <div className="tool-drawer-head"><strong>Chính tả</strong>
        <PopoverMenu className="sheet-icon" label="Nhập và xuất từ điển" title="Nhập và xuất từ điển" align="end" items={[
          { label: `Nhập từ điển ${scopeName}`, disabled: readOnly, run: () => importInput.current.click() },
          { label: `Xuất từ điển ${scopeName}`, disabled: !selectedWords.length, run: exportWords },
        ]}><MoreHorizontal size={17} /></PopoverMenu>
        <button type="button" className="sheet-icon" aria-label="Đóng ngăn chính tả" title="Đóng" onClick={onCloseDrawer}><X size={17} /></button>
      </div>
      <input ref={importInput} type="file" accept=".json,.txt" hidden onChange={importWords} />
      <div>
        <label className="drawer-row">Kiểm tra {language}<input type="checkbox" aria-label={"Bật kiểm tra chính tả " + language} checked={preference.enabled} disabled={readOnly} onChange={event => changePreference({ enabled: event.target.checked })} /></label>
        <div className="drawer-row"><span>Ngôn ngữ</span><ToggleChoice label="Ngôn ngữ chính tả" value={vietnamese ? 'vi-VN' : 'en-US'} disabled={readOnly} options={[['en-US', 'English'], ['vi-VN', 'Tiếng Việt']]} onChange={locale => changePreference({ locale })} /></div>
        {!vietnamese && <div className="drawer-row"><span>Biến thể</span><ToggleChoice label="Biến thể tiếng Anh" value={preference.locale} disabled={readOnly} options={[['en-US', 'Anh Mỹ'], ['en-GB', 'Anh Anh']]} onChange={locale => changePreference({ locale })} /></div>}
      </div>
      <div className="sheet-segment" role="group" aria-label="Nội dung chính tả">
        <button type="button" aria-pressed={!dictionaryPanel} onClick={() => { setDictionaryPanel(false); setVersion(value => value + 1) }}>Lỗi{enabled && errors.length ? ` (${errors.length})` : ''}</button>
        <button type="button" aria-pressed={dictionaryPanel} onClick={() => setDictionaryPanel(true)}>Từ điển cá nhân ({personal.words.length + projectDictionary.length})</button>
      </div>
      {fieldUndo && <button type="button" className="sheet-outline" disabled={readOnly} onClick={undoField}>Hoàn tác sửa {fieldUndo.kind === 'title' ? 'tiêu đề' : 'Abstract'}</button>}
      {notice && <p role="status">{notice} <button type="button" className="spellcheck-dismiss" aria-label="Đóng thông báo chính tả" onClick={() => setNotice('')}>×</button></p>}
      <section className="spellcheck-panel" aria-label={dictionaryPanel ? 'Từ điển cá nhân ' + language : 'Danh sách lỗi chính tả'}>
      {dictionaryPanel ? <>
        <div className="drawer-row"><span>Phạm vi</span><ToggleChoice label="Phạm vi thuật ngữ" value={dictionaryScope} disabled={readOnly} options={[["personal", "Cá nhân"], ["project", "Dự án"]]} onChange={setDictionaryScope} /></div>
        <form onSubmit={event => { event.preventDefault(); void changeDictionary('add', wordInput) }}><input aria-label="Thuật ngữ mới" maxLength={64} value={wordInput} onChange={event => setWordInput(event.target.value)} placeholder="Thuật ngữ hoặc tên riêng" /><button type="submit" className="sheet-outline" disabled={readOnly || !wordInput.trim()}>Thêm từ</button></form>
        {selectedWords.length > 8 && <input aria-label="Tìm từ cá nhân" value={wordFilter} onChange={event => setWordFilter(event.target.value)} placeholder="Tìm trong từ điển…" />}
        <ul className="spellcheck-word-list">{filteredWords.slice(0, 200).map(word => <li key={word}><span>{word}</span><button type="button" disabled={readOnly} aria-label={`Xóa từ ${word}`} onClick={() => { void changeDictionary('remove', word) }}>Xóa</button></li>)}</ul>
        {filteredWords.length > 200 && <p>Hiển thị 200 từ đầu. Dùng tìm kiếm để thu hẹp danh sách.</p>}
        <p>{dictionaryScope === 'personal' ? 'Từ cá nhân được lưu trên máy và dùng trong mọi tài liệu. Danh sách này không nằm trong gói sao lưu .vls.' : 'Thuật ngữ được lưu trong dự án, dùng chung giữa các chương và đi theo gói sao lưu.'}</p>
      </> : <>
        <p role="status">{readOnly ? 'Bản tổng hợp chỉ xem — kiểm tra ở tài liệu gốc.' : preference.enabled ? status : 'Đã tắt kiểm tra.'}</p>
        {truncated && <p role="status">Đã đạt giới hạn 2.000 lỗi. Sửa các lỗi hiện tại rồi kiểm tra lại.</p>}
        <ul className="spellcheck-error-list">{errors.slice(0, 200).map(error => <li key={error.id}><button type="button" onClick={event => jump(error, event.currentTarget)}><strong>{error.original}</strong><small>{error.label}</small><span>{error.context}</span></button></li>)}</ul>
        {errors.length > 200 && <p>Hiển thị 200 lỗi đầu; các lỗi còn lại vẫn được đánh dấu trong trình soạn thảo.</p>}
        {enabled && <p className="drawer-foot">{sourceMode ? 'Macro chưa biết, công thức và mã được bỏ qua.' : 'Chưa kiểm tra ngữ pháp và từ viết đúng nhưng dùng sai chỗ.'}</p>}
      </>}
      </section>
    </aside>}
    {popup && <div ref={popupRef} className="spellcheck-popover" role="dialog" aria-label={`Gợi ý chính tả: ${popup.error.original}`} style={{ left: popup.left, top: popup.top }}>
      <div className="spellcheck-panel-head"><strong>{popup.error.original}</strong><button type="button" aria-label="Đóng gợi ý chính tả" onClick={closePopup}>×</button></div>
      {suggestions === null ? <p role="status">Đang tìm gợi ý…</p> : suggestions.length ? <div className="spellcheck-suggestions">{suggestions.map(word => <button type="button" key={word} onClick={() => replace(word)}>{word}</button>)}</div> : <p>Không có gợi ý phù hợp.</p>}
      <button type="button" onClick={() => { setIgnoredOnce(previous => new Set([...previous, occurrenceKey(popup.error)])); closePopup() }}>Bỏ qua lần này</button>
      <button type="button" onClick={() => { setIgnoredWords(previous => new Set([...previous, popup.error.original])); closePopup() }}>Bỏ qua từ trong phiên tài liệu</button>
      <button type="button" onClick={() => { void changeDictionary('add', popup.error.original) }}>Thêm vào từ điển</button>
    </div>}
  </>
}
