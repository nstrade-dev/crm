// The design system. Every page is built from these pieces so the product stays visually consistent.
import {
  useEffect, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type ComponentProps, type MouseEvent as ReactMouseEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { Loader2, X, type LucideIcon } from 'lucide-react'
import { usePhone, useTouch } from './lib/screen'
import { cx, initials } from './lib/util'

export const ICON = { size: 18, strokeWidth: 1.6 } as const

// ── Page frame ──────────────────────────────────────────────

// On a phone, tabs and filters each get their own row under the title, and scroll sideways if they do not fit.
const phoneRow = 'max-lg:no-scrollbar max-lg:-mx-4 max-lg:w-[calc(100%+2rem)] max-lg:items-center max-lg:overflow-x-auto max-lg:px-4'

/** Standard page: title on the left, filters and a few actions on the right, content below. */
export function Page({ title, actions, tabs, filters, children, flush }: {
  title: ReactNode; actions?: ReactNode; tabs?: ReactNode; filters?: ReactNode; children?: ReactNode; flush?: boolean
}) {
  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex h-[76px] shrink-0 items-center gap-4 px-8 max-lg:h-auto max-lg:flex-wrap max-lg:gap-x-2 max-lg:gap-y-2.5 max-lg:px-4 max-lg:py-2.5">
        <h1 className="min-w-0 truncate text-[21px] leading-[1.45] font-medium tracking-[-0.03em] max-lg:min-h-10 max-lg:content-center">{title}</h1>
        {tabs && <div className={cx('contents max-lg:order-3 max-lg:flex', phoneRow)}>{tabs}</div>}
        {filters && <div className={cx('flex items-center gap-2 max-lg:order-4 lg:ml-auto', phoneRow)}>{filters}</div>}
        {actions && <div className={cx('flex shrink-0 items-center gap-2 max-lg:ml-auto', filters ? 'lg:-ml-2' : 'lg:ml-auto')}>{actions}</div>}
      </header>
      <div className={cx('min-h-0 flex-1 overflow-y-auto', !flush && 'px-8 pb-8 max-lg:px-4 max-lg:pt-1 max-lg:pb-6')}>{children}</div>
    </div>
  )
}

/** A bordered surface, like the "Companies & Deals" card in the reference. */
export function Card({ className, children, onClick }: { className?: string; children: ReactNode; onClick?: () => void }) {
  return (
    <div onClick={onClick} className={cx('rounded-3xl border border-line bg-ink/[0.015]', onClick && 'cursor-pointer transition-colors hover:border-line-strong hover:bg-ink/[0.03]', className)}>
      {children}
    </div>
  )
}

/** A list where each row is separated by a hairline. */
export function Rows({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('divide-y divide-line', className)}>{children}</div>
}

export function Row({ children, onClick, active, className }: { children: ReactNode; onClick?: () => void; active?: boolean; className?: string }) {
  return (
    <div
      onClick={onClick}
      className={cx('flex min-h-[56px] items-center gap-3 px-5 py-2.5 max-lg:min-h-[60px] max-lg:px-4', onClick && 'cursor-pointer transition-colors hover:bg-ink/[0.03]', active && 'bg-ink/[0.05]', className)}
    >
      {children}
    </div>
  )
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-4 text-muted">
      <div>{children}</div>
      {action}
    </div>
  )
}

// ── Controls ────────────────────────────────────────────────

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'outline' | 'ghost' | 'danger'; size?: 'sm' | 'md'; icon?: LucideIcon; busy?: boolean; compact?: boolean }

