import { describe, expect, it } from 'vitest'
import { isIPadOS, isIPadStandalone, type PlatformEnv } from './platform'

const env = (overrides: Partial<PlatformEnv>): PlatformEnv => ({
  userAgent: '',
  platform: '',
  maxTouchPoints: 0,
  standalone: false,
  displayModeStandalone: false,
  ...overrides,
})

describe('platform detection', () => {
  it('detects modern iPadOS standalone via display-mode media query', () => {
    const modern = env({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
      displayModeStandalone: true,
    })
    expect(isIPadOS(modern)).toBe(true)
    expect(isIPadStandalone(modern)).toBe(true)
  })

  it('detects modern iPadOS standalone via navigator.standalone', () => {
    const modern = env({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
      standalone: true,
    })
    expect(isIPadStandalone(modern)).toBe(true)
  })

  it('detects legacy iPad UA in standalone mode', () => {
    const legacy = env({
      userAgent: 'Mozilla/5.0 (iPad; CPU OS 12_5_7 like Mac OS X) AppleWebKit/605.1.15',
      platform: 'iPad',
      maxTouchPoints: 5,
      displayModeStandalone: true,
    })
    expect(isIPadOS(legacy)).toBe(true)
    expect(isIPadStandalone(legacy)).toBe(true)
  })

  it('returns false for iPadOS in regular Safari tab', () => {
    const tab = env({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
      standalone: false,
      displayModeStandalone: false,
    })
    expect(isIPadOS(tab)).toBe(true)
    expect(isIPadStandalone(tab)).toBe(false)
  })

  it('returns false for iPhone PWA', () => {
    const iphone = env({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      platform: 'iPhone',
      maxTouchPoints: 5,
      standalone: true,
      displayModeStandalone: true,
    })
    expect(isIPadOS(iphone)).toBe(false)
    expect(isIPadStandalone(iphone)).toBe(false)
  })

  it('returns false for macOS desktop Safari/PWA', () => {
    const mac = env({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 0,
      displayModeStandalone: true,
    })
    expect(isIPadOS(mac)).toBe(false)
    expect(isIPadStandalone(mac)).toBe(false)
  })

  it('returns false for Android Chrome PWA', () => {
    const android = env({
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
      platform: 'Linux armv8l',
      maxTouchPoints: 5,
      displayModeStandalone: true,
    })
    expect(isIPadOS(android)).toBe(false)
    expect(isIPadStandalone(android)).toBe(false)
  })
})
