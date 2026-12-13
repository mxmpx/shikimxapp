export async function fetchJsonOrThrow<T>(
  url: string,
  errorLabel: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) {
    let detail = res.statusText || `HTTP ${res.status}`
    try {
      const errBody = await res.json()
      if (errBody && typeof errBody.error === 'string' && errBody.error) {
        detail = errBody.error
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(`${errorLabel}: ${detail}`)
  }
  return res.json() as Promise<T>
}
