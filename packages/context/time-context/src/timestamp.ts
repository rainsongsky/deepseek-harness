/** ISO-shaped time-context timestamp formatting shared by production and replay validation. */

type TimestampPart = 'day' | 'hour' | 'minute' | 'month' | 'second' | 'timeZoneName' | 'year'

/**
 * Create the exact formatter used by durable time-context readings.
 * @param timeZone - Explicit display zone, or `undefined` for the process fallback.
 * @returns A formatter with stable numeric local fields and long numeric offset.
 */
export function createTimestampFormatter(timeZone?: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    ...(timeZone === undefined ? {} : { timeZone }),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  })
}

/** Local weekday names in English and Chinese for one zone's clock reading. */
export interface WeekdayFormatters {
  readonly english: Intl.DateTimeFormat
  readonly chinese: Intl.DateTimeFormat
}

/**
 * Create the weekday formatters shown beside a clock reading.
 * @param timeZone - Explicit display zone.
 * @returns English and Chinese long weekday formatters for `timeZone`.
 */
export function createWeekdayFormatters(timeZone: string): WeekdayFormatters {
  return {
    english: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }),
    chinese: new Intl.DateTimeFormat('zh-CN', { timeZone, weekday: 'long' }),
  }
}

/**
 * Format an epoch millisecond value as an ISO-shaped timestamp with offset, IANA zone,
 * and the explicit local weekday so models do not have to derive it from the date.
 * @param now - Epoch milliseconds to display.
 * @param formatter - Formatter created for `timeZone`.
 * @param timeZone - Canonical zone label carried in brackets.
 * @param weekdays - Weekday formatters cached for `timeZone`.
 * @returns The durable timestamp text.
 */
export function formatTimestamp(
  now: number,
  formatter: Intl.DateTimeFormat,
  timeZone: string,
  weekdays: WeekdayFormatters = createWeekdayFormatters(timeZone),
): string {
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map(part => [part.type, part.value]),
  ) as Record<TimestampPart, string>
  const offset = parts.timeZoneName.replace(/^GMT$/, 'GMT+00:00').slice(3)
  const weekday = `${weekdays.english.format(now)} / ${weekdays.chinese.format(now)}`
  return `${parts['year']}-${parts['month']}-${parts['day']}T${parts['hour']}:${parts['minute']}:${parts['second']}${offset}[${timeZone}]`
    + ` (${weekday}; use this weekday for relative dates)`
}
