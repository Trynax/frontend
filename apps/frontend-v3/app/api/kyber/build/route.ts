import { postKyberBuildProxy } from '@repo/lib/shared/utils/internal-api/kyber'
import type { NextRequest } from 'next/server'

export async function POST(request: NextRequest) {
  return postKyberBuildProxy(request)
}
