import { createServer } from 'vite'
import { chromium } from 'playwright'

const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(10_000)
  await page.goto(new URL('/scripts/fixtures/partial-restore.html', server.resolvedUrls.local[0]).href)
  const draft = page.locator('.tiptap')
  await draft.getByText('Đoạn hiện tại').waitFor()

  await page.getByRole('button', { name: 'Xem trước phần khôi phục' }).click()
  await page.getByLabel('Bản xem trước phần khôi phục').getByText('Đoạn cũ').waitFor()
  await page.getByRole('button', { name: 'Khôi phục phần này' }).click()
  await draft.getByText('Đoạn cũ').waitFor()
  await draft.getByText('Giữ nguyên chương sau').waitFor()
  await page.getByRole('button', { name: 'Hoàn tác khôi phục phần' }).click()
  await draft.getByText('Đoạn hiện tại').waitFor()

  await page.getByLabel('Phạm vi khôi phục').selectOption('paragraph')
  await page.getByLabel('Đoạn cần khôi phục').selectOption('0')
  await page.getByRole('button', { name: 'Xem trước phần khôi phục' }).click()
  await page.getByRole('button', { name: 'Khôi phục phần này' }).click()
  await draft.getByText('Đoạn cũ').waitFor()
  await draft.getByText('Giữ nguyên chương sau').waitFor()
  console.log('Partial restore UI passed: preview, chapter apply, editor undo, and paragraph apply.')
} finally {
  await browser?.close()
  await server.close()
}