/** `compact`: on a phone, only the icon is shown (the words stay for screen readers). */
export function Button({ variant = 'outline', size = 'md', icon: Icon, busy, compact, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap transition-colors disabled:opacity-40',
        size === 'md' ? 'h-9 px-4 text-[13.5px] max-lg:h-10' : 'h-7.5 px-3 text-[12.5px] max-lg:h-9',
        !children && (size === 'md' ? 'w-9 !px-0 max-lg:w-10' : 'w-7.5 !px-0 max-lg:w-9'),
        compact && 'max-lg:w-10 max-lg:gap-0 max-lg:!px-0',
        variant === 'primary' && 'bg-fg text-panel hover:opacity-90',
        variant === 'outline' && 'border border-line bg-ink/[0.04] hover:border-line-strong hover:bg-ink/[0.08]',
        variant === 'ghost' && 'text-muted hover:bg-ink/[0.06] hover:text-fg',
        variant === 'danger' && 'text-bad hover:bg-bad/10',
        className,
      )}
    >
      {busy ? <Loader2 size={15} className="animate-spin" /> : Icon && <Icon size={size === 'md' ? 16 : 14} strokeWidth={1.7} className="shrink-0" />}
      {compact ? <span className="max-lg:sr-only">{children}</span> : children}
    </button>
  )
}

const control = 'w-full rounded-xl border border-line bg-ink/[0.03] px-3.5 text-fg transition-colors hover:border-line-strong focus:border-line-strong focus:bg-ink/[0.05]'

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cx(control, 'h-10 max-lg:h-11', className)} />
}

export function Textarea({ className, ...rest }: ComponentProps<'textarea'>) {
  return <textarea {...rest} className={cx(control, 'min-h-24 resize-y py-2.5 leading-relaxed', className)} />
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} className={cx(control, 'h-10 max-lg:h-11', className)}>{children}</select>
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <div className="mb-1.5 text-[12.5px] text-muted">{label}</div>
      {children}
    </label>
  )
}

export function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onChange(!on) }}
      className={cx('relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors before:absolute before:-inset-2.5 disabled:opacity-40', on ? 'border-transparent bg-fg' : 'border-line-strong bg-ink/[0.06]')}
    >
      <span className={cx('absolute top-[2px] size-4 rounded-full transition-all', on ? 'left-[18px] bg-panel' : 'left-[2px] bg-muted')} />
    </button>
  )
}

