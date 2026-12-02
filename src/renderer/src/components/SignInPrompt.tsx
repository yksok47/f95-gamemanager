import type { JSX, ReactNode } from 'react'
import { useAuthMode } from '../lib/auth-mode'
import { LockIcon } from './ToolbarIcons'

type SignInPromptProps = {
  title: string
  children?: ReactNode
  variant?: 'page' | 'inline'
}

export default function SignInPrompt({ title, children, variant = 'inline' }: SignInPromptProps): JSX.Element {
  const { requestSignIn } = useAuthMode()
  return (
    <div className={variant === 'page' ? 'sign-in-prompt empty-state' : 'sign-in-prompt sign-in-prompt-inline'}>
      <span className="sign-in-prompt-icon">
        <LockIcon />
      </span>
      <strong>{title}</strong>
      {children ? <p className="muted">{children}</p> : null}
      <button className="primary-btn" type="button" onClick={requestSignIn}>
        Sign in to F95zone
      </button>
    </div>
  )
}
