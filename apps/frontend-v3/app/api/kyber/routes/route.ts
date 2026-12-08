import { getKyberRouteProxy } from '@repo/lib/shared/utils/internal-api/kyber'
import type { NextRequest } from 'next/server'

export async function GET(request: NextRequest) {
  return getKyberRouteProxy(request)
}
