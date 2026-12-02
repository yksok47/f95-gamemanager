import { useEffect, useRef, useState, type JSX } from 'react'
import appIcon from '../assets/icon.png'
import { MenuPopover } from './MenuPopover'
import { ToolbarSlot } from './ToolbarPortal'
import { LockIcon, DownloadIcon, FullscreenIcon, RefreshIcon, SettingsIcon, StorageIcon, UploadIcon, CatalogIcon, FollowedIcon, UpdatesIcon, RosterIcon, LibraryIcon } from './ToolbarIcons'

export type AppView = 'roster' | 'updates' | 'library' | 'followed' | 'catalog' | 'storage' | 'downloads' | 'uploads' | 'settings'

type AppNavProps = {
  view: AppView
  username: string | null
  userId: string | null
  guest?: boolean
  updatesCount: number
  downloadCount: number
  showUploads?: boolean
  appUpdateAvailable?: boolean
  appUpdateVersion?: string | null
  storageScanning?: boolean
  updatesChecking?: boolean
  onViewChange: (view: AppView) => void
  onLogout: () => void
  onSignIn: () => void
}

function displayName(username: string | null, userId: string | null): string {
  if (username) return username
  if (userId) return `User ${userId}`
  return 'Signed in'
}

function avatarInitials(username: string | null, userId: string | null): string {
  const source = (username || userId || '?').trim()
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase()
  }
  return (parts[0] ?? '?').slice(0, 2).toUpperCase()
}

