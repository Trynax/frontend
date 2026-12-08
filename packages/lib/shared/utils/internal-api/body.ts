export type ReadRequestBodyResult =
  { ok: true; text: string } | { ok: false; reason: 'too_large' | 'read_error' }

export async function readRequestBodyWithCap(
  request: Pick<Request, 'headers' | 'body'>,
  maxBytes: number
): Promise<ReadRequestBodyResult> {
  const contentLength = request.headers.get('content-length')

  if (contentLength && Number(contentLength) > maxBytes) {
    return { ok: false, reason: 'too_large' }
  }

  if (!request.body) {
    return { ok: true, text: '' }
  }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      if (value) {
        totalBytes += value.byteLength

        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {})
          return { ok: false, reason: 'too_large' }
        }

        chunks.push(value)
      }
    }
  } catch {
    return { ok: false, reason: 'read_error' }
  }

  const combined = new Uint8Array(totalBytes)
  let offset = 0

  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }

  return { ok: true, text: new TextDecoder().decode(combined) }
}
