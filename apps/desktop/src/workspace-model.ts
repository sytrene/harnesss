/** Workspace entries and the private shell IPC contract. */
export const WORKSPACE_IPC = {
  request: 'personal-desktop:workspace',
  changed: 'personal-desktop:workspace-changed',
} as const

export interface WorkspaceSite {
  readonly id: string
  readonly name: string
  readonly url: string
}

export const HARNESS = 'harness'
export const DEFAULT_SITES: readonly WorkspaceSite[] = [
  { id: 'venice', name: 'Venice AI', url: 'https://venice.ai/chat' },
  { id: 'shannon', name: 'Shannon AI', url: 'https://shannon-ai.com/zh/chat' },
  { id: 'redquill', name: 'RedQuill', url: 'https://www.redquill.net/' },
]

export type WorkspaceRail = 'expanded' | 'icons' | 'hidden'

export interface WorkspaceSnapshot {
  readonly rail: WorkspaceRail
  readonly active: string
  readonly sites: readonly WorkspaceSite[]
  readonly icons?: Readonly<Record<string, string>>
  readonly page?: {
    readonly url: string
    readonly pending: boolean
    readonly back: boolean
    readonly forward: boolean
    readonly notice?: 'load-failed' | 'download-completed' | 'download-failed' | 'external-auth' | 'external-auth-failed'
  }
}

export interface WorkspaceRectangle {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type WorkspaceRequest =
  | { readonly kind: 'state' | 'settings' | 'home' | 'back' | 'forward' | 'reload' | 'external' }
  | { readonly kind: 'select' | 'remove', readonly id: string }
  | { readonly kind: 'add' | 'register', readonly name: string, readonly url: string }
  | { readonly kind: 'rail', readonly mode: WorkspaceRail }
  | { readonly kind: 'layout', readonly bounds: WorkspaceRectangle }