/** Small switcher between a few views: [ Open | Mine | Closed ] */
export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[] }) {
  return (
    <div className="inline-flex h-9 shrink-0 items-center rounded-full border border-line bg-ink/[0.03] p-[3px] max-lg:h-10">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cx('h-full rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors', value === o.value ? 'bg-ink/[0.1] text-fg' : 'text-muted hover:text-fg')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ── Small display pieces ────────────────────────────────────

// Label colours. Every one has a dark and a light version (index.css), so any pick stays on-brand in both themes.
const tones = {
  gray: 'bg-ink/[0.08] text-fg/90',
  red: 'bg-bad/[0.13] text-bad',
  orange: 'bg-tag-orange/[0.13] text-tag-orange',
  amber: 'bg-warn/[0.13] text-warn',
  green: 'bg-ok/[0.13] text-ok',
  teal: 'bg-tag-teal/[0.13] text-tag-teal',
  blue: 'bg-info/[0.13] text-info',
  indigo: 'bg-tag-indigo/[0.14] text-tag-indigo',
  purple: 'bg-tag-purple/[0.13] text-tag-purple',
  pink: 'bg-tag-pink/[0.13] text-tag-pink',
} as const
export type Tone = keyof typeof tones
export const TONES = Object.keys(tones) as Tone[]
/** The solid colour of each tone, for small dots and swatches. */
export const SWATCH: Record<Tone, string> = {
  gray: 'bg-ink/40', red: 'bg-bad', orange: 'bg-tag-orange', amber: 'bg-warn', green: 'bg-ok',
  teal: 'bg-tag-teal', blue: 'bg-info', indigo: 'bg-tag-indigo', purple: 'bg-tag-purple', pink: 'bg-tag-pink',
}

/** A row of colour dots to pick a label colour from. */
export function ColorPicker({ value, onChange }: { value: string; onChange: (tone: Tone) => void }) {
  return (
    <div className="flex flex-wrap gap-0.5">
      {TONES.map((tone) => (
        <button
          key={tone}
          type="button"
          aria-label={tone}
          title={tone}
          onClick={() => onChange(tone)}
          className={cx('flex size-6 items-center justify-center rounded-full border transition-colors max-lg:size-10', value === tone ? 'border-line-strong' : 'border-transparent hover:border-line')}
        >
          <span className={cx('size-3 rounded-full', SWATCH[tone])} />
        </button>
      ))}
    </div>
  )
}

export function Pill({ tone = 'gray', children, onRemove, className }: { tone?: Tone | string; children: ReactNode; onRemove?: () => void; className?: string }) {
  return (
    <span className={cx('inline-flex h-[26px] shrink-0 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-medium whitespace-nowrap', tones[tone as Tone] ?? tones.gray, className)}>
      {children}
      {onRemove && (
        <button onClick={(e) => { e.stopPropagation(); onRemove() }} className="-mr-1 opacity-60 hover:opacity-100">
          <X size={12} />
        </button>
      )}
    </span>
  )
}

export function Dot({ tone = 'gray' }: { tone?: 'green' | 'amber' | 'red' | 'gray' }) {
  return <span className={cx('inline-block size-[7px] shrink-0 rounded-full', { green: 'bg-ok', amber: 'bg-warn', red: 'bg-bad', gray: 'bg-faint' }[tone])} />
}

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  return (
    <span
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      className="inline-flex shrink-0 items-center justify-center rounded-full border border-line bg-ink/[0.06] font-medium text-fg/80"
    >
      {initials(name)}
    </span>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-key px-1.5 font-sans text-[12px] font-medium text-fg/90">{children}</kbd>
}

export function Spinner() {
  return (
    <div className="flex h-full min-h-[160px] items-center justify-center text-faint">
      <Loader2 size={20} className="animate-spin" />
    </div>
  )
}

/** A big number with a quiet label, for analytics. */
export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <Card className="px-5 py-4 max-lg:rounded-[20px] max-lg:px-3.5 max-lg:py-3">
      <div className="text-[12.5px] text-muted">{label}</div>
      <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 max-lg:mt-0.5">
        <span className="text-[28px] max-lg:text-[24px] font-medium tracking-[-0.04em]">{value}</span>
        {hint && <span className="text-[12.5px] text-muted">{hint}</span>}
      </div>
    </Card>
  )
}

// ── Overlays ────────────────────────────────────────────────

export function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
}

/** Closes when the dark area around a panel is pressed, but not when a drag that began inside (selecting text) ends there. */
function useScrim(onClose: () => void) {
  const began = useRef(false)
  return {
    onMouseDown: (e: ReactMouseEvent) => { began.current = e.target === e.currentTarget },
    onClick: (e: ReactMouseEvent) => {
      e.stopPropagation() // a panel opened from a row is not a click on that row
      if (e.target === e.currentTarget && began.current) onClose()
    },
  }
}

/** On a phone, menus and small panels come up from the bottom as a rounded card, within reach of the thumb. */
export function BottomSheet({ onClose, children, className }: { onClose: () => void; children: ReactNode; className?: string }) {
  useEscape(onClose)
  return createPortal(
    <div {...useScrim(onClose)} className="animate-fade fixed inset-x-0 top-0 z-[55] flex h-(--app-h) flex-col justify-end bg-scrim px-2 pb-safe-2 lg:bottom-0 lg:h-auto">
      <div role="dialog" className="animate-sheet flex max-h-[85%] flex-col overflow-hidden rounded-[28px] border border-line-strong bg-overlay shadow-2xl sm:mx-auto sm:w-full sm:max-w-md">
        <span className="mx-auto mt-2.5 mb-1.5 h-1 w-9 shrink-0 rounded-full bg-ink/20" />
        <div className={cx('min-h-0 overflow-y-auto overscroll-contain px-2 pb-2.5', className)}>{children}</div>
      </div>
    </div>,
    document.body,
  )
}

