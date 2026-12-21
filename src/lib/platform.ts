export interface PlatformEnv {
  userAgent: string
  platform: string
  maxTouchPoints: number
  standalone?: boolean
  displayModeStandalone: boolean
}

export function isIPadOS(env: PlatformEnv): boolean {
  return /iPad/i.test(env.userAgent) || (env.platform === 'MacIntel' && env.maxTouchPoints > 1)
}

export function isIPadStandalone(env: PlatformEnv): boolean {
  return isIPadOS(env) && (env.standalone === true || env.displayModeStandalone)
}

export function applyPlatform(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const media = window.matchMedia('(display-mode: standalone)')
  const sync = () => {
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone
    const env: PlatformEnv = {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      maxTouchPoints: navigator.maxTouchPoints,
      standalone,
      displayModeStandalone: media.matches,
    }
    if (isIPadStandalone(env)) {
      document.documentElement.dataset.ipadosStandalone = 'true'
    } else {
      delete document.documentElement.dataset.ipadosStandalone
    }
  }
  sync()
  media.addEventListener?.('change', sync)
}
