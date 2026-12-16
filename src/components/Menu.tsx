import { useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * A toolbar menu: a button that opens a list of commands below it. Closes on a click outside, Esc, or after a
 * command runs. Works with a mouse, touch (iPad) and the keyboard (↑ ↓ move between commands).
 */
export function Menu({
  label,
  title,
  ariaLabel,
  className,
  children,
}: {
  label: ReactNode
  title?: string
  /** the button's name for screen readers, when its label is only a symbol */
  ariaLabel?: string
  className?: string
  /** the commands; call `close` after running one */
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const pop = useRef<HTMLDivElement>(null)
  const close = () => setOpen(false)
  useEffect(() => {
    if (!open) return
    // put the keyboard in the list, so ↑ ↓ and Enter work straight away
    pop.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = [...(pop.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)') ?? [])].filter((b) => b.offsetParent !== null)
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
  }
  return (
    <div className={`tb-menu ${className ?? ''}`}>
      <button aria-haspopup="menu" aria-expanded={open} aria-label={ariaLabel} title={title} className={open ? 'open' : ''} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open && (
        <>
          <div className="tb-menu-backdrop" onPointerDown={close} />
          <div className="tb-menu-pop" role="menu" ref={pop} onKeyDown={onKeyDown}>
            {children(close)}
          </div>
        </>
      )}
    </div>
  )
}

/** One command in a Menu. */
export function MenuItem({
  onClick,
  children,
  title,
  className,
  disabled,
}: {
  onClick: () => void
  children: ReactNode
  title?: string
  className?: string
  disabled?: boolean
}) {
  return (
    <button role="menuitem" className={`tb-menu-item ${className ?? ''}`} title={title} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  )
}

/** A heading between groups of commands. */
export function MenuHeading({ children, className }: { children?: ReactNode; className?: string }) {
  return <div className={`tb-menu-heading ${className ?? ''}`}>{children}</div>
}
