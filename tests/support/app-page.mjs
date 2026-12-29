/** Whether a page is that of the app; WebView2 only loads pages from web addresses. */
export const isAppPage = page => /^(?:vietlatex:|http:\/\/vietlatex\.localhost\/)/.test(page.url())
