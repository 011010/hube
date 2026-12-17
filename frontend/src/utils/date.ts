// Due dates travel as bare calendar days ("YYYY-MM-DD"). The date is built
// from its parts in local time: `new Date("YYYY-MM-DD")` is UTC midnight and
// renders the previous day west of UTC.
const DAY = /^(\d{4})-(\d{2})-(\d{2})/

export function formatDate(date: string | null | undefined): string | null {
  if (!date) return null
  const m = DAY.exec(date.slice(0, 10))
  if (!m) return null
  const local = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const sameYear = local.getFullYear() === new Date().getFullYear()
  return local.toLocaleDateString(
    undefined,
    sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' },
  )
}
