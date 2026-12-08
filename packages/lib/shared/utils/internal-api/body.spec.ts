// @vitest-environment node
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { readRequestBodyWithCap } from './body'

describe('readRequestBodyWithCap', () => {
  it('reads bodies within the byte cap', async () => {
    const req = new NextRequest('https://app.frontier.fi/api/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ __typename }' }),
    })

    const result = await readRequestBodyWithCap(req, 1024)
    expect(result).toEqual({ ok: true, text: '{"query":"{ __typename }"}' })
  })

  it('returns empty text when request has no body', async () => {
    const req = new NextRequest('https://app.frontier.fi/api/graphql', {
      method: 'POST',
    })

    const result = await readRequestBodyWithCap(req, 1024)
    expect(result).toEqual({ ok: true, text: '' })
  })

  it('rejects requests whose Content-Length header exceeds maxBytes before reading the stream', async () => {
    const getReaderSpy = vi.fn()

    const fakeRequest: Pick<Request, 'headers' | 'body'> = {
      headers: new Headers({ 'content-length': '2048' }),
      body: { getReader: getReaderSpy } as unknown as Request['body'],
    }

    const result = await readRequestBodyWithCap(fakeRequest, 1024)
    expect(result).toEqual({ ok: false, reason: 'too_large' })
    expect(getReaderSpy).not.toHaveBeenCalled()
  })

  it('rejects chunked streams exceeding maxBytes even without Content-Length and cancels the reader', async () => {
    let canceled = false
    let emitted = 0
    const chunk = new TextEncoder().encode('x'.repeat(600))

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        emitted += 1
        controller.enqueue(chunk)

        if (emitted >= 3) {
          controller.close()
        }
      },
      cancel() {
        canceled = true
      },
    })

    const req = new NextRequest('https://app.frontier.fi/api/graphql', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    })

    const result = await readRequestBodyWithCap(req, 1024)
    expect(result).toEqual({ ok: false, reason: 'too_large' })
    expect(canceled).toBe(true)
  })

  it('returns read_error when the request stream fails mid-read', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('partial'))
        controller.error(new Error('stream aborted'))
      },
    })

    const req = new NextRequest('https://app.frontier.fi/api/graphql', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    })

    const result = await readRequestBodyWithCap(req, 1024)
    expect(result).toEqual({ ok: false, reason: 'read_error' })
  })
})
