import type { Ticket } from '@/lib/types'
import type { Tone } from '@/ui'

export const TICKET_STATUS: Record<Ticket['status'], { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'gray' },
  in_progress: { label: 'In progress', tone: 'blue' },
  waiting: { label: 'Waiting', tone: 'amber' },
  resolved: { label: 'Resolved', tone: 'green' },
}

export const TICKET_PRIORITY: Record<Ticket['priority'], { label: string; tone: Tone }> = {
  low: { label: 'Low', tone: 'gray' },
  normal: { label: 'Normal', tone: 'gray' },
  high: { label: 'High', tone: 'amber' },
  urgent: { label: 'Urgent', tone: 'red' },
}
