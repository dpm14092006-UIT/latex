import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { createTask, createProject } from '../../src/services/workspace/WorkspaceData.js'
import { primaryKey } from '../support/platform-keys.mjs'

const task = createTask('Tài liệu', { type:'doc', content:[{ type:'paragraph', content:[{type:'text', text:'Văn bản'}] }] })
task.notes = [{id:'anchor',text:'Ghi chú',todo:true,done:false,anchor:null}]
task.assets = [{filename:'data.txt',data:'YQ=='}]
const project = createProject('Kiểm thử',task)
const server = await createServer({server:{host:'127.0.0.1',port:0}})
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.addInitScript(initial => {
    localStorage.setItem('latex-pdf-batch-mode','manual')
    globalThis.desktopAPI = {
      loadWorkspace: async () => JSON.parse(sessionStorage.getItem('mock-snapshot')) || initial,
      saveWorkspace: async value => {
        sessionStorage.setItem('mock-snapshot',JSON.stringify(value))
        return { saved:true }
      },
      onFlushBeforeClose: () => () => {},
    }
  }, {version:1, projects:[project], activeProjectId:project.id, mode:'write', activeTab:'write'})
  await page.goto(server.resolvedUrls.local[0])
  const draft = page.locator('.tiptap')
  await draft.fill('Bản sửa tức thì')
  await page.keyboard.press(primaryKey + '+s')
  await page.waitForFunction(() => sessionStorage.getItem('mock-snapshot')?.includes('Bản sửa tức thì'))
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-snapshot')))
  for (const key of ['document','settings','sourceDraft','assets']) assert.equal(Object.hasOwn(saved,key),false)
  const document = saved.projects[0].tasks[0]
  assert.equal(document.document.content[0].content[0].text, 'Bản sửa tức thì')
  assert.deepEqual(document.notes,task.notes)
  assert.deepEqual(document.assets,task.assets)
  await page.reload()
  await draft.getByText('Bản sửa tức thì').waitFor()
  console.log('Native persistence mock passed: immediate save, single task payload, notes, assets and reload.')
} finally { await browser?.close(); await server.close() }
