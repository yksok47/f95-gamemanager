import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Spinner } from './Spinner'

export type MenuItem = {
  id: string
  label: string
  /** Secondary text shown on the right of the item. */
  hint?: string
  title?: string
  disabled?: boolean
  active?: boolean
  danger?: boolean
  icon?: ReactNode
  onClick: () => void
  /** Small in-row link, e.g. a fallback next to the main action. */
  link?: { label: string; title?: string; onClick: () => void }
}

type MenuPopoverProps = {
  anchor: HTMLElement
  items: MenuItem[]
  onClose: () => void
  align?: 'left' | 'right'
  header?: ReactNode
  className?: string
}

export function MenuPopover({
  anchor,
  items,
  onClose,
  align = 'right',
  header,
  className
}: MenuPopoverProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ top: 0, left: 0, minWidth: 180 })

  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect()
    const menu = ref.current
    const width = Math.max(menu?.offsetWidth || 180, rect.width)
    const height = menu?.offsetHeight || 0
    let left = align === 'right' ? rect.right - width : rect.left
    let top = rect.bottom + 6
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8))
    if (top + height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - height - 6)
    }
    setPos({ top, left, minWidth: width })
  }, [anchor, align, items.length])

  useEffect(() => {
    function onPointer(event: PointerEvent): void {
      const target = event.target as Node
      if (ref.current?.contains(target) || anchor.contains(target)) return
      onClose()
    }

    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose()
    }

    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onClose)
    window.addEventListener('scroll', onClose, true)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('scroll', onClose, true)
    }
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={ref}
      className={className ? `card-menu ${className}` : 'card-menu'}
      style={{ top: pos.top, left: pos.left, minWidth: pos.minWidth }}
      role="menu"
    >
      {header ? <div className="card-menu-header">{header}</div> : null}
      {items.map((item) => (
        <MenuRow key={item.id} item={item} onClose={onClose} />
      ))}
    </div>,
    document.body
  )
}

function MenuRow({ item, onClose }: { item: MenuItem; onClose: () => void }): JSX.Element {
  const label = item.icon ? (
    <span className="card-menu-label">
      <span className="card-menu-icon" aria-hidden="true">
        {item.icon}
      </span>
      <span>{item.label}</span>
    </span>
  ) : (
    item.label
  )
  const body = item.hint ? (
    <span className="card-menu-item">
      {item.icon ? label : <span>{label}</span>}
      <span className="card-menu-hint">{item.hint}</span>
    </span>
  ) : (
    label
  )
  const main = (
    <button
      type="button"
      role="menuitem"
      className={
        [item.link ? 'card-menu-main' : item.active ? 'is-active' : '', item.danger ? 'is-danger' : '']
          .filter(Boolean)
          .join(' ') || undefined
      }
      title={item.title}
      disabled={item.disabled}
      onClick={() => {
        item.onClick()
        onClose()
      }}
    >
      {body}
    </button>
  )
  if (!item.link) return main
  return (
    <div className={item.active ? 'card-menu-row is-active' : 'card-menu-row'}>
      {main}
      <button
        type="button"
        className="card-menu-link"
        title={item.link.title}
        disabled={item.disabled}
        onClick={() => {
          item.link!.onClick()
          onClose()
        }}
      >
        {item.link.label}
      </button>
    </div>
  )
}

type SplitButtonProps = {
  label: string
  /** Muted text after the label, e.g. where the action goes. */
  detail?: string
  title?: string
  onClick: () => void
  items?: MenuItem[]
  menuHeader?: ReactNode
  variant?: 'primary' | 'ghost' | 'update'
  size?: 'md' | 'sm'
  disabled?: boolean
  /** In-progress state: spinner on the main click, extra clicks ignored. */
  busy?: boolean
}

export function SplitButton({
  label,
  detail,
  title,
  onClick,
  items = [],
  menuHeader,
  variant = 'ghost',
  size = 'md',
  disabled = false,
  busy = false
}: SplitButtonProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const caretRef = useRef<HTMLButtonElement>(null)
  const hasMenu = items.length > 0

  return (
    <div
      className={`split-btn split-btn-${variant}${size === 'sm' ? ' split-btn-sm' : ''}${busy ? ' is-busy' : ''}`}
    >
      <button
        className="split-btn-main"
        type="button"
        title={title}
        disabled={disabled}
        aria-busy={busy || undefined}
        onClick={() => {
          if (busy) return
          onClick()
        }}
      >
        {busy ? <Spinner size="sm" /> : null}
        {label}
        {detail ? <span className="split-btn-detail">{detail}</span> : null}
      </button>
      {hasMenu ? (
        <>
          <button
            ref={caretRef}
            className="split-btn-caret"
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`${label} more actions`}
            disabled={disabled}
            onClick={() => {
              if (busy) return
              setOpen((value) => !value)
            }}
          >
            <span aria-hidden="true">▾</span>
          </button>
          {open && caretRef.current ? (
            <MenuPopover
              anchor={caretRef.current}
              items={items}
              header={menuHeader}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </>
      ) : null}
    </div>
  )
}

export function MoreMenu({
  items,
  disabled = false,
  label = 'More actions'
}: {
  items: MenuItem[]
  disabled?: boolean
  label?: string
}): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  if (!items.length) return null

  return (
    <>
      <button
        ref={buttonRef}
        className="ghost-btn more-menu-btn"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && buttonRef.current ? (
        <MenuPopover anchor={buttonRef.current} items={items} onClose={() => setOpen(false)} />
      ) : null}
    </>
  )
}