export default function AppNav({
  view,
  username,
  userId,
  guest = false,
  updatesCount,
  downloadCount,
  showUploads = false,
  appUpdateAvailable = false,
  appUpdateVersion = null,
  storageScanning = false,
  updatesChecking = false,
  onViewChange,
  onLogout,
  onSignIn
}: AppNavProps): JSX.Element {
  const [accountOpen, setAccountOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [testEnvId, setTestEnvId] = useState<string | null>(null)
  const avatarRef = useRef<HTMLButtonElement>(null)
  const name = guest ? 'Not signed in' : displayName(username, userId)

  useEffect(() => {
    void window.api.testEnv.status().then((status) => setTestEnvId(status.active)).catch(() => undefined)
  }, [])

  useEffect(() => {
    void window.api.window.isFullScreen().then(setFullscreen)
    return window.api.window.onFullScreenChange(setFullscreen)
  }, [])

  return (
    <header className="top-bar">
      <div className="app-nav-links">
        <img className="app-nav-icon" src={appIcon} alt="" width={28} height={28} />
        {testEnvId ? (
          <button
            className="test-env-nav-badge"
            type="button"
            title={`Test env ${testEnvId}`}
            onClick={() => onViewChange('settings')}
          >
            Test env
          </button>
        ) : null}
        <button
          className={view === 'roster' ? 'nav-btn nav-btn-active' : 'nav-btn'}
          type="button"
          title="Roster"
          aria-label="Roster"
          onClick={() => onViewChange('roster')}
        >
          <span className="nav-btn-icon">
            <RosterIcon />
          </span>
          <span className="nav-btn-label">Roster</span>
        </button>
        <button
          className={view === 'updates' ? 'nav-btn nav-btn-active' : 'nav-btn'}
          type="button"
          title={
            updatesChecking
              ? updatesCount
                ? `Checking updates (${updatesCount})`
                : 'Checking updates'
              : updatesCount
                ? `Updates (${updatesCount})`
                : 'Updates'
          }
          aria-label={
            updatesChecking
              ? updatesCount
                ? `Updates (${updatesCount}), checking`
                : 'Updates, checking'
              : updatesCount
                ? `Updates (${updatesCount})`
                : 'Updates'
          }
          aria-busy={updatesChecking || undefined}
          onClick={() => onViewChange('updates')}
        >
          <span className="nav-btn-icon">
            <UpdatesIcon />
          </span>
          <span className="nav-btn-label">Updates</span>
          {updatesCount ? <span className="icon-btn-badge nav-btn-count">{updatesCount}</span> : null}
        </button>
        <button
          className={view === 'library' ? 'nav-btn nav-btn-active' : 'nav-btn'}
          type="button"
          title="Library"
          aria-label="Library"
          onClick={() => onViewChange('library')}
        >
          <span className="nav-btn-icon">
            <LibraryIcon />
          </span>
          <span className="nav-btn-label">Library</span>
        </button>
        <button
          className={view === 'followed' ? 'nav-btn nav-btn-active' : 'nav-btn'}
          type="button"
          title="Followed"
          aria-label="Followed"
          onClick={() => onViewChange('followed')}
        >
          <span className="nav-btn-icon">
            <FollowedIcon />
          </span>
          <span className="nav-btn-label">Followed</span>
        </button>
        <button
          className={`nav-btn${view === 'catalog' ? ' nav-btn-active' : ''}${guest ? ' nav-btn-locked' : ''}`}
          type="button"
          title={guest ? 'Catalog — sign in to F95zone to browse' : 'Catalog'}
          aria-label={guest ? 'Catalog, requires sign-in' : 'Catalog'}
          onClick={() => onViewChange('catalog')}
        >
          <span className="nav-btn-icon">
            <CatalogIcon />
          </span>
          <span className="nav-btn-label">Catalog</span>
          {guest ? (
            <span className="nav-btn-lock" aria-hidden="true">
              <LockIcon />
            </span>
          ) : null}
        </button>
      </div>
      <ToolbarSlot />
      <div className="app-nav-user">
        <button
          className={view === 'storage' ? 'ghost-btn icon-btn nav-btn-active' : 'ghost-btn icon-btn'}
          type="button"
          title={storageScanning ? 'Storage — scanning disk usage' : 'Storage'}
          aria-label={storageScanning ? 'Storage, scanning disk usage' : 'Storage'}
          aria-busy={storageScanning || undefined}
          onClick={() => onViewChange('storage')}
        >
          <StorageIcon />
          {storageScanning ? (
            <span className="icon-btn-badge icon-btn-badge-scan" aria-hidden="true">
              <RefreshIcon spinning />
            </span>
          ) : null}
        </button>
        <button
          className={view === 'downloads' ? 'ghost-btn icon-btn nav-btn-active' : 'ghost-btn icon-btn'}
          type="button"
          title="Downloads"
          aria-label={downloadCount ? `Downloads (${downloadCount})` : 'Downloads'}
          onClick={() => onViewChange('downloads')}
        >
          <DownloadIcon />
          {downloadCount ? <span className="icon-btn-badge">{downloadCount}</span> : null}
        </button>
        {showUploads ? (
          <button
            className={view === 'uploads' ? 'ghost-btn icon-btn nav-btn-active' : 'ghost-btn icon-btn'}
            type="button"
            title="Uploads"
            aria-label="Uploads"
            onClick={() => onViewChange('uploads')}
          >
            <UploadIcon />
          </button>
        ) : null}
        <button
          className={fullscreen ? 'ghost-btn icon-btn nav-btn-active' : 'ghost-btn icon-btn'}
          type="button"
          title={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          aria-pressed={fullscreen}
          onClick={() => {
            void window.api.window.toggleFullScreen().then(setFullscreen)
          }}
        >
          <FullscreenIcon active={fullscreen} />
        </button>
        <button
          className={view === 'settings' ? 'ghost-btn icon-btn nav-btn-active' : 'ghost-btn icon-btn'}
          type="button"
          title={
            appUpdateAvailable
              ? appUpdateVersion
                ? `Settings — version ${appUpdateVersion} is available`
                : 'Settings — update available'
              : 'Settings'
          }
          aria-label={
            appUpdateAvailable
              ? appUpdateVersion
                ? `Settings, update ${appUpdateVersion} available`
                : 'Settings, update available'
              : 'Settings'
          }
          onClick={() => onViewChange('settings')}
        >
          <SettingsIcon />
          {appUpdateAvailable ? (
            <span className="icon-btn-badge icon-btn-badge-update" aria-hidden="true">
              <svg viewBox="0 0 16 16">
                <path
                  fill="currentColor"
                  d="M8 1.4c.4 0 .75.35.75.75v7.1l2.2-2.2 1.05 1.05L8 12.1 3.99 8.1l1.06-1.05 2.2 2.2V2.15c0-.4.35-.75.75-.75M3.2 13.1h9.6v1.5H3.2z"
                />
              </svg>
            </span>
          ) : null}
        </button>
        <button
          ref={avatarRef}
          className={`user-avatar${guest ? ' is-guest' : ''}${accountOpen ? ' is-open' : ''}`}
          type="button"
          title={name}
          aria-label="Account"
          aria-haspopup="menu"
          aria-expanded={accountOpen}
          onClick={() => setAccountOpen((open) => !open)}
        >
          {guest ? '?' : avatarInitials(username, userId)}
        </button>
        {accountOpen && avatarRef.current ? (
          <MenuPopover
            anchor={avatarRef.current}
            header={name}
            items={[
              guest
                ? { id: 'signin', label: 'Sign in to F95zone', onClick: onSignIn }
                : { id: 'logout', label: 'Log out', onClick: onLogout }
            ]}
            onClose={() => setAccountOpen(false)}
          />
        ) : null}
      </div>
    </header>
  )
}
