/** Resolve the concrete local address used by a remotely reachable Desktop Host. */

import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'

const LOOPBACK_ADDRESS = '127.0.0.1'
export const DESKTOP_HOST_PORT = 3081
export const DESKTOP_UOUO_CALLBACK_PORT = 3082
const REMOTE_INTERFACE_PREFIX = new RegExp(
  '^(?:lo\\d*|utun\\d*|tun\\d*|tap\\d*|docker\\d*|br[-\\w]*|bridge\\d*|veth[-\\w]*'
  + '|vmnet\\d*|virbr\\d*|tailscale\\d*|zt\\w*|wg\\d*)$',
  'iu',
)

function isPrivateIpv4(address: string): boolean {
  const octets = address.split('.').map(Number)
  const [first, second] = octets
  return first === 10 || (first === 172 && second !== undefined && second >= 16 && second <= 31)
    || (first === 192 && second === 168)
}

/**
 * Resolve one concrete IPv4 interface address. Remote binding is opt-in through a TLS certificate pair;
 * without TLS, the Host remains available only to the local Desktop shell.
 * @param environment - Desktop process environment containing optional Host bind and TLS settings.
 * @param interfaces - Available interfaces, defaulting to the current machine.
 * @returns The configured or first physical private IPv4 address, or loopback when remote access is off.
 */
export function resolveDesktopHostBindAddress(
  environment: NodeJS.ProcessEnv = process.env,
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): string {
  const certificate = environment.DSH_DESKTOP_HOST_TLS_CERT
  const key = environment.DSH_DESKTOP_HOST_TLS_KEY
  if ((certificate === undefined || certificate === '') !== (key === undefined || key === '')) {
    throw /* plain-error: Invalid Desktop startup configuration is presented by the existing fatal startup dialog. */ new Error('dsh desktop: DSH_DESKTOP_HOST_TLS_CERT and DSH_DESKTOP_HOST_TLS_KEY must be supplied together')
  }
  const configured = environment.DSH_DESKTOP_HOST_BIND_ADDRESS?.trim()
  if (configured !== undefined && configured !== '') {
    const firstOctet = Number(configured.split('.')[0])
    if (!isIPv4(configured) || firstOctet === 0 || firstOctet >= 224) {
      throw /* plain-error: Invalid Desktop startup configuration is presented by the existing fatal startup dialog. */ new Error('dsh desktop: DSH_DESKTOP_HOST_BIND_ADDRESS must be a concrete unicast IPv4 address')
    }
    const loopback = configured.startsWith('127.')
    const exists = loopback || Object.values(interfaces).some(entries => entries?.some(entry => entry.family === 'IPv4'
      && !entry.internal && entry.address === configured))
    if (!exists) {
      throw /* plain-error: Invalid Desktop startup configuration is presented by the existing fatal startup dialog. */ new Error('dsh desktop: DSH_DESKTOP_HOST_BIND_ADDRESS must name a local IPv4 interface')
    }
    if (!loopback && (certificate === undefined || key === undefined)) {
      throw /* plain-error: Invalid Desktop startup configuration is presented by the existing fatal startup dialog. */ new Error('dsh desktop: LAN Host access requires DSH_DESKTOP_HOST_TLS_CERT and DSH_DESKTOP_HOST_TLS_KEY')
    }
    return configured
  }
  if (certificate === undefined || key === undefined) return LOOPBACK_ADDRESS

  const candidates = Object.entries(interfaces)
    .filter(([name]) => !REMOTE_INTERFACE_PREFIX.test(name))
    .flatMap(([name, entries]) => (entries ?? [])
      .filter(entry => entry.family === 'IPv4' && !entry.internal && isPrivateIpv4(entry.address))
      .map(entry => ({ name, address: entry.address })))
  const preferred = candidates.find(({ name }) => /^(?:en0|eth0|wlan0|wi-?fi|ethernet)$/iu.test(name))
  return preferred?.address ?? candidates[0]?.address ?? LOOPBACK_ADDRESS
}
