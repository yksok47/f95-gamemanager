import { createContext, useContext, type JSX, type ReactNode } from 'react'

type AuthMode = {
  signedIn: boolean
  requestSignIn: () => void
}

const AuthModeContext = createContext<AuthMode>({ signedIn: true, requestSignIn: () => undefined })

export function AuthModeProvider({
  signedIn,
  requestSignIn,
  children
}: AuthMode & { children: ReactNode }): JSX.Element {
  return (
    <AuthModeContext.Provider value={{ signedIn, requestSignIn }}>{children}</AuthModeContext.Provider>
  )
}

export function useAuthMode(): AuthMode {
  return useContext(AuthModeContext)
}

export function useSignedIn(): boolean {
  return useContext(AuthModeContext).signedIn
}

export const SIGN_IN_HINT = 'Sign in to F95zone to use this'
