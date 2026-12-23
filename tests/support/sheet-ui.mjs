// Shared steps for driving the interface in Playwright tests.

// The seven menus live behind one button next to the document title.
export async function openMenu(page, id) {
  await page.getByTestId('sheet-menu').click()
  await page.getByTestId(`menu-${id}`).click()
}

// The documents of the open folder: a menu in the side column, or in the header without one.
async function openFolderMenu(page) {
  await page.getByTestId('document-map').or(page.locator('.side-folder')).first().click()
}

export async function openDocument(page, name) {
  await openFolderMenu(page)
  await page.getByRole('menuitem', { name }).click()
}

export async function openSummary(page) {
  await openFolderMenu(page)
  await page.getByTestId('open-summary').click()
}
