/** Probe whether an Office mode URL can be reached before navigating away from Agent mode. */
export async function probeServiceUrl(url: string, timeoutMs = 4000): Promise<boolean> {
  let probeUrl: string
  try {
    probeUrl = new URL('/', url).href
  } catch {
    return false
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(probeUrl, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    })
    // Opaque responses are expected for cross-origin no-cors probes.
    return response.type === 'opaque' || response.ok || response.status < 500
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