/** A small panel under its button (on a phone, from the bottom). The caller keeps `open`, so it can hold unsaved changes. */
export function Popover({ open, onClose, trigger, width, children }: { open: boolean; onClose: () => void; trigger: ReactNode; width: number; children: ReactNode }) {
  const phone = usePhone()
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open || phone) return
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close.current()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current()
    window.addEventListener('mousedown', away)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', away)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, phone])
  return (
    <div ref={ref} className="relative">
      {trigger}
      {open && (phone
        ? <BottomSheet onClose={onClose} className="!px-5 pt-1.5">{children}</BottomSheet>
        : <div style={{ width }} className="animate-rise absolute top-full right-0 z-30 mt-2 rounded-[22px] border border-line-strong bg-overlay p-4 shadow-2xl">{children}</div>)}
    </div>
  )
}

// On a phone, footer buttons share the width so they are easy to hit.
const footerBar = 'flex items-center justify-end gap-2 max-lg:px-5 max-lg:pt-3 max-lg:pb-safe-4 max-lg:[&>button]:h-11 max-lg:[&>button]:flex-1'

export function Modal({ title, onClose, children, footer, wide }: { title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEscape(onClose)
  return createPortal(
    <div className="animate-fade fixed inset-0 z-50 flex items-center justify-center bg-scrim p-6 backdrop-blur-sm max-lg:bottom-auto max-lg:h-(--app-h) max-lg:items-end max-lg:p-0" {...useScrim(onClose)}>
      <div className={cx(
        'flex max-h-full w-full flex-col rounded-[28px] border border-line-strong bg-overlay shadow-2xl lg:animate-rise',
        'max-lg:animate-up max-lg:max-h-[94%] max-lg:rounded-b-none max-lg:border-x-0 max-lg:border-b-0', wide ? 'lg:max-w-3xl' : 'lg:max-w-lg',
      )}>
        {title && (
          <div className="flex items-center justify-between px-7 pt-6 pb-1 max-lg:px-5 max-lg:pt-4">
            <h2 className="text-[17px] font-medium tracking-[-0.02em]">{title}</h2>
            <Button variant="ghost" size="sm" icon={X} aria-label="Close" onClick={onClose} className="-mr-2" />
          </div>
        )}
        <div className={cx('min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-7 py-5 max-lg:px-5 max-lg:py-4', !footer && 'max-lg:pb-safe-6')}>{children}</div>
        {footer && <div className={cx(footerBar, 'lg:px-7 lg:pb-6')}>{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** A panel that slides in from the right, for looking at or editing one item without leaving the list. Full screen on a phone. */
export function Sheet({ title, onClose, children, footer, width = 480 }: { title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  useEscape(onClose)
  return createPortal(
    <div className="animate-fade fixed inset-0 z-40 flex justify-end bg-scrim max-lg:bottom-auto max-lg:h-(--app-h)" {...useScrim(onClose)}>
      <div style={{ width }} className="animate-slide flex max-w-full flex-col bg-overlay pt-[env(safe-area-inset-top)] shadow-2xl max-lg:!w-full lg:m-3 lg:rounded-[28px] lg:border lg:border-line-strong">
        <div className="flex h-[68px] shrink-0 items-center justify-between gap-3 px-7 max-lg:h-14 max-lg:px-5">
          <h2 className="truncate text-[17px] font-medium tracking-[-0.02em]">{title}</h2>
          <Button variant="ghost" size="sm" icon={X} aria-label="Close" onClick={onClose} className="-mr-2" />
        </div>
        <div className={cx('min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-7 pb-6 max-lg:px-5', !footer && 'max-lg:pb-safe-6')}>{children}</div>
        {footer && <div className={cx(footerBar, 'border-t border-line lg:px-7 lg:py-4')}>{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** A button that opens a small list of choices (on a phone, from the bottom of the screen). */
export function Menu({ trigger, children, align = 'right', side = 'bottom', full, className }: { trigger: ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; side?: 'top' | 'bottom'; full?: boolean; className?: string }) {
  const [open, setOpen] = useState(false)
  const phone = usePhone()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open || phone) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open, phone])
  return (
    <div ref={ref} className={cx('relative', full ? 'flex' : 'inline-flex')}>
      <span onClick={(e) => { e.stopPropagation(); setOpen((o) => !o) }} className={full ? 'min-w-0 flex-1' : 'inline-flex'}>{trigger}</span>
      {open && phone && <BottomSheet onClose={() => setOpen(false)}>{children(() => setOpen(false))}</BottomSheet>}
      {open && !phone && (
        <div className={cx('animate-rise absolute z-30 max-h-80 min-w-48 overflow-y-auto rounded-2xl border border-line-strong bg-overlay p-1.5 shadow-2xl', side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5', align === 'right' ? 'right-0' : 'left-0', className)}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

export function MenuItem({ children, onClick, icon: Icon, danger, active }: { children: ReactNode; onClick: () => void; icon?: LucideIcon; danger?: boolean; active?: boolean }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick() }}
      className={cx('flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] whitespace-nowrap transition-colors hover:bg-ink/[0.07] max-lg:h-12 max-lg:gap-3.5 max-lg:text-[15px]', danger && 'text-bad', active && 'bg-ink/[0.07]')}
    >
      {Icon && <Icon size={15} strokeWidth={1.7} className="opacity-70" />}
      {children}
    </button>
  )
}

/** A menu for right-clicking (it opens where the pointer is) or, on a phone, for holding a finger on something. */
export function ContextMenu(props: { x: number; y: number; onClose: () => void; children: ReactNode }) {
  const [phone, touch] = [usePhone(), useTouch()]
  return phone || touch ? <BottomSheet onClose={props.onClose}>{props.children}</BottomSheet> : <PointerMenu {...props} />
}

function PointerMenu({ x, y, onClose, children }: { x: number; y: number; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: 0, top: 0, ready: false })
  useEscape(onClose)
  useEffect(() => {
    // The page is drawn with CSS zoom, so pointer positions are converted into its coordinates. Keep the menu on screen.
    const zoom = Number.parseFloat(getComputedStyle(document.body).zoom) || 1
    const el = ref.current
    const w = (el?.offsetWidth ?? 220)
    const h = (el?.offsetHeight ?? 200)
    const maxX = window.innerWidth / zoom - w - 8
    const maxY = window.innerHeight / zoom - h - 8
    setPos({ left: Math.max(8, Math.min(x / zoom, maxX)), top: Math.max(8, Math.min(y / zoom, maxY)), ready: true })
  }, [x, y])
  useEffect(() => {
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose()
    window.addEventListener('mousedown', away)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('mousedown', away)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])
  return createPortal(
    <div
      ref={ref}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}
      className="animate-rise fixed z-50 max-h-[70vh] min-w-52 overflow-y-auto rounded-2xl border border-line-strong bg-overlay p-1.5 shadow-2xl"
    >
      {children}
    </div>,
    document.body,
  )
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-3 pt-1.5 pb-1 text-[11.5px] text-faint max-lg:text-[12.5px]">{children}</div>
}

export function MenuDivider() {
  return <div className="my-1 border-t border-line" />
}

/** "Are you sure?" for anything that deletes. */
export function Confirm({ title, action = 'Delete', onConfirm, onClose }: { title: string; action?: string; onConfirm: () => void | Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Modal onClose={onClose} title={title} footer={
      <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={async () => { setBusy(true); await onConfirm(); onClose() }}>{action}</Button>
      </>
    }>
      <p className="text-muted">This can't be undone.</p>
    </Modal>
  )
}
