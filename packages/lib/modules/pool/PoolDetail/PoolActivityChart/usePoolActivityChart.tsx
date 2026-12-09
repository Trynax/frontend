'use client'
import * as echarts from 'echarts/core'
import { useRef } from 'react'
import { useParams } from 'next/navigation'
import { secondsToMilliseconds, differenceInDays, format } from 'date-fns'
import type { AppChain } from '@repo/lib/shared/services/api/graphql-enums'
import EChartsReactCore from 'echarts-for-react/lib/core'
import { ChainSlug, getChainSlug } from '../../pool.utils'
import { useColorMode, useTheme as useChakraTheme } from '@chakra-ui/react'
import { readThemeToken } from '@repo/lib/shared/services/chakra/read-theme-token'
import { abbreviateAddress } from '@repo/lib/shared/utils/addresses'
import { useBreakpoints } from '@repo/lib/shared/hooks/useBreakpoints'
import { useCurrency } from '@repo/lib/shared/hooks/useCurrency'
import { NumberFormatter } from '@repo/lib/shared/utils/numbers'
import { usePoolActivity } from '../PoolActivity/usePoolActivity'
import {
  PoolActivityMetaData,
  PoolActivityTokens,
  PoolActivityEl,
} from '../PoolActivity/poolActivity.types'
import {
  getBlockExplorerAddressUrl,
  getBlockExplorerTxUrl,
} from '@repo/lib/shared/utils/blockExplorer'
import { escapeHtml, toSafeHttpsOrRelativeUrl } from '@repo/lib/shared/utils/strings'
import { useTokens } from '@repo/lib/modules/tokens/TokensProvider'
import { resolveTokenLogoUri } from '@repo/lib/modules/tokens/token.helpers'
import type { ApiToken } from '@repo/lib/modules/tokens/token.types'

