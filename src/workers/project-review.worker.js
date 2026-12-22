import { reviewProject } from '../services/review/ProjectReview.js'

self.addEventListener('message', event => {
  const { requestId, project } = event.data || {}
  try {
    const report = reviewProject(project)
    self.postMessage({ requestId, report })
  } catch (error) {
    self.postMessage({ requestId, error: String(error?.message || error) })
  }
})
