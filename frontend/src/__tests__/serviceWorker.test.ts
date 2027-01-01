// @vitest-environment node
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const source = readFileSync(
  new URL('../../../static/sw.js', import.meta.url),
  'utf8'
)

function setupWorker() {
  const origin = 'http://localhost'
  const entries = new Map<string, Response>()
  const cache = {
    keys: async () => [...entries.keys()],
    delete: async (key: string) => entries.delete(key),
    put: vi.fn(async (req: Request, value: Response) => {
      entries.set(req.url, value)
    }),
    match: async (req: Request) => entries.get(req.url)?.clone(),
  }
  const network = vi.fn(async () => new Response('fresh'))
  let handle: (event: object) => void
  runInNewContext(source, {
    URL,
    Response,
    fetch: network,
    caches: { open: async () => cache, match: cache.match },
    self: {
      location: { origin },
      addEventListener(name: string, listener: typeof handle) {
        if (name === 'fetch') handle = listener
      },
    },
  })
  async function load(path: string) {
    let result: Promise<Response> | undefined
    const pending: Promise<unknown>[] = []
    handle({
      request: new Request(origin + path),
      respondWith: (value: Promise<Response>) => {
        result = value
      },
      waitUntil: (p: Promise<unknown>) => pending.push(p),
    })
    const response = await result
    await Promise.all(pending)
    return response?.text()
  }
  return { entries, network, load, cache, origin }
}

it('сразу показывает новую версию и сохраняет её для работы без сети', async () => {
  const { load, entries, network, origin } = setupWorker()
  entries.set(origin + '/api/about', new Response('old'))
  expect(await load('/api/about')).toBe('fresh')
  network.mockRejectedValueOnce(new Error('offline'))
  expect(await load('/api/about')).toBe('fresh')
})

it('ограничивает кэш при параллельной загрузке и переживает ошибку записи', async () => {
  const { load, entries, cache } = setupWorker()
  for (let i = 0; i < 400; i++) entries.set(String(i), new Response(null))
  await Promise.all([load('/a.png'), load('/b.png')])
  expect(entries.size).toBe(400)
  expect(entries.has('0')).toBe(false)
  cache.put.mockRejectedValueOnce(new Error('quota'))
  expect(await load('/c.png')).toBe('fresh')
  expect(await load('/d.png')).toBe('fresh')
  expect(entries.size).toBe(400)
})
