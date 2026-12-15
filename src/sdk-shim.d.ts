/**
 * Minimal type declarations for the host-provided `momai:sdk` module
 * available inside extension UIs. Everything host-provided is `unknown`
 * until narrowed by the caller; no `any` leaks into extension code.
 */

export interface SDKResponse<T = unknown> {
  ok: boolean
  data?: T
  error?: string
  errorCode?: string
}

export interface MomAISDK {
  api: {
    get<T = unknown>(path: string, params?: Record<string, unknown>): Promise<SDKResponse<T>>
    post<T = unknown>(path: string, body?: unknown): Promise<SDKResponse<T>>
  }
  events: {
    subscribe<T = unknown>(type: string, handler: (data: T) => void): () => void
    unsubscribe(type: string, handler: (...args: unknown[]) => void): void
  }
  registry: {
    registerRenderer(type: string, component: unknown): void
  }
  i18n?: {
    getLocale?: () => string
    onLocaleChange?: (handler: (locale: string) => void) => () => void
  }
  ui?: {
    /** Host-owned overlay container for extension modals, when provided. */
    overlayRoot?: () => HTMLElement | null
  }
}

export interface ExtensionLifecycleCallbacks {
  onShow?: () => void
  onHide?: () => void
}

export declare function getSDK(): MomAISDK

export declare function useExtensionVisibility(
  propIsActive?: boolean,
  extensionId?: string,
  callbacks?: ExtensionLifecycleCallbacks
): boolean
