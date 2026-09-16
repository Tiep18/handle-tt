export type MetaDesktopRedirectResult =
  | { status: 'unrelated' }
  | { status: 'success'; accessToken: string }
  | { status: 'error'; message: string }

export function parseMetaDesktopRedirect(
  navigationUrl: string,
  redirectUri: string,
  expectedState: string
): MetaDesktopRedirectResult {
  const navigation = new URL(navigationUrl)
  const redirect = new URL(redirectUri)
  if (navigation.origin !== redirect.origin || navigation.pathname !== redirect.pathname) {
    return { status: 'unrelated' }
  }

  const parameters = new URLSearchParams(navigation.hash.slice(1))
  const returnedState = parameters.get('state') ?? navigation.searchParams.get('state')
  if (returnedState !== expectedState) {
    return { status: 'error', message: 'Meta OAuth state mismatch' }
  }
  const accessToken = parameters.get('access_token')
  if (accessToken) return { status: 'success', accessToken }

  return {
    status: 'error',
    message: parameters.get('error_description') ?? 'Meta login was cancelled or failed'
  }
}
