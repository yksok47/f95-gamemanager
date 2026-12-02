import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import type {
  AppSettings,
  CatalogTag,
  CloudSaveAccount,
  CloudSaveGameSummary,
  CloudSaveKeepCount,
  CloudSaveSyncStatus,
  CloudUserDataSyncStatus,
  FavoriteTag,
  GameDetailsTab,
  HatedTag,
  TestEnvStatus
} from '@shared/types'
import {
  CATALOG_PAGE_SIZES,
  CLOUD_SAVE_KEEP_COUNTS,
  DEFAULT_SANDBOXIE_DIR,
  normalizeSandboxieBox,
  osKindFromNavigator
} from '@shared/types'
import { TAGS_PER_TIER_LIMIT, TAG_QUERY_LIMIT } from '@shared/types'
import { formatDateTime } from '@shared/updates'
import DownloadProvidersEditor from '../components/DownloadProvidersEditor'
import SelectMenu from '../components/SelectMenu'
import HatedTagsEditor from '../components/HatedTagsEditor'
import IgnoredThreadsPanel from '../components/IgnoredThreadsPanel'
import RankedTagsEditor from '../components/RankedTagsEditor'
import RequestLogPanel from '../components/RequestLogPanel'
import TestEnvPanel from '../components/TestEnvPanel'
import AppAboutPanel from '../components/AppAboutPanel'
import AppUpdatePanel from '../components/AppUpdatePanel'
import { confirm } from '../components/ConfirmDialog'
import { notifyCaught } from '../components/ErrorNotifications'
import { formatBytes } from '../lib/downloads'
import { useAppUpdate } from '../lib/app-update'
import { useSignedIn } from '../lib/auth-mode'
import SignInPrompt from '../components/SignInPrompt'

const IS_WINDOWS =
  typeof navigator !== 'undefined' &&
  osKindFromNavigator(navigator.platform, navigator.userAgent) === 'win'

const TAB_STORAGE_KEY = 'settings.activeTab'

const DETAILS_TAB_OPTIONS: Array<{ value: GameDetailsTab; label: string }> = [
  { value: 'overview', label: 'Overview' },
  { value: 'downloads', label: 'Downloads' },
  { value: 'files', label: 'Files' },
  { value: 'reviews', label: 'Reviews' },
  { value: 'posts', label: 'Posts' },
  { value: 'gallery', label: 'Gallery' },
  { value: 'about', label: 'About' },
  { value: 'changelog', label: 'Changelog' },
  { value: 'saves', label: 'Saves' },
  { value: 'userNotes', label: 'Notes' },
  { value: 'renpy', label: 'Renpy' }
]

type SettingsTab =
  | 'general'
  | 'games'
  | 'directories'
  | 'downloads'
  | 'p2p'
  | 'cloud'
  | 'tags'
  | 'hated'
  | 'ignored'
  | 'about'
  | 'requests'
  | 'testEnv'

type SettingsGroup = 'Preferences' | 'Content' | 'App'

type SettingsTabDef = {
  id: SettingsTab
  label: string
  group: SettingsGroup
  description?: string
}

const GROUP_ORDER: SettingsGroup[] = ['Preferences', 'Content', 'App']

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

function readStoredTab(): SettingsTab {
  try {
    return (window.localStorage.getItem(TAB_STORAGE_KEY) as SettingsTab | null) || 'general'
  } catch {
    return 'general'
  }
}

function storeTab(tab: SettingsTab): void {
  try {
    window.localStorage.setItem(TAB_STORAGE_KEY, tab)
  } catch {
    return
  }
}

type SettingsPageProps = {
  settings: AppSettings
  onSaveSettings: (next: Partial<AppSettings>) => Promise<void>
  onOpenThread: (threadId: number, title: string) => void
  onIgnoredChange?: (threadId: number, ignored: boolean) => void
  onSessionExpired: () => Promise<void>
}

