/** Shows a failure where it can be read without signing in to GitHub. */
export function tellCi(error) {
  if (process.env.CI !== 'true') return
  const text = String(error?.stack ?? error).slice(0, 3000)
  console.log(`::error::${text.replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`)
}
