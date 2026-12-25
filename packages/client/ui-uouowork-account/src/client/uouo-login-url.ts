/** Build the Uouo Work sign-in page URL for a Host authorization request. */

/** Return to the Host authorization URL after Uouo Work sign-in finishes.
 * @param authorizeUrl - Host-created PKCE authorization URL.
 * @returns Uouo Work login URL with the Host authorization URL as its return target.
 */
export function createUouoLoginPageUrl(authorizeUrl: string): string {
  let authorize: URL
  try { authorize = new URL(authorizeUrl) }
  catch (cause) { throw new Error('Uouo Work authorization URL is invalid', { cause }) }
  if (!(authorize.protocol === 'https:' || (authorize.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(authorize.hostname)))
    || authorize.username !== '' || authorize.password !== '' || authorize.pathname !== '/harness/authorize'
    || authorize.hash !== '' || authorize.searchParams.getAll('state').length !== 1
    || (authorize.searchParams.get('state')?.length ?? 0) < 32) {
    throw new Error('Uouo Work authorization URL is invalid')
  }
  authorize.searchParams.set('dsh_client', '1')
  const loginOrigin = authorize.origin === 'https://dev.uouo.work'
    ? 'https://dev.uouo.work:5174'
    : authorize.origin
  const login = new URL('/login', loginOrigin)
  login.searchParams.set('dsh_client', '1')
  login.searchParams.set('return_to', authorize.href)
  return login.href
}