export default function SettingsPage({
  settings,
  onSaveSettings,
  onOpenThread,
  onIgnoredChange,
  onSessionExpired
}: SettingsPageProps): JSX.Element {
  const favoriteTags = settings.favoriteTags
  const hatedTags = settings.hatedTags ?? []
  const [tab, setTab] = useState<SettingsTab>(readStoredTab)
  const signedIn = useSignedIn()
  const [tags, setTags] = useState<CatalogTag[]>([])
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [userDataPath, setUserDataPath] = useState('')
  const [uploadLimitDraft, setUploadLimitDraft] = useState(String(settings.p2pUploadLimitKBps || ''))
  const [catalogPageSizeDraft, setCatalogPageSizeDraft] = useState(settings.catalogPageSize)
  const [aboutReady, setAboutReady] = useState(false)
  const [testEnv, setTestEnv] = useState<TestEnvStatus | null>(null)
  const headerRef = useRef<HTMLElement>(null)
  const appUpdate = useAppUpdate()

  const tabs: SettingsTabDef[] = [
    {
      id: 'general',
      label: 'General',
      group: 'Preferences',
      description: 'App updates and catalog browsing.'
    },
    ...(IS_WINDOWS
      ? [
          {
            id: 'games' as const,
            label: 'Games',
            group: 'Preferences' as const,
            description: 'How installed games are started.'
          }
        ]
      : []),
    {
      id: 'directories',
      label: 'Directories',
      group: 'Preferences',
      description: 'Where downloads, installed games, and extra libraries live.'
    },
    {
      id: 'downloads',
      label: 'Downloads',
      group: 'Preferences',
      description: 'Preferred mirrors and what happens when a download finishes.'
    },
    {
      id: 'p2p',
      label: 'P2P',
      group: 'Preferences',
      description: 'Download from and seed to other app users.'
    },
    {
      id: 'cloud',
      label: 'Cloud',
      group: 'Preferences',
      description: 'Google Drive sync for game saves and user data.'
    },
    { id: 'tags', label: 'Favorite tags', group: 'Content' },
    { id: 'hated', label: 'Hated tags', group: 'Content' },
    { id: 'ignored', label: 'Ignored threads', group: 'Content' },
    { id: 'about', label: 'About', group: 'App' },
    { id: 'requests', label: 'Request log', group: 'App' },
    ...(testEnv?.available
      ? [{ id: 'testEnv' as const, label: 'Test environments', group: 'App' as const }]
      : [])
  ]

  const current = tabs.find((item) => item.id === tab) ?? tabs[0]
  const activeTab = current.id

  useEffect(() => {
    void window.api.settings.userDataPath().then(setUserDataPath).catch(() => undefined)
    void window.api.testEnv.status().then(setTestEnv).catch(() => undefined)
  }, [])

  useEffect(() => {
    setUploadLimitDraft(settings.p2pUploadLimitKBps > 0 ? String(settings.p2pUploadLimitKBps) : '')
  }, [settings.p2pUploadLimitKBps])

  useEffect(() => {
    setCatalogPageSizeDraft(settings.catalogPageSize)
  }, [settings.catalogPageSize])

  useEffect(() => {
    if (activeTab === 'about') setAboutReady(true)
  }, [activeTab])

  useEffect(() => {
    if (saveState !== 'saved') return
    const timer = window.setTimeout(() => setSaveState('idle'), 2400)
    return () => window.clearTimeout(timer)
  }, [saveState])

  useEffect(() => {
    let cancelled = false
    if (!signedIn) return

    async function load(): Promise<void> {
      setBusy(true)
      try {
        const filters = await window.api.catalog.filters()
        if (!cancelled) setTags(filters.tags)
      } catch (err) {
        if (!cancelled) notifyCaught(err, 'Could not load tags.')
      } finally {
        if (!cancelled) setBusy(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [signedIn])

  const favoriteIds = useMemo(() => new Set(favoriteTags.map((tag) => tag.id)), [favoriteTags])
  const hatedIds = useMemo(() => new Set(hatedTags.map((tag) => tag.id)), [hatedTags])

  async function persist(next: Partial<AppSettings>): Promise<void> {
    setSaving(true)
    setSaveState('saving')
    try {
      await onSaveSettings(next)
      setSaveState('saved')
    } catch (err) {
      setSaveState('error')
      notifyCaught(err, 'Could not save settings.')
    } finally {
      setSaving(false)
    }
  }

  function saveFavorites(next: FavoriteTag[]): void {
    void persist({
      favoriteTags: next,
      hatedTags: hatedTags.filter((tag) => !next.some((item) => item.id === tag.id))
    })
  }

  function saveHated(next: HatedTag[]): void {
    void persist({
      hatedTags: next,
      favoriteTags: favoriteTags.filter((tag) => !next.some((item) => item.id === tag.id))
    })
  }

  async function chooseFolder(key: 'downloadsDir' | 'libraryDir'): Promise<void> {
    const folder = await window.api.settings.pickFolder(settings[key])
    if (!folder) return
    await persist({ [key]: folder })
  }

  function selectTab(next: SettingsTab): void {
    setTab(next)
    storeTab(next)
    headerRef.current?.scrollIntoView({ block: 'nearest' })
  }

  function onNavKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const index = tabs.findIndex((item) => item.id === activeTab)
    let next = -1
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft')
      next = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    if (next < 0) return
    event.preventDefault()
    const target = tabs[next]
    selectTab(target.id)
    document.getElementById(`settings-tab-${target.id}`)?.focus()
  }

  const saveLabel =
    saveState === 'saving'
      ? 'Saving…'
      : saveState === 'saved'
        ? 'Saved'
        : saveState === 'error'
          ? 'Not saved'
          : ''

  return (
    <div className="settings-page">
      <header className="settings-header" ref={headerRef}>
        <h1>Settings</h1>
        <span
          className={`settings-save-state is-${saveState}`}
          role="status"
          aria-live="polite"
        >
          {saveLabel}
        </span>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <div
            className="settings-nav-list"
            role="tablist"
            aria-orientation="vertical"
            onKeyDown={onNavKeyDown}
          >
            {GROUP_ORDER.map((group) => {
              const items = tabs.filter((item) => item.group === group)
              if (!items.length) return null
              return (
                <div key={group} className="settings-nav-group" role="presentation">
                  <span className="settings-nav-group-label" aria-hidden="true">
                    {group}
                  </span>
                  {items.map((item) => (
                    <button
                      key={item.id}
                      id={`settings-tab-${item.id}`}
                      className={
                        item.id === activeTab
                          ? 'settings-nav-item is-active'
                          : 'settings-nav-item'
                      }
                      type="button"
                      role="tab"
                      aria-selected={item.id === activeTab}
                      aria-controls="settings-panel"
                      tabIndex={item.id === activeTab ? 0 : -1}
                      onClick={() => selectTab(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )
            })}
          </div>
        </nav>

        <section
          className="settings-panel"
          id="settings-panel"
          role="tabpanel"
          aria-labelledby={`settings-tab-${activeTab}`}
        >
          <header className="settings-panel-head">
            <h2>{current.label}</h2>
            {current.description ? <p className="muted">{current.description}</p> : null}
          </header>

          {activeTab === 'general' ? (
            <div className="settings-tab-body">
              <SettingsSection>
                <AppUpdatePanel status={appUpdate} />
              </SettingsSection>
              <SettingsSection title="Catalog">
                <SettingRow
                  label="Page size"
                  labelId="catalog-page-size-label"
                  description="How many titles to load at once when browsing the catalog."
                  control={
                    <span className="settings-value-pill" aria-hidden="true">
                      {catalogPageSizeDraft}
                    </span>
                  }
                >
                  <div className="settings-slider-control">
                    <input
                      className="settings-slider"
                      type="range"
                      min={0}
                      max={CATALOG_PAGE_SIZES.length - 1}
                      step={1}
                      value={Math.max(0, CATALOG_PAGE_SIZES.indexOf(catalogPageSizeDraft))}
                      disabled={saving}
                      aria-labelledby="catalog-page-size-label"
                      aria-valuemin={CATALOG_PAGE_SIZES[0]}
                      aria-valuemax={CATALOG_PAGE_SIZES[CATALOG_PAGE_SIZES.length - 1]}
                      aria-valuenow={catalogPageSizeDraft}
                      aria-valuetext={`${catalogPageSizeDraft} titles`}
                      onChange={(event) => {
                        const next = CATALOG_PAGE_SIZES[Number(event.target.value)]
                        if (next) setCatalogPageSizeDraft(next)
                      }}
                      onPointerUp={(event) => {
                        const next = CATALOG_PAGE_SIZES[Number(event.currentTarget.value)]
                        if (next && next !== settings.catalogPageSize) {
                          void persist({ catalogPageSize: next })
                        }
                      }}
                      onKeyUp={(event) => {
                        const next = CATALOG_PAGE_SIZES[Number(event.currentTarget.value)]
                        if (next && next !== settings.catalogPageSize) {
                          void persist({ catalogPageSize: next })
                        }
                      }}
                    />
                    <div className="settings-slider-scale" aria-hidden="true">
                      {CATALOG_PAGE_SIZES.map((size) => (
                        <span
                          key={size}
                          className={
                            size === catalogPageSizeDraft
                              ? 'settings-slider-mark is-active'
                              : 'settings-slider-mark'
                          }
                        >
                          {size}
                        </span>
                      ))}
                    </div>
                  </div>
                </SettingRow>
              </SettingsSection>
              <SettingsSection title="Game details">
                <SettingRow
                  label="Default tab"
                  description="The tab a game's details window opens on. Falls back to Overview when a game doesn't have that tab."
                  control={
                    <SelectMenu
                      value={settings.detailsDefaultTab}
                      options={DETAILS_TAB_OPTIONS}
                      disabled={saving}
                      ariaLabel="Default game details tab"
                      onChange={(next) => {
                        if (next !== settings.detailsDefaultTab) {
                          void persist({ detailsDefaultTab: next })
                        }
                      }}
                    />
                  }
                />
              </SettingsSection>
            </div>
          ) : null}

          {activeTab === 'games' ? (
            <SandboxiePanel settings={settings} saving={saving} persist={persist} />
          ) : null}

          {activeTab === 'directories' ? (
            <div className="settings-tab-body">
              <SettingsSection
                title="Default folders"
                description="New downloads and installs always go to these folders."
              >
                <SettingRow label="Downloads" description="Where new downloads are saved.">
                  <div className="settings-field-row">
                    <PathInput value={settings.downloadsDir} />
                    <button
                      className="ghost-btn"
                      type="button"
                      disabled={saving}
                      onClick={() => void chooseFolder('downloadsDir')}
                    >
                      Browse
                    </button>
                  </div>
                </SettingRow>
                <SettingRow label="Installed games" description="Where games are extracted on install.">
                  <div className="settings-field-row">
                    <PathInput value={settings.libraryDir} />
                    <button
                      className="ghost-btn"
                      type="button"
                      disabled={saving}
                      onClick={() => void chooseFolder('libraryDir')}
                    >
                      Browse
                    </button>
                  </div>
                </SettingRow>
              </SettingsSection>

              <SettingsSection
                title="External libraries"
                description="Additional folders of archives or installed games. They are not used as the destination for new downloads or installs. Import from Storage also scans Downloads and Installed games above for unidentified files."
              >
                <ExternalLibrariesField
                  title="Archive libraries"
                  hint="Extra folders of zip / 7z / rar files."
                  dirs={settings.extraArchiveDirs ?? []}
                  disabled={saving}
                  onAdd={async () => {
                    const folder = await window.api.settings.pickFolder(
                      settings.extraArchiveDirs?.[0] || settings.downloadsDir
                    )
                    if (!folder) return
                    if (folder === settings.downloadsDir) return
                    if ((settings.extraArchiveDirs ?? []).includes(folder)) return
                    await persist({
                      extraArchiveDirs: [...(settings.extraArchiveDirs ?? []), folder]
                    })
                  }}
                  onRemove={(dir) =>
                    void persist({
                      extraArchiveDirs: (settings.extraArchiveDirs ?? []).filter(
                        (item) => item !== dir
                      )
                    })
                  }
                />
                <ExternalLibrariesField
                  title="Installed game libraries"
                  hint="Extra folders of already extracted games."
                  dirs={settings.extraLibraryDirs ?? []}
                  disabled={saving}
                  onAdd={async () => {
                    const folder = await window.api.settings.pickFolder(
                      settings.extraLibraryDirs?.[0] || settings.libraryDir
                    )
                    if (!folder) return
                    if (folder === settings.libraryDir) return
                    if ((settings.extraLibraryDirs ?? []).includes(folder)) return
                    await persist({
                      extraLibraryDirs: [...(settings.extraLibraryDirs ?? []), folder]
                    })
                  }}
                  onRemove={(dir) =>
                    void persist({
                      extraLibraryDirs: (settings.extraLibraryDirs ?? []).filter(
                        (item) => item !== dir
                      )
                    })
                  }
                />
              </SettingsSection>

              <SettingsSection title="App data">
                <SettingRow
                  label="Location"
                  description="Follow list, settings, and P2P state for this install."
                >
                  <div className="settings-field-row">
                    <PathInput value={userDataPath} />
                    <button
                      className="ghost-btn"
                      type="button"
                      disabled={!userDataPath}
                      onClick={() => void window.api.settings.openUserData()}
                    >
                      Open
                    </button>
                  </div>
                </SettingRow>
              </SettingsSection>
            </div>
          ) : null}

          {activeTab === 'downloads' ? (
            <div className="settings-tab-body">
              <SettingsSection
                title="Download providers"
                description="When a post offers several mirrors, Download and Update use the highest provider on this list. The arrow next to the button picks a different host. Providers with a connector (One-click) start the file in the app instead of opening their site. Peer-to-peer appears as one more mirror when other app users have shared the exact file behind a link; move it up to prefer the swarm over file hosts."
              >
                <div className="setting-row is-plain">
                  <DownloadProvidersEditor
                    order={settings.downloadProviderOrder}
                    p2pEnabled={settings.p2pEnabled}
                    onChange={(next) => void persist({ downloadProviderOrder: next })}
                  />
                </div>
              </SettingsSection>

              <SettingsSection title="After download">
                <SwitchRow
                  checked={Boolean(settings.autoApproveDownloads)}
                  onChange={(checked) => void persist({ autoApproveDownloads: checked })}
                  label="Approve automatically"
                  description="Finished downloads skip the untrusted folder and are approved with the content type, OS, and version the catalog or the download link already knows. Files without complete tags still wait for review."
                />
                <SwitchRow
                  checked={Boolean(settings.autoInstallDownloads)}
                  onChange={(checked) => void persist({ autoInstallDownloads: checked })}
                  label="Install after approval"
                  description="Approved games are extracted right away and replace the older installed version. Ren'Py patches, uncensors, mods, and walkthroughs are applied to the newest installed version."
                />
              </SettingsSection>
            </div>
          ) : null}

          {activeTab === 'p2p' ? (
            <div className="settings-tab-body">
              <div className="p2p-safety-banner" role="alert">
                <strong>Warning:</strong> P2P is inherently untrusted. Anyone can share archives —
                including malware. Treat every download as dangerous until you have reviewed the
                file yourself. Downloads land in an <code>untrusted</code> folder first; only
                Approve moves them into your library.
              </div>
              <SettingsSection>
                <SwitchRow
                  checked={Boolean(settings.p2pEnabled)}
                  disabled={saving}
                  onChange={(checked) => void persist({ p2pEnabled: checked })}
                  label="Enable P2P"
                />
                <SettingRow
                  label="Upload speed limit"
                  labelId="p2p-upload-limit-label"
                  description="Caps seeding so P2P does not fill your uplink. Leave empty for unlimited."
                >
                  <div className="settings-field-row">
                    <div className="settings-input-group">
                      <input
                        className="folder-path"
                        type="number"
                        min={0}
                        step={64}
                        inputMode="numeric"
                        value={uploadLimitDraft}
                        disabled={saving}
                        placeholder="Unlimited"
                        aria-labelledby="p2p-upload-limit-label"
                        onChange={(event) => setUploadLimitDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur()
                        }}
                        onBlur={() => {
                          const parsed = Number(uploadLimitDraft)
                          const next =
                            Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0
                          setUploadLimitDraft(next > 0 ? String(next) : '')
                          if (next !== settings.p2pUploadLimitKBps)
                            void persist({ p2pUploadLimitKBps: next })
                        }}
                      />
                      <span className="settings-input-suffix">KB/s</span>
                    </div>
                    <button
                      className="ghost-btn"
                      type="button"
                      disabled={saving || settings.p2pUploadLimitKBps === 0}
                      onClick={() => {
                        setUploadLimitDraft('')
                        void persist({ p2pUploadLimitKBps: 0 })
                      }}
                    >
                      Unlimited
                    </button>
                  </div>
                </SettingRow>
              </SettingsSection>
            </div>
          ) : null}

          {activeTab === 'cloud' ? (
            <CloudSavesPanel
              settings={settings}
              saving={saving}
              persist={persist}
              onOpenThread={onOpenThread}
            />
          ) : null}

          {(activeTab === 'tags' || activeTab === 'hated') && !signedIn ? (
            <SignInPrompt title="The tag list comes from F95zone">
              Sign in to pick {activeTab === 'tags' ? 'favorite' : 'hated'} tags. Tags you already chose keep
              working in your library and roster.
            </SignInPrompt>
          ) : null}

          {activeTab === 'tags' && signedIn ? (
            <RankedTagsEditor
              selected={favoriteTags}
              catalogTags={tags}
              busy={busy}
              saving={saving}
              hint={`Click a group, then click tags to add them. ${TAGS_PER_TIER_LIMIT} tags per group. The catalog can only apply ${TAG_QUERY_LIMIT} includes at once, so the star keeps gold first, then silver.`}
              removeTitle="Remove from favorites"
              blockedIds={hatedIds}
              onChange={saveFavorites}
            />
          ) : null}

          {activeTab === 'hated' && signedIn ? (
            <HatedTagsEditor
              selected={hatedTags}
              catalogTags={tags}
              busy={busy}
              saving={saving}
              blockedIds={favoriteIds}
              onChange={saveHated}
            />
          ) : null}

          {activeTab === 'ignored' ? (
            signedIn ? (
              <IgnoredThreadsPanel onOpenThread={onOpenThread} onIgnoredChange={onIgnoredChange} />
            ) : (
              <SignInPrompt title="Ignored threads are stored on F95zone">
                Sign in to see and manage the threads you've ignored.
              </SignInPrompt>
            )
          ) : null}

          {aboutReady ? (
            <div hidden={activeTab !== 'about'}>
              <AppAboutPanel
                active={activeTab === 'about'}
                onOpenThread={onOpenThread}
                onSessionExpired={onSessionExpired}
              />
            </div>
          ) : null}

          {activeTab === 'requests' ? <RequestLogPanel /> : null}
          {activeTab === 'testEnv' && testEnv ? <TestEnvPanel status={testEnv} /> : null}
        </section>
      </div>
    </div>
  )
}

function SettingsSection({
  title,
  description,
  children
}: {
  title?: string
  description?: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <section className="settings-section">
      {title || description ? (
        <header className="settings-section-head">
          {title ? <h3>{title}</h3> : null}
          {description ? <p className="muted">{description}</p> : null}
        </header>
      ) : null}
      <div className="settings-section-body">{children}</div>
    </section>
  )
}

function SettingRow({
  label,
  labelId,
  description,
  control,
  children
}: {
  label: ReactNode
  labelId?: string
  description?: ReactNode
  control?: ReactNode
  children?: ReactNode
}): JSX.Element {
  return (
    <div className="setting-row">
      <div className="setting-row-info">
        <span className="setting-row-label" id={labelId}>
          {label}
        </span>
        {description ? <span className="setting-row-desc">{description}</span> : null}
      </div>
      {control ? <div className="setting-row-control">{control}</div> : null}
      {children ? <div className="setting-row-content">{children}</div> : null}
    </div>
  )
}

function SwitchRow({
  label,
  description,
  checked,
  disabled = false,
  onChange
}: {
  label: string
  description?: ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}): JSX.Element {
  const id = useId()
  const descriptionId = `${id}-description`
  return (
    <label
      className={disabled ? 'setting-row setting-row-switch is-disabled' : 'setting-row setting-row-switch'}
      htmlFor={id}
    >
      <span className="setting-row-info">
        <span className="setting-row-label">{label}</span>
        {description ? (
          <span className="setting-row-desc" id={descriptionId}>
            {description}
          </span>
        ) : null}
      </span>
      <span className="setting-row-control ui-switch">
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          aria-describedby={description ? descriptionId : undefined}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="ui-switch-track" aria-hidden="true">
          <span className="ui-switch-thumb" />
        </span>
      </span>
    </label>
  )
}

function PathInput({ value }: { value: string }): JSX.Element {
  return (
    <input
      className="folder-path settings-path"
      value={value}
      title={value}
      placeholder="Not set"
      spellCheck={false}
      readOnly
    />
  )
}

function SandboxiePanel({
  settings,
  saving,
  persist
}: {
  settings: AppSettings
  saving: boolean
  persist: (next: Partial<AppSettings>) => Promise<void>
}): JSX.Element {
  const [boxDraft, setBoxDraft] = useState(settings.sandboxieBox)

  useEffect(() => {
    setBoxDraft(settings.sandboxieBox)
  }, [settings.sandboxieBox])

  async function chooseDir(): Promise<void> {
    const folder = await window.api.settings.pickFolder(settings.sandboxieDir)
    if (!folder || folder === settings.sandboxieDir) return
    await persist({ sandboxieDir: folder })
  }

  return (
    <div className="settings-tab-body">
      <SettingsSection
        title="Sandboxie"
        description="Run installed games inside a Sandboxie sandbox instead of starting them directly. Files the game writes, including saves, land in the sandbox, so cloud saves and RPG Maker backups only see them after you recover them from Sandboxie. HTML games still open in the app."
      >
        <SwitchRow
          checked={Boolean(settings.sandboxieEnabled)}
          disabled={saving}
          onChange={(checked) => void persist({ sandboxieEnabled: checked })}
          label="Run games in Sandboxie"
        />
        <SettingRow label="Sandboxie folder" description="The folder that contains Start.exe.">
          <div className="settings-field-row">
            <PathInput value={settings.sandboxieDir} />
            <button
              className="ghost-btn"
              type="button"
              disabled={saving}
              onClick={() => void chooseDir()}
            >
              Browse
            </button>
            <button
              className="ghost-btn"
              type="button"
              disabled={saving || settings.sandboxieDir === DEFAULT_SANDBOXIE_DIR}
              onClick={() => void persist({ sandboxieDir: DEFAULT_SANDBOXIE_DIR })}
            >
              Use default
            </button>
          </div>
        </SettingRow>
        <SettingRow
          label="Sandbox name"
          labelId="sandboxie-box-label"
          description="Letters, digits, and underscores, as shown in Sandboxie. Leave empty for DefaultBox."
        >
          <div className="settings-field-row">
            <input
              className="folder-path settings-input-short"
              value={boxDraft}
              disabled={saving}
              placeholder="DefaultBox"
              spellCheck={false}
              aria-labelledby="sandboxie-box-label"
              onChange={(event) => setBoxDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
              onBlur={() => {
                const next = normalizeSandboxieBox(boxDraft)
                setBoxDraft(next)
                if (next !== settings.sandboxieBox) void persist({ sandboxieBox: next })
              }}
            />
          </div>
        </SettingRow>
      </SettingsSection>
    </div>
  )
}

function ExternalLibrariesField({
  title,
  hint,
  dirs,
  disabled,
  onAdd,
  onRemove
}: {
  title: string
  hint: string
  dirs: string[]
  disabled: boolean
  onAdd: () => Promise<void>
  onRemove: (dir: string) => void
}): JSX.Element {
  return (
    <SettingRow
      label={
        <>
          {title}
          {dirs.length ? <span className="settings-count">{dirs.length}</span> : null}
        </>
      }
      description={hint}
      control={
        <button className="ghost-btn" type="button" disabled={disabled} onClick={() => void onAdd()}>
          Add folder
        </button>
      }
    >
      {dirs.length ? (
        <ul className="external-library-list">
          {dirs.map((dir) => (
            <li key={dir} className="settings-field-row">
              <PathInput value={dir} />
              <button
                className="ghost-btn"
                type="button"
                disabled={disabled}
                onClick={() => onRemove(dir)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="settings-empty">No folders added yet.</p>
      )}
    </SettingRow>
  )
}

function keepCountLabel(count: CloudSaveKeepCount): string {
  return count === 0 ? 'Unlimited' : String(count)
}

function UserDataSyncPanel({
  enabled,
  signedIn,
  saving,
  persist
}: {
  enabled: boolean
  signedIn: boolean
  saving: boolean
  persist: (next: Partial<AppSettings>) => Promise<void>
}): JSX.Element {
  const [sync, setSync] = useState<CloudUserDataSyncStatus | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    void window.api.cloudUserData.status().then((next) => {
      if (!cancelled) setSync(next)
    })
    const stop = window.api.cloudUserData.onStatus((next) => {
      if (!cancelled) setSync(next)
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [])

  async function syncNow(): Promise<void> {
    setBusy(true)
    try {
      setSync(await window.api.cloudUserData.sync())
    } catch (err) {
      notifyCaught(err, 'Could not sync user data.')
    } finally {
      setBusy(false)
    }
  }

  const running = Boolean(sync?.running)
  const canSync = enabled && signedIn && !saving && !running && !busy
  const statusText =
    sync?.lastRunAt && !running
      ? sync.lastError
        ? `Last sync failed. ${sync.lastError}`
        : sync.pending
          ? 'Changes are waiting to upload.'
          : `Last synced${sync.lastRevision ? ` (revision ${sync.lastRevision})` : ''}.`
      : running
        ? 'Syncing user data…'
        : !signedIn
          ? 'Sign in with Google above to use user data sync.'
          : 'Not synced yet.'

  return (
    <SettingsSection title="User data sync">
      <SwitchRow
        checked={enabled}
        disabled={saving}
        onChange={(checked) => void persist({ cloudUserDataEnabled: checked })}
        label="Sync user data through Google Drive"
        description="Followed games, ratings, notes, playtime, and preferences sync through this app’s hidden Drive folder. Library folders, installs, and archives stay on this PC. Settings upload right away; playtime uploads about once a minute."
      />
      <SettingRow
        label="Sync now"
        description={
          <span className={sync?.lastError && !running ? 'settings-error-text' : undefined}>
            {statusText}
          </span>
        }
        control={
          <button className="ghost-btn" type="button" disabled={!canSync} onClick={() => void syncNow()}>
            {running || busy ? 'Syncing…' : 'Sync now'}
          </button>
        }
      />
    </SettingsSection>
  )
}

function CloudSavesPanel({
  settings,
  saving,
  persist,
  onOpenThread
}: {
  settings: AppSettings
  saving: boolean
  persist: (next: Partial<AppSettings>) => Promise<void>
  onOpenThread: (threadId: number, title: string) => void
}): JSX.Element {
  const enabled = Boolean(settings.cloudSavesEnabled)
  const [account, setAccount] = useState<CloudSaveAccount>({ signedIn: false, email: null })
  const [sync, setSync] = useState<CloudSaveSyncStatus | null>(null)
  const [authBusy, setAuthBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [games, setGames] = useState<CloudSaveGameSummary[] | null>(null)
  const [inventoryBusy, setInventoryBusy] = useState(false)
  const [inventoryOpen, setInventoryOpen] = useState(false)
  const [actingId, setActingId] = useState<number | 'all' | null>(null)
  const [filter, setFilter] = useState('')
  const inventoryOpenRef = useRef(false)
  inventoryOpenRef.current = inventoryOpen

  async function loadInventory(): Promise<void> {
    setInventoryBusy(true)
    try {
      setGames(await window.api.cloudSaves.inventory())
    } catch (err) {
      notifyCaught(err, 'Could not list cloud saves.')
      setGames([])
    } finally {
      setInventoryBusy(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    void window.api.cloudSaves.account().then((next) => {
      if (!cancelled) setAccount(next)
    })
    void window.api.cloudSaves.status().then((next) => {
      if (!cancelled) setSync(next)
    })
    const stopAccount = window.api.cloudSaves.onAccount((next) => setAccount(next))
    const stopStatus = window.api.cloudSaves.onStatus((next) => setSync(next))
    const stopInventory = window.api.cloudSaves.onInventory(() => {
      if (!cancelled && inventoryOpenRef.current) void loadInventory()
    })
    return () => {
      cancelled = true
      stopAccount()
      stopStatus()
      stopInventory()
    }
  }, [])

  const syncing = Boolean(sync?.running && sync.phase === 'syncing')
  const signingIn = Boolean(sync?.phase === 'signing-in' || authBusy)
  const canSync = enabled && account.signedIn && !saving && !syncing && !signingIn
  const wasSyncing = useRef(false)
  if (syncing) wasSyncing.current = true

  useEffect(() => {
    if (!account.signedIn) {
      setGames(null)
      return
    }
    if (inventoryOpen) void loadInventory()
  }, [account.signedIn, inventoryOpen])

  useEffect(() => {
    if (syncing) return
    if (wasSyncing.current && account.signedIn && inventoryOpen) {
      wasSyncing.current = false
      void loadInventory()
    }
  }, [syncing, account.signedIn, inventoryOpen, sync?.lastRunAt])

  async function signIn(openBrowser = true): Promise<void> {
    setAuthBusy(true)
    setCopied(false)
    try {
      setAccount(await window.api.cloudSaves.signIn(openBrowser))
    } catch (err) {
      notifyCaught(err, 'Could not sign in to Google Drive.')
    } finally {
      setAuthBusy(false)
    }
  }

  async function waitForSignInUrl(): Promise<string> {
    for (let i = 0; i < 50; i++) {
      const next = await window.api.cloudSaves.status()
      if (next.signInUrl) return next.signInUrl
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error('The sign-in link was not ready yet.')
  }

  async function copySignInLink(): Promise<void> {
    try {
      let url = sync?.signInUrl
      if (!url) {
        void signIn(false)
        url = await waitForSignInUrl()
      }
      try {
        await navigator.clipboard.writeText(url)
      } catch {
        const input = document.createElement('textarea')
        input.value = url
        document.body.appendChild(input)
        input.select()
        document.execCommand('copy')
        input.remove()
      }
      setCopied(true)
    } catch (err) {
      notifyCaught(err, 'Could not copy the Google sign-in link.')
    }
  }

  async function signOut(): Promise<void> {
    setAuthBusy(true)
    try {
      setAccount(await window.api.cloudSaves.signOut())
      setGames(null)
    } catch (err) {
      notifyCaught(err, 'Could not sign out of Google Drive.')
    } finally {
      setAuthBusy(false)
    }
  }

  async function syncAll(): Promise<void> {
    try {
      setSync(await window.api.cloudSaves.syncAll())
    } catch (err) {
      notifyCaught(err, 'Could not sync cloud saves.')
    }
  }

  async function stopSync(): Promise<void> {
    try {
      setSync(await window.api.cloudSaves.cancel())
    } catch (err) {
      notifyCaught(err, 'Could not stop cloud sync.')
    }
  }

  async function resyncGame(threadId: number): Promise<void> {
    setActingId(threadId)
    try {
      setSync(await window.api.cloudSaves.syncThread(threadId))
      await loadInventory()
    } catch (err) {
      notifyCaught(err, 'Could not resync that game.')
    } finally {
      setActingId(null)
    }
  }

  async function removeGame(game: CloudSaveGameSummary): Promise<void> {
    if (
      !(await confirm({
        title: 'Remove cloud saves',
        message: `Delete ${game.saveCount} cloud ${game.saveCount === 1 ? 'save' : 'saves'} for ${game.title} from Google Drive? Local files stay on disk.`,
        confirmLabel: 'Remove from cloud',
        danger: true
      }))
    ) {
      return
    }
    setActingId(game.threadId)
    try {
      await window.api.cloudSaves.deleteGame(game.threadId)
      await loadInventory()
    } catch (err) {
      notifyCaught(err, 'Could not remove those cloud saves.')
    } finally {
      setActingId(null)
    }
  }

  async function removeAll(): Promise<void> {
    if (
      !(await confirm({
        title: 'Remove all cloud saves',
        message: 'Delete every game’s saves from Google Drive? Local files stay on disk. This cannot be undone.',
        confirmLabel: 'Remove all',
        danger: true
      }))
    ) {
      return
    }
    setActingId('all')
    try {
      await window.api.cloudSaves.deleteAll()
      await loadInventory()
    } catch (err) {
      notifyCaught(err, 'Could not remove cloud saves.')
    } finally {
      setActingId(null)
    }
  }

  const query = filter.trim().toLowerCase()
  const visibleGames = (games ?? []).filter((game) => {
    if (!query) return true
    return game.title.toLowerCase().includes(query) || String(game.threadId).includes(query)
  })
  const totalSaves = (games ?? []).reduce((sum, game) => sum + game.saveCount, 0)
  const totalBytes = (games ?? []).reduce((sum, game) => sum + game.bytes, 0)
  const inventoryLocked = syncing || signingIn || actingId != null

  return (
    <div className="settings-tab-body">
      <SettingsSection
        title="Google account"
        description="Saves and optional user data are stored in this app’s hidden Drive app-data folder. They will not show up in your normal Drive files."
      >
        <SettingRow
          label={account.signedIn ? account.email || 'Google Drive' : 'Not signed in'}
          description={
            account.signedIn
              ? 'Signed in to Google Drive.'
              : 'Sign in to use cloud saves and user data sync.'
          }
          control={
            account.signedIn ? (
              <button
                className="ghost-btn"
                type="button"
                disabled={signingIn || syncing}
                onClick={() => void signOut()}
              >
                Sign out
              </button>
            ) : (
              <div className="settings-actions">
                <button
                  className="ghost-btn"
                  type="button"
                  onClick={() => void copySignInLink()}
                >
                  {copied ? 'Copied' : 'Copy sign-in link'}
                </button>
                <button
                  className="primary-btn"
                  type="button"
                  disabled={signingIn}
                  onClick={() => void signIn(true)}
                >
                  {signingIn ? 'Waiting for Google…' : 'Sign in with Google'}
                </button>
              </div>
            )
          }
        >
          {signingIn && sync?.signInUrl ? (
            <div className="settings-stack">
              <p className="settings-note">
                Paste this original Google URL into the browser you want. Do not copy the address
                after Google redirects — that page is tied to the first browser and will 400 in
                another.
              </p>
              <input
                className="folder-path"
                value={sync.signInUrl}
                readOnly
                onFocus={(event) => event.currentTarget.select()}
              />
            </div>
          ) : null}
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Cloud saves">
        <SwitchRow
          checked={enabled}
          disabled={saving}
          onChange={(checked) => void persist({ cloudSavesEnabled: checked })}
          label="Sync game saves through Google Drive"
          description="Saves upload after you close a game. You can also sync every known game below."
        />
        <SettingRow
          label="Last slot saves per game"
          labelId="cloud-keep-count-label"
          description="Only the newest numbered saves are kept in Drive. Persistent / config files are always included."
        >
          <div
            className="settings-segmented"
            role="radiogroup"
            aria-labelledby="cloud-keep-count-label"
          >
            {CLOUD_SAVE_KEEP_COUNTS.map((count) => (
              <button
                key={count}
                className={
                  settings.cloudSaveKeepCount === count
                    ? 'settings-segment is-active'
                    : 'settings-segment'
                }
                type="button"
                role="radio"
                aria-checked={settings.cloudSaveKeepCount === count}
                disabled={saving}
                onClick={() => {
                  if (count !== settings.cloudSaveKeepCount)
                    void persist({ cloudSaveKeepCount: count })
                }}
              >
                {keepCountLabel(count)}
              </button>
            ))}
          </div>
        </SettingRow>
        <SwitchRow
          checked={settings.cloudSaveIncludeAutoQuick !== false}
          disabled={saving}
          onChange={(checked) => void persist({ cloudSaveIncludeAutoQuick: checked })}
          label="Include auto and quick saves"
          description="Auto and quick saves ignore the slot limit above. Turn this off to sync only numbered slots plus persistent data."
        />
        <SettingRow
          label="Sync all games"
          description={
            sync?.running && sync.phase === 'syncing'
              ? sync.currentTitle
                ? `Syncing ${sync.currentTitle} (${sync.gamesDone}/${sync.gamesTotal})`
                : `Syncing ${sync.gamesDone}/${sync.gamesTotal} games`
              : sync?.lastRunAt && !sync.running
                ? sync.cancelled
                  ? 'Last sync was stopped.'
                  : `Last sync: ${sync.uploaded} uploaded, ${sync.downloaded} downloaded${sync.lastError ? `. ${sync.lastError}` : '.'}`
                : 'Uploads and downloads for every identified save folder and RPG Maker backup.'
          }
          control={
            syncing ? (
              <button className="stop-btn" type="button" onClick={() => void stopSync()}>
                {sync?.cancelled ? 'Stopping…' : 'Stop'}
              </button>
            ) : (
              <button
                className="ghost-btn"
                type="button"
                disabled={!canSync}
                onClick={() => void syncAll()}
              >
                Sync now
              </button>
            )
          }
        />
      </SettingsSection>

      <UserDataSyncPanel
        enabled={Boolean(settings.cloudUserDataEnabled)}
        signedIn={account.signedIn}
        saving={saving}
        persist={persist}
      />

      {account.signedIn ? (
        <SettingsSection title="Saves in the cloud">
          <SettingRow
            label={
              inventoryOpen && games && games.length
                ? `${games.length} ${games.length === 1 ? 'game' : 'games'} · ${totalSaves} ${totalSaves === 1 ? 'save' : 'saves'} · ${formatBytes(totalBytes)}`
                : 'Games with files in Drive'
            }
            description="Hidden until you show the list so Drive is not scanned when you open Settings."
            control={
              <button
                className="ghost-btn"
                type="button"
                aria-expanded={inventoryOpen}
                onClick={() => setInventoryOpen((current) => !current)}
              >
                {inventoryOpen ? 'Hide list' : 'Show list'}
              </button>
            }
          >
            {inventoryOpen ? (
              <div className="settings-stack">
                <div className="settings-field-row">
                  <input
                    className="folder-path"
                    type="search"
                    value={filter}
                    placeholder="Filter by game"
                    disabled={!games?.length}
                    onChange={(event) => setFilter(event.target.value)}
                  />
                  <button
                    className="ghost-btn"
                    type="button"
                    disabled={inventoryLocked || inventoryBusy}
                    onClick={() => void loadInventory()}
                  >
                    {inventoryBusy ? 'Reading…' : 'Refresh'}
                  </button>
                  {games && games.length ? (
                    <button
                      className="stop-btn"
                      type="button"
                      disabled={inventoryLocked}
                      onClick={() => void removeAll()}
                    >
                      Remove all
                    </button>
                  ) : null}
                </div>
                {inventoryBusy && !games ? (
                  <p className="settings-empty">Reading Google Drive…</p>
                ) : visibleGames.length ? (
                  <ul className="cloud-inventory-list">
                    {visibleGames.map((game) => {
                      const when = formatDateTime(game.updatedAt)
                      const busyRow = inventoryLocked || actingId === game.threadId
                      return (
                        <li key={game.threadId} className="cloud-inventory-row">
                          <button
                            className="cloud-inventory-main"
                            type="button"
                            onClick={() => onOpenThread(game.threadId, game.title)}
                          >
                            <strong>{game.title}</strong>
                            <span className="muted">
                              {game.saveCount} {game.saveCount === 1 ? 'save' : 'saves'} ·{' '}
                              {formatBytes(game.bytes)}
                              {when ? ` · ${when}` : ''}
                            </span>
                          </button>
                          <div className="cloud-inventory-actions">
                            <button
                              className="ghost-btn"
                              type="button"
                              disabled={busyRow || !enabled}
                              title={enabled ? 'Sync this game' : 'Turn on cloud saves to resync'}
                              onClick={() => void resyncGame(game.threadId)}
                            >
                              {actingId === game.threadId && syncing ? 'Syncing…' : 'Resync'}
                            </button>
                            <button
                              className="stop-btn"
                              type="button"
                              disabled={busyRow}
                              onClick={() => void removeGame(game)}
                            >
                              Remove
                            </button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p className="settings-empty">
                    {inventoryBusy
                      ? 'Reading Google Drive…'
                      : filter.trim()
                        ? 'No cloud games match that filter.'
                        : 'No saves in Google Drive yet.'}
                  </p>
                )}
              </div>
            ) : null}
          </SettingRow>
        </SettingsSection>
      ) : null}
    </div>
  )
}
