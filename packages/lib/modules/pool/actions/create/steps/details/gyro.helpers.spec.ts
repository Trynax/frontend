import { describe, expect, test } from 'vitest'
import { parseUnits } from 'viem'
import { calculatePeakPrice, calculateRotationComponents } from './gyro.helpers'

const D18 = 10n ** 18n
const D36 = 10n ** 36n
const MAX_ROTATION_NORM_ERROR_36 = 3n * D18 // 3e-18 scaled to 1e36

describe('E-CLP rotation calculations', () => {
  test('returns empty rotation components for an incomplete peak price', () => {
    expect(calculateRotationComponents('.')).toEqual({ c: '', s: '' })
  })

  test('returns an empty peak price when either rotation component is malformed', () => {
    expect(calculatePeakPrice({ c: '1', s: '.' })).toBe('')
  })

  test.each(['0.000001', '0.001', '0.02857143', '0.9995', '1', '1.0005', '35', '1000', '1000000'])(
    'produces c and s with |c² + s² - 1| <= 3e-18 for peakPrice=%s',
    peakPrice => {
      const { c, s } = calculateRotationComponents(peakPrice)
      expect(c).toBeTruthy()
      expect(s).toBeTruthy()

      const cWei = parseUnits(c, 18)
      const sWei = parseUnits(s, 18)
      expect(cWei).toBeGreaterThanOrEqual(0n)
      expect(sWei).toBeGreaterThanOrEqual(0n)

      const normSq = cWei * cWei + sWei * sWei
      const diff = normSq > D36 ? normSq - D36 : D36 - normSq
      expect(diff).toBeLessThanOrEqual(MAX_ROTATION_NORM_ERROR_36)
    }
  )
})