const getDefaultPoolActivityChartOptions = (
  theme: any, // TODO: type this
  currencyFormatter: NumberFormatter,
  isMobile = false,
  is2xl = false,
  isExpanded = false,
  chain: AppChain,
  minDate: number,
  maxDate: number,
  maxYAxisValue: number,
  sortedPoolEvents: PoolActivityEl[],
  isLoading: boolean,
  getToken: (address: string, chain: AppChain | number) => ApiToken | undefined
): echarts.EChartsCoreOption => {
  const toolTipTheme = {
    heading: 'font-weight: bold; color: #E5D3BE',
    container: `background: ${readThemeToken(theme.semanticTokens.colors.background.level3)};`,
    text: readThemeToken(theme.semanticTokens.colors.font.secondary),
  }

  return {
    grid: {
      left: isExpanded ? (isMobile ? '15%' : '60') : '2.5%',
      right: '40', // Smallest margin for worst case scenario (big ball at the edge)
      top: '40',
      bottom: isExpanded ? '10.5%' : '50%',
      containLabel: false,
    },
    xAxis: {
      show: isExpanded && sortedPoolEvents.length,
      type: 'time',
      minorSplitLine: { show: false },
      axisTick: { show: false },
      splitNumber: 3,
      axisLabel: {
        formatter: (value: number) =>
          format(
            new Date(value * 1000),
            `MMM d${
              differenceInDays(secondsToMilliseconds(maxDate), secondsToMilliseconds(minDate)) < 1
                ? ' HH:mm'
                : ''
            }`
          ),
        color: readThemeToken(theme.semanticTokens.colors.font.primary),
        opacity: 0.5,
        interval: 'auto',
        showMaxLabel: false,
        showMinLabel: false,
      },
      axisPointer: {
        type: 'line',
        label: {
          formatter: (params: any) => {
            return format(new Date(params.value * 1000), 'MMM d')
          },
        },
      },
      axisLine: { show: false },
      min: minDate,
      max: maxDate,
    },
    yAxis: {
      show: isExpanded && sortedPoolEvents.length,
      type: 'value',
      axisLine: { show: false },
      minorSplitLine: { show: false },
      splitLine: { show: false },
      splitNumber: 3,
      axisLabel: {
        formatter: (value: number) => {
          return currencyFormatter(value)
        },
        color: readThemeToken(theme.semanticTokens.colors.font.primary),
        opacity: 0.5,
        interval: 'auto',
        showMaxLabel: true,
        showMinLabel: true,
      },
      max: maxYAxisValue,
    },
    tooltip: {
      triggerOn: 'mousemove|click',
      confine: is2xl ? false : true,
      enterable: true,
      hideDelay: 300,
      position: function (point: number[]) {
        return [point[0]! + 5, point[1]! - 5]
      },
      extraCssText: `padding-right:2rem;border: none;${toolTipTheme.container};pointer-events: auto!important`,
      formatter: (params: any) => {
        const data = Array.isArray(params) ? params[0] : params
        const timestamp = data.value[0]
        const metaData = data.data[2] as PoolActivityMetaData
        const userAddress = metaData.userAddress

        const tokens = metaData.tokens.filter(token => {
          if (!token.token) return false
          if (Number(token.amount) === 0) return false
          return true
        }) as PoolActivityTokens[]

        const tx = metaData.tx
        const txLink = toSafeHttpsOrRelativeUrl(getBlockExplorerTxUrl(tx, chain))

        const addressLink = toSafeHttpsOrRelativeUrl(getBlockExplorerAddressUrl(userAddress, chain))

        const arrow = `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9" fill="none"><path stroke="#718096" stroke-linecap="round" stroke-linejoin="round" d="M2 1h6v6M1 8l7-7"/></svg>`

        const formattedTime = escapeHtml(
          format(new Date(timestamp * 1000), 'MMM d, h:mma')
            .replace('AM', 'am')
            .replace('PM', 'pm')
        )

        return `
          <div style="padding: none; display: flex; flex-direction: column;${
            toolTipTheme.container
          };margin-right:-15px">
            <div style="font-size: 14px; font-weight: 700; color: ${
              toolTipTheme.text
            }; display:flex;justify-content:start;gap:4px;letter-spacing:-0.25px;${
              toolTipTheme.heading
            };">
              <span>${escapeHtml(String(data.seriesName ?? ''))}</span>
              <span>${escapeHtml(currencyFormatter(metaData.usdValue))}</span>
            </div>
            <div style="display:flex;flex-direction:column;justify-content:flex-start;gap:2px;margin-top:4px;margin-bottom:4px">
              ${
                tokens
                  ?.map(token => {
                    const logoSrc = toSafeHttpsOrRelativeUrl(
                      resolveTokenLogoUri(token.token, getToken, chain)
                    )

                    const amountLabel = escapeHtml(
                      Number(Number(token.amount).toFixed(2)).toLocaleString()
                    )

                    const symbolLabel = escapeHtml(token.token?.symbol ?? '')
                    return `
                  <div style="color: ${
                    toolTipTheme.text
                  }; display:flex;justify-content:start;align-items:center;gap:6px">
                    ${
                      logoSrc
                        ? `<img src="${escapeHtml(
                            logoSrc
                          )}" style="width: 16px; height: 16px; border-radius: 50%; letter-spacing:-0.1px" />`
                        : ``
                    }
                    <div style="text-align:left">
                      <span>${amountLabel}</span>
                      <span>${symbolLabel}</span>
                    </div>
                  </div>
                `
                  })
                  .join('') ?? ''
              }
            </div>
            ${
              txLink
                ? `<a style="width:100%;display:flex;align-items:center;justify-content:space-between;font-size: 0.75rem; font-weight: 500; color: ${
                    toolTipTheme.text
                  };" href="${escapeHtml(txLink)}" target="_blank" rel="noopener noreferrer">
            <span style="margin-right:4px;">
                    Tx: ${formattedTime}
                  </span>

              ${arrow}
            </a>`
                : ''
            }
            ${
              addressLink
                ? `<div style="width:100%;display:flex;align-items:center;justify-content:space-between;font-size: 0.75rem; line-height:1;font-weight: 500; margin-top:4px; color: ${
                    toolTipTheme.text
                  };">
                <a style="display:flex;align-items:center;" href="${escapeHtml(
                  addressLink
                )}" target="_blank" rel="noopener noreferrer">
                  <span style="font-size: 0.75rem; margin-right:4px;">By: ${escapeHtml(
                    abbreviateAddress(userAddress)
                  )}</span>
                  ${arrow}
                </a>
            </div>`
                : ''
            }
          </div>
      `
      },
    },
    series: [
      {
        name: 'Events',
        itemStyle: {
          color: function (param: any) {
            const action = param.data[2].action

            return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              {
                offset: 0,
                color: theme.semanticTokens.colors.chart.pool.scatter[action].from,
              },
              {
                offset: 1,
                color: theme.semanticTokens.colors.chart.pool.scatter[action].to,
              },
            ])
          },
        },
        emphasis: {
          focus: 'self',
          scale: 1.5,
        },
        symbolSize: getSymbolSize,
        data: sortedPoolEvents,
        type: 'scatter',
      },
    ],
    title: {
      show: !sortedPoolEvents.length && !isLoading,
      textStyle: {
        color: 'grey',
        fontSize: 15,
        fontWeight: 'bold',
      },
      text: 'No events to show',
      left: 'center',
      top: 'center',
    },
  }
}

function getSymbolSize(dataItem?: PoolActivityEl) {
  if (!dataItem) return 0

  const value = Number(dataItem[2].usdValue)
  if (value < 10000) return 10
  if (value < 100000) return 15
  if (value < 1000000) return 25
  if (value < 10000000) return 45

  return 80
}

export function usePoolActivityChart() {
  const eChartsRef = useRef<EChartsReactCore | null>(null)
  const { isMobile, is2xl } = useBreakpoints()
  const { toCurrency } = useCurrency()
  const { chain } = useParams()
  const theme = useChakraTheme()
  useColorMode()

  const { sortedPoolEvents, minDate, maxDate, maxYAxisValue, isExpanded, isLoading } =
    usePoolActivity()

  const { getToken } = useTokens()

  const _chain = getChainSlug(chain as ChainSlug)
  const chartHeight = isExpanded ? 400 : 90

  return {
    chartOption: getDefaultPoolActivityChartOptions(
      theme,
      toCurrency,
      isMobile,
      is2xl,
      isExpanded,
      _chain,
      minDate,
      maxDate,
      maxYAxisValue,
      sortedPoolEvents,
      isLoading,
      getToken
    ),
    eChartsRef,
    chartHeight,
  }
}
