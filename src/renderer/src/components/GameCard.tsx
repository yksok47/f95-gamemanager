import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { GAME_RARITIES } from "@shared/types";
import type {
  CatalogGame,
  CatalogPrefix,
  FavoriteTag,
  GameRarity,
  HatedTag,
  Subscription,
  VersionPlayStat,
} from "@shared/types";
import { engineFromTitle, normalizeEngine } from "@shared/engines";
import { engineFromPrefixIds, gameStatusFlags } from "@shared/prefixes";
import {
  catalogTimestamp,
  formatDateTime,
  formatRelativeTime,
  gameUpdateState,
  latestKnownVersion,
} from "@shared/updates";
import EngineBadge from "./EngineBadge";
import { EyeClosedIcon, EyeOpenIcon, EyeSlashIcon } from "./FollowButton";
import { confirm } from "./ConfirmDialog";
import { notifyCaught } from "./ErrorNotifications";
import { useCardActions } from "../lib/card-actions";
import { useSignedIn } from "../lib/auth-mode";
import { favoriteTagsOnGame, hatedTagsOnGame } from "../lib/favorites";
import { useGameDownloadProgress } from "../lib/download-progress";
import { saneLikeCount, saneViewCount } from "@shared/counts";
import { formatCount, formatRating, ratingClass } from "../lib/format";
import type { GameLibraryStatus } from "../lib/library";
import LibraryPresenceIcons from "./LibraryPresenceIcons";
import { MenuPopover, type MenuItem } from "./MenuPopover";

type GameCardProps = {
  game: Pick<
    CatalogGame,
    | "threadId"
    | "title"
    | "creator"
    | "version"
    | "coverUrl"
    | "rating"
    | "likes"
    | "views"
    | "prefixes"
    | "screens"
    | "timestamp"
  > & {
    updatedAt?: string;
    source?: Subscription["source"];
    rarity?: GameRarity;
    tags?: number[];
    engine?: string;
    lastPlayedVersion?: string;
    lastPlayedAt?: number;
    playtimeMs?: number;
    playedVersions?: VersionPlayStat[];
    checkedAt?: number;
  };
  subscribed: boolean;
  favoriteTags?: FavoriteTag[];
  hatedTags?: HatedTag[];
  onToggle: () => void;
  onOpen?: () => void;
  onPlay?: () => void | Promise<void>;
  onStop?: () => void | Promise<void>;
  library?: GameLibraryStatus;
  playing?: boolean;
  prefixCatalog?: CatalogPrefix[];
  /** Bump on page/reload so failed covers retry even when coverUrl is unchanged. */
  coverRetryKey?: string | number;
  /** Force cover fetch so incoming page-turn cards are painted before they slide in. */
  coverEager?: boolean;
  onMarkPlayed?: () => void | Promise<void>;
  onIgnoreUpdate?: () => void | Promise<void>;
  inRoster?: boolean;
  onToggleRoster?: () => void | Promise<void>;
  archived?: boolean;
};

type CardTask =
  | "install"
  | "update"
  | "uninstall"
  | "remove"
  | "ignore"
  | "download";

function cardEngine(
  game: GameCardProps["game"],
  library: GameLibraryStatus | undefined,
  prefixCatalog: CatalogPrefix[] | undefined,
): string {
  return (
    normalizeEngine(game.engine) ||
    engineFromPrefixIds(game.prefixes, prefixCatalog) ||
    engineFromTitle(game.title) ||
    normalizeEngine(library?.engine || "") ||
    ""
  );
}

function GameCard({
  game,
  subscribed,
  favoriteTags = [],
  hatedTags = [],
  onToggle,
  onOpen,
  onPlay,
  onStop,
  library,
  playing = false,
  prefixCatalog,
  coverRetryKey,
  coverEager = false,
  onMarkPlayed,
  onIgnoreUpdate,
  inRoster = false,
  onToggleRoster,
  archived = false,
}: GameCardProps): JSX.Element {
  const [broken, setBroken] = useState(!game.coverUrl);
  const [loadNonce, setLoadNonce] = useState(0);
  const [updateAction, setUpdateAction] = useState<
    "played" | "ignore" | "roster" | null
  >(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const [rarityAnchor, setRarityAnchor] = useState<HTMLElement | null>(null);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [cardTask, setCardTask] = useState<CardTask | null>(null);
  const cardActions = useCardActions();
  const signedIn = useSignedIn();
  const coverRef = useRef<HTMLDivElement>(null);
  const tagsRef = useRef<HTMLDivElement>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const previewing = useRef(false);
  const coverRetrySeen = useRef(false);
  const coverErrorTries = useRef(0);
  const rarity = game.rarity ?? "regular";
  const shownFavorites = favoriteTagsOnGame(game.tags, favoriteTags);
  const shownHated = hatedTagsOnGame(game.tags, hatedTags);
  const download = useGameDownloadProgress(game.threadId);
  const coverProgress =
    library?.uninstalling
      ? { percent: null, action: "Uninstalling" as const }
      : library?.installPercent != null
        ? { percent: library.installPercent, action: "Installing" as const }
        : download
          ? { percent: download.percent, action: "Downloading" as const }
          : null;
  const engine = cardEngine(game, library, prefixCatalog);
  const likes = saneLikeCount(game.likes);
  const views = saneViewCount(game.views);
  const previews = useMemo(() => {
    const seen = new Set<string>();
    const urls: string[] = [];
    for (const url of game.screens ?? []) {
      if (!url || url === game.coverUrl || seen.has(url)) continue;
      seen.add(url);
      urls.push(url);
    }
    return urls;
  }, [game.screens, game.coverUrl]);
  const updates = gameUpdateState({
    latestVersion: latestKnownVersion(game.version, game.playedVersions),
    installedVersion: library?.installedVersion,
    lastPlayedVersion: game.lastPlayedVersion,
    playedVersions: game.playedVersions,
  });
  const status = gameStatusFlags(game.prefixes, prefixCatalog);
  const installed = Boolean(library?.isInstalled);
  const pendingId = library?.pendingInstallId ?? null;
  const pendingVersion = library?.pendingInstallVersion || game.version || "";
  const libraryBusy =
    library?.installPercent != null || Boolean(library?.uninstalling);
  const canInstall = !installed && Boolean(pendingId);
  const canUpdate = installed && updates.updateAvailable && Boolean(pendingId);
  const canOpenDownloads = Boolean(onOpen && cardActions.showDetailsTab);
  const canFetch =
    signedIn &&
    !download &&
    Boolean(cardActions.downloadLatest || canOpenDownloads);
  const canDownloadUpdate =
    installed && updates.updateAvailable && !pendingId && canFetch;
  const canDownloadNew =
    !installed && !pendingId && !library?.hasArchive && canFetch;
  const diskIds = library?.diskFileIds ?? [];
  const showPlay = installed && Boolean(onPlay || playing);
  const pillKind: "install" | "update" | "fetch-update" | "fetch" | null =
    canInstall
      ? "install"
      : canUpdate
        ? "update"
        : canDownloadUpdate
          ? "fetch-update"
          : canDownloadNew
            ? "fetch"
            : null;
  const setRarity =
    subscribed && cardActions.setRarity ? cardActions.setRarity : undefined;

  useEffect(() => {
    coverErrorTries.current = 0;
    setBroken(!game.coverUrl);
  }, [game.coverUrl]);

  useEffect(() => {
    if (coverRetryKey === undefined) return;
    // Initial mount already loads the image; only retry when the key changes later
    // (catalog page turn / refresh) while this card instance is reused.
    if (!coverRetrySeen.current) {
      coverRetrySeen.current = true;
      return;
    }
    coverErrorTries.current = 0;
    setBroken(!game.coverUrl);
    setLoadNonce((n) => n + 1);
  }, [coverRetryKey, game.coverUrl]);

  useEffect(() => {
    if (playing) setStarting(false);
  }, [playing]);

  async function runUpdateAction(
    kind: "played" | "ignore" | "roster",
    action: (() => void | Promise<void>) | undefined,
  ): Promise<void> {
    if (!action || updateAction) return;
    setUpdateAction(kind);
    try {
      await Promise.resolve(action());
    } finally {
      setUpdateAction(null);
    }
  }

  async function runCardTask(
    kind: CardTask,
    task: () => Promise<void>,
    failure: string,
  ): Promise<void> {
    if (cardTask) return;
    setCardTask(kind);
    try {
      await task();
    } catch (err) {
      notifyCaught(err, failure);
    } finally {
      setCardTask(null);
    }
  }

  function installPending(): void {
    if (!pendingId) return;
    void runCardTask(
      "install",
      async () => {
        await window.api.library.install(pendingId, engine || undefined);
      },
      "Could not install that archive.",
    );
  }

  function updateToPending(): void {
    if (!pendingId) return;
    const previousId = library?.latestInstalledId;
    void runCardTask(
      "update",
      async () => {
        await window.api.library.install(pendingId, engine || undefined);
        if (!previousId || previousId === pendingId || playing) return;
        try {
          await window.api.library.uninstall(previousId);
        } catch (err) {
          notifyCaught(
            err,
            "Updated, but the previous version could not be removed.",
          );
        }
      },
      "Could not install the update.",
    );
  }

  function openDownloads(): void {
    onOpen?.();
    cardActions.showDetailsTab?.(game.threadId, "downloads");
  }

  function downloadNow(): void {
    const downloadLatest = cardActions.downloadLatest;
    if (!downloadLatest) {
      openDownloads();
      return;
    }
    void runCardTask(
      "download",
      async () => {
        const started = await downloadLatest({
          threadId: game.threadId,
          title: game.title,
          version: game.version || "",
          engine: engine || undefined,
          creator: game.creator,
          coverUrl: game.coverUrl,
          rating: game.rating,
          likes: game.likes,
          views: game.views,
          prefixes: game.prefixes,
          tags: game.tags,
          timestamp: game.timestamp,
          updatedAt: game.updatedAt,
          screens: game.screens,
        });
        if (!started) openDownloads();
      },
      "Could not start that download.",
    );
  }

  async function removeFromDisk(): Promise<void> {
    if (!diskIds.length) return;
    const ok = await confirm({
      title: "Remove from disk",
      message:
        diskIds.length > 1
          ? `Delete all ${diskIds.length} downloaded versions of ${game.title}, both the archives and the installed folders? This cannot be undone.`
          : `Delete ${game.title} from disk, both the archive and the installed folder? This cannot be undone.`,
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    await runCardTask(
      "remove",
      async () => {
        for (const id of diskIds) await window.api.library.removeVersion(id);
      },
      "Could not remove that game from disk.",
    );
  }

  async function uninstallAll(): Promise<void> {
    const ids = library?.installedIds ?? [];
    if (!ids.length) return;
    const ok = await confirm({
      title: "Uninstall game",
      message:
        ids.length > 1
          ? `Uninstall all ${ids.length} installed versions of ${game.title}? The extracted folders will be deleted; downloaded archives are kept.`
          : `Uninstall ${game.title}? The extracted folder will be deleted; downloaded archives are kept.`,
      confirmLabel: "Uninstall",
      danger: true,
    });
    if (!ok) return;
    await runCardTask(
      "uninstall",
      async () => {
        for (const id of ids) await window.api.library.uninstall(id);
      },
      "Could not uninstall that game.",
    );
  }

  async function ignoreGame(): Promise<void> {
    const setIgnored = cardActions.setIgnored;
    if (!setIgnored) return;
    const ok = await confirm({
      title: "Ignore game",
      message: `Ignore ${game.title} on F95zone? It will be hidden from your lists. You can unignore it in Settings.`,
      confirmLabel: "Ignore",
      danger: true,
    });
    if (!ok) return;
    await runCardTask(
      "ignore",
      () => setIgnored(game.threadId, true),
      "Could not ignore this game.",
    );
  }

  const moreItems: MenuItem[] = [];
  if (onToggleRoster) {
    moreItems.push({
      id: "roster",
      label: inRoster ? "Remove from roster" : "Add to roster",
      icon: <RosterIcon inRoster={inRoster} />,
      disabled: updateAction !== null,
      onClick: () => void runUpdateAction("roster", onToggleRoster),
    });
  }
  if (canInstall) {
    moreItems.push({
      id: "install",
      label: pendingVersion ? `Install ${pendingVersion}` : "Install",
      icon: <InstallGlyph />,
      disabled: libraryBusy || cardTask !== null,
      onClick: installPending,
    });
  }
  if (canUpdate) {
    moreItems.push({
      id: "update",
      label: pendingVersion ? `Update to ${pendingVersion}` : "Install update",
      icon: <UpdateGlyph />,
      disabled: libraryBusy || cardTask !== null,
      onClick: updateToPending,
    });
  }
  if (canDownloadUpdate || canDownloadNew) {
    moreItems.push({
      id: "download",
      label: canDownloadUpdate
        ? game.version
          ? `Download update ${game.version}`
          : "Download update"
        : game.version
          ? `Download ${game.version}`
          : "Download",
      icon: <DownloadGlyph />,
      disabled: cardTask !== null,
      onClick: downloadNow,
    });
  }
  if (canOpenDownloads) {
    moreItems.push({
      id: "downloads",
      label: "Choose download…",
      icon: <ListGlyph />,
      onClick: openDownloads,
    });
  }
  if (installed && library?.installedIds.length) {
    moreItems.push({
      id: "uninstall",
      label: "Uninstall",
      icon: <UninstallGlyph />,
      danger: true,
      disabled: playing || libraryBusy || cardTask !== null,
      title: playing ? "Stop the game before uninstalling" : undefined,
      onClick: () => void uninstallAll(),
    });
  }
  if (diskIds.length) {
    moreItems.push({
      id: "remove",
      label: "Remove from disk",
      hint: installed && library?.hasArchive ? "game + archive" : undefined,
      icon: <RemoveGlyph />,
      danger: true,
      disabled: playing || libraryBusy || cardTask !== null,
      title: playing
        ? "Stop the game before removing it"
        : "Delete the downloaded archives and installed folders",
      onClick: () => void removeFromDisk(),
    });
  }
  if (signedIn && cardActions.setIgnored) {
    moreItems.push({
      id: "ignore",
      label: "Ignore game",
      icon: <IgnoreGlyph />,
      danger: true,
      disabled: cardTask !== null,
      onClick: () => void ignoreGame(),
    });
  }

  const coverSrc =
    game.coverUrl && loadNonce > 0
      ? `${game.coverUrl}${game.coverUrl.includes("?") ? "&" : "?"}_gm_retry=${loadNonce}`
      : game.coverUrl;

  function previewFromX(clientX: number): number {
    const rect = coverRef.current?.getBoundingClientRect();
    if (!rect || !previews.length) return 0;
    const t = (clientX - rect.left) / Math.max(rect.width, 1);
    return Math.min(
      previews.length - 1,
      Math.max(0, Math.floor(t * previews.length)),
    );
  }

  function scrollTagsToPointer(
    clientX: number | null,
    card?: HTMLElement,
  ): void {
    const tags = tagsRef.current;
    if (!tags) return;
    const track = tags.firstElementChild as HTMLElement | null;
    if (!track) return;
    const overflow = Math.max(0, track.scrollWidth - tags.clientWidth);
    if (clientX == null || overflow <= 0 || !card) {
      tags.style.setProperty("--tags-x", "0px");
      return;
    }
    const rect = card.getBoundingClientRect();
    const pad = Math.max(40, rect.width * 0.2);
    const span = Math.max(rect.width - pad * 2, 1);
    const t = Math.min(1, Math.max(0, (clientX - rect.left - pad) / span));
    tags.style.setProperty("--tags-x", `${-t * overflow}px`);
  }

  function onPointerDown(event: PointerEvent<HTMLElement>): void {
    if (event.button === 0) {
      pressStart.current = { x: event.clientX, y: event.clientY };
    }
    if (event.button !== 2 || !previews.length) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    previewing.current = true;
    setPreviewIndex(previewFromX(event.clientX));
  }

  function onPointerMove(event: PointerEvent<HTMLElement>): void {
    scrollTagsToPointer(event.clientX, event.currentTarget);
    if (!previewing.current || !previews.length) return;
    event.preventDefault();
    setPreviewIndex(previewFromX(event.clientX));
  }

  function onPointerLeave(): void {
    scrollTagsToPointer(null);
  }

  function endPreview(event: PointerEvent<HTMLElement>): void {
    if (!previewing.current) return;
    if (event.type === "pointerup" && event.button !== 2 && event.buttons & 2)
      return;
    previewing.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setPreviewIndex(null);
  }

  function onContextMenu(event: MouseEvent): void {
    event.preventDefault();
  }

  const cardClass = [
    rarity === "regular" ? "game-card" : `game-card game-card-${rarity}`,
    onOpen ? "game-card-openable" : "",
    previewIndex != null ? "is-previewing" : "",
    archived ? "game-card-archived" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const updatedAt = catalogTimestamp(game.timestamp);
  const updatedRelative = formatRelativeTime(updatedAt);
  const updatedExact = formatDateTime(updatedAt);

  function onCardClick(event: MouseEvent): void {
    if (!onOpen) return;
    const target = event.target as HTMLElement;
    if (!event.currentTarget.contains(target)) return;
    if (
      target.closest(
        "button, select, a, label, .library-badge, .play-badge, .library-presence-badge, .archive-badge, .archived-thread-badge, .saves-badge, .cover-update-badge, .update-chip, .card-update-actions, .card-tile-action, .card-actions, .cover-action-pill",
      )
    )
      return;
    const start = pressStart.current;
    pressStart.current = null;
    if (start) {
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (dx * dx + dy * dy > 36) return;
    }
    const selection = window.getSelection()?.toString().trim();
    if (selection) return;
    onOpen();
  }

  return (
    <article
      className={cardClass}
      onClick={onCardClick}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onPointerUp={endPreview}
      onPointerCancel={endPreview}
      onLostPointerCapture={endPreview}
    >
      <div className="cover-wrap" ref={coverRef}>
        {broken || !game.coverUrl ? (
          <div className="cover-fallback">No cover</div>
        ) : (
          <img
            key={`cover-${loadNonce}`}
            src={coverSrc || undefined}
            alt=""
            loading={coverEager ? "eager" : "lazy"}
            fetchPriority={coverEager ? "high" : "low"}
            decoding={coverEager ? "auto" : "async"}
            draggable={false}
            onError={() => {
              if (coverErrorTries.current < 1) {
                coverErrorTries.current += 1;
                setLoadNonce((n) => n + 1);
                return;
              }
              setBroken(true);
            }}
          />
        )}
        {previewIndex != null && previews[previewIndex] ? (
          <div className="cover-preview">
            <img
              src={previews[previewIndex]}
              alt=""
              fetchPriority="high"
              decoding="async"
              draggable={false}
            />
            {previews.length > 1 ? (
              <div className="cover-preview-dots" aria-hidden="true">
                {previews.map((url, index) => (
                  <span
                    key={url}
                    className={index === previewIndex ? "is-active" : ""}
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {coverProgress && previewIndex == null ? (
          <CoverDownloadProgress
            percent={coverProgress.percent}
            action={coverProgress.action}
          />
        ) : null}
        <div className="cover-tl">
          {updates.updateAvailable ? (
            <span
              className="cover-update-badge"
              title={
                library?.installedVersion
                  ? `Update available · installed ${library.installedVersion}`
                  : "Update available"
              }
            >
              Update
            </span>
          ) : null}
          {status.completed ? (
            <span
              className="cover-status-badge cover-status-completed"
              title="Completed"
            >
              Completed
            </span>
          ) : null}
          {status.onHold ? (
            <span
              className="cover-status-badge cover-status-onhold"
              title="On hold"
            >
              On hold
            </span>
          ) : null}
          {status.abandoned ? (
            <span
              className="cover-status-badge cover-status-abandoned"
              title="Abandoned"
            >
              Abandoned
            </span>
          ) : null}
          <EngineBadge name={engine} />
        </div>
        <div
          className={[
            "card-actions",
            rarityAnchor || moreAnchor ? "is-open" : "",
            subscribed || inRoster || (setRarity && rarity !== "regular")
              ? ""
              : "is-quiet",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {setRarity ? (
            <button
              className={[
                "card-action-btn card-action-rarity",
                `rarity-tone-${rarity}`,
                rarity === "regular" ? "is-idle" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              type="button"
              title={`Rarity: ${rarityLabel(rarity)}`}
              aria-label={`Rarity: ${rarityLabel(rarity)}. Change rarity`}
              aria-haspopup="menu"
              aria-expanded={rarityAnchor != null}
              onClick={(event) => {
                event.stopPropagation();
                const anchor = event.currentTarget;
                setMoreAnchor(null);
                setRarityAnchor((open) => (open ? null : anchor));
              }}
            >
              <GemGlyph />
            </button>
          ) : null}
          {onToggleRoster ? (
            <button
              className={
                inRoster
                  ? "card-action-btn card-action-roster is-on"
                  : "card-action-btn card-action-roster is-idle"
              }
              type="button"
              disabled={updateAction !== null}
              aria-pressed={inRoster}
              title={inRoster ? "In roster · click to remove" : "Add to roster"}
              aria-label={inRoster ? "Remove from roster" : "Add to roster"}
              onClick={(event) => {
                event.stopPropagation();
                void runUpdateAction("roster", onToggleRoster);
              }}
            >
              {updateAction === "roster" ? (
                <span className="card-tile-action-busy" aria-hidden="true" />
              ) : (
                <RosterIcon inRoster={inRoster} />
              )}
              {inRoster ? null : (
                <span className="card-action-label">Roster</span>
              )}
            </button>
          ) : null}
          <button
            className={
              subscribed
                ? "card-action-btn card-action-follow is-on"
                : "card-action-btn card-action-follow is-idle"
            }
            type="button"
            aria-pressed={subscribed}
            title={subscribed ? "Following · click to unfollow" : "Follow"}
            aria-label={subscribed ? "Unfollow" : "Follow"}
            onClick={(event) => {
              event.stopPropagation();
              onToggle();
            }}
          >
            <span className="follow-icon" aria-hidden="true">
              <span className="follow-icon-default">
                {subscribed ? <EyeOpenIcon /> : <EyeClosedIcon />}
              </span>
              <span className="follow-icon-hover">
                {subscribed ? <EyeSlashIcon /> : <EyeOpenIcon />}
              </span>
            </span>
          </button>
          {moreItems.length ? (
            <button
              className="card-action-btn card-action-more is-idle"
              type="button"
              title="More actions"
              aria-label="More actions"
              aria-haspopup="menu"
              aria-expanded={moreAnchor != null}
              onClick={(event) => {
                event.stopPropagation();
                const anchor = event.currentTarget;
                setRarityAnchor(null);
                setMoreAnchor((open) => (open ? null : anchor));
              }}
            >
              {cardTask === "uninstall" ||
              cardTask === "remove" ||
              cardTask === "ignore" ? (
                <span className="card-tile-action-busy" aria-hidden="true" />
              ) : (
                <MoreGlyph />
              )}
            </button>
          ) : null}
        </div>
      </div>
      {rarityAnchor && setRarity ? (
        <MenuPopover
          anchor={rarityAnchor}
          className="rarity-menu"
          header="Rarity"
          onClose={() => setRarityAnchor(null)}
          items={[...GAME_RARITIES].reverse().map((tier) => ({
            id: tier,
            label: rarityLabel(tier),
            active: tier === rarity,
            icon: <span className={`rarity-dot rarity-tone-${tier}`} />,
            onClick: () => {
              if (tier === rarity) return;
              void setRarity(game.threadId, tier).catch((err) =>
                notifyCaught(err, "Could not change rarity."),
              );
            },
          }))}
        />
      ) : null}
      {moreAnchor && moreItems.length ? (
        <MenuPopover
          anchor={moreAnchor}
          className="card-more-menu"
          header={game.title}
          onClose={() => setMoreAnchor(null)}
          items={moreItems}
        />
      ) : null}
      {showPlay || pillKind ? (
        <div className="cover-bl">
          {showPlay ? (
            <button
              className={[
                "play-badge",
                starting ? "is-starting" : "",
                playing ? "is-stop" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              type="button"
              disabled={starting}
              title={
                starting
                  ? "Starting…"
                  : playing
                    ? "Stop"
                    : library?.installedVersion
                      ? `Play ${library.installedVersion}`
                      : "Play"
              }
              onClick={(event) => {
                event.stopPropagation();
                if (starting) return;
                if (playing) {
                  void onStop?.();
                  return;
                }
                if (!onPlay) return;
                setStarting(true);
                void Promise.resolve(onPlay()).catch(() => {
                  setStarting(false);
                });
              }}
            >
              {starting ? (
                <svg
                  className="play-badge-spinner"
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                >
                  <circle
                    cx="8"
                    cy="8"
                    r="5.5"
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.28"
                    strokeWidth="2"
                  />
                  <path
                    d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              ) : playing ? (
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <rect
                    x="4"
                    y="4"
                    width="8"
                    height="8"
                    rx="1.2"
                    fill="currentColor"
                  />
                </svg>
              ) : (
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path fill="currentColor" d="M4.2 2.8v10.4L13.4 8z" />
                </svg>
              )}
              <span className="play-badge-label">
                {starting ? "Starting" : playing ? "Stop" : "Play"}
              </span>
            </button>
          ) : null}
          {pillKind ? (
            <button
              className={[
                "cover-action-pill",
                pillKind === "install" ? "is-install" : "",
                pillKind === "update" || pillKind === "fetch-update"
                  ? "is-update"
                  : "",
                pillKind === "fetch" ? "is-fetch" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              type="button"
              disabled={libraryBusy || cardTask !== null}
              title={
                pillKind === "install"
                  ? pendingVersion
                    ? `Install ${pendingVersion}`
                    : "Install the downloaded archive"
                  : pillKind === "update"
                    ? pendingVersion
                      ? `Install update ${pendingVersion} (already downloaded)`
                      : "Install the downloaded update"
                    : pillKind === "fetch-update"
                      ? game.version
                        ? `Download update ${game.version}`
                        : "Download the update"
                      : game.version
                        ? `Download ${game.version}`
                        : "Download"
              }
              onClick={(event) => {
                event.stopPropagation();
                if (pillKind === "install") installPending();
                else if (pillKind === "update") updateToPending();
                else downloadNow();
              }}
            >
              {cardTask === "install" ||
              cardTask === "update" ||
              cardTask === "download" ? (
                <span className="card-tile-action-busy" aria-hidden="true" />
              ) : pillKind === "install" ? (
                <InstallGlyph />
              ) : pillKind === "update" ? (
                <UpdateGlyph />
              ) : (
                <DownloadGlyph />
              )}
              <span>
                {cardTask === "download"
                  ? "Starting…"
                  : pillKind === "install"
                    ? "Install"
                    : pillKind === "fetch"
                      ? "Download"
                      : "Update"}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="game-meta">
        <div className="game-title-row">
          <h2 className="game-title">{game.title}</h2>
          {game.version ? (
            <span
              className={
                subscribed && updates.unplayedUpdate
                  ? "game-version is-new"
                  : "game-version"
              }
              title={
                subscribed && updates.unplayedUpdate
                  ? game.lastPlayedVersion
                    ? `${game.version} · new · last played ${game.lastPlayedVersion}`
                    : `${game.version} · new version`
                  : game.version
              }
            >
              {game.version}
            </span>
          ) : null}
        </div>
        <div className="game-creator-row">
          <span className="muted">{game.creator || "Unknown creator"}</span>
          {archived || library?.hasArchive || library?.hasSaves ? (
            <div className="card-presence">
              <LibraryPresenceIcons
                archived={archived}
                hasArchive={library?.hasArchive}
                hasSaves={library?.hasSaves}
              />
            </div>
          ) : null}
          {onMarkPlayed || onIgnoreUpdate ? (
            <div className="card-update-actions">
              {onMarkPlayed ? (
                <button
                  className="ghost-btn card-tile-action"
                  type="button"
                  disabled={updateAction !== null}
                  title={
                    game.version
                      ? `Mark ${game.version} as already played`
                      : "Mark this version as already played"
                  }
                  aria-label={
                    game.version
                      ? `Mark ${game.version} as already played`
                      : "Mark this version as already played"
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    void runUpdateAction("played", onMarkPlayed);
                  }}
                >
                  {updateAction === "played" ? (
                    <span
                      className="card-tile-action-busy"
                      aria-hidden="true"
                    />
                  ) : (
                    <PlayedIcon />
                  )}
                </button>
              ) : null}
              {onIgnoreUpdate ? (
                <button
                  className="ghost-btn card-tile-action"
                  type="button"
                  disabled={updateAction !== null}
                  title={
                    game.version
                      ? `Ignore update ${game.version}`
                      : "Ignore this update"
                  }
                  aria-label={
                    game.version
                      ? `Ignore update ${game.version}`
                      : "Ignore this update"
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    void runUpdateAction("ignore", onIgnoreUpdate);
                  }}
                >
                  {updateAction === "ignore" ? (
                    <span
                      className="card-tile-action-busy"
                      aria-hidden="true"
                    />
                  ) : (
                    <IgnoreUpdateIcon />
                  )}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="game-stats muted">
          <span className={ratingClass(game.rating)}>
            {formatRating(game.rating)}
          </span>
          {likes ? (
            <span
              className="game-stat"
              title={`${likes.toLocaleString()} likes`}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M8 13.6 6.7 12.4C3.4 9.4 1.6 7.8 1.6 5.8A3 3 0 0 1 4.8 2.8c1 0 2 .5 2.6 1.3C8.1 3.3 9 2.8 10.1 2.8a3 3 0 0 1 3.2 3c0 2-1.8 3.6-5.1 6.6z"
                />
              </svg>
              {formatCount(likes)}
            </span>
          ) : null}
          {views ? (
            <span
              className="game-stat"
              title={`${views.toLocaleString()} views`}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M8 3.2c3.2 0 5.9 2 7.2 4.8-1.3 2.8-4 4.8-7.2 4.8S2.1 10.8.8 8C2.1 5.2 4.8 3.2 8 3.2m0 2A2.8 2.8 0 1 0 10.8 8 2.8 2.8 0 0 0 8 5.2z"
                />
              </svg>
              {formatCount(views)}
            </span>
          ) : null}
          <span title={updatedExact || undefined}>
            {updatedRelative
              ? `Updated ${updatedRelative}`
              : game.source === "bookmark"
                ? "Bookmark"
                : game.source === "watched"
                  ? "Watched"
                  : ""}
          </span>
        </div>
        <div ref={tagsRef} className="card-tags">
          <div className="card-tags-track">
            {shownFavorites.map((tag) => (
              <span key={`fav-${tag.id}`} className={`chip chip-${tag.tier}`}>
                {tag.name}
              </span>
            ))}
            {shownHated.map((tag) => (
              <span key={`hate-${tag.id}`} className="chip chip-hate">
                {tag.name}
              </span>
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}

function rarityLabel(rarity: GameRarity): string {
  return rarity[0].toUpperCase() + rarity.slice(1);
}

function GemGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M4.4 2.4h7.2L14.8 6 8 14 1.2 6zm.7 1.6L3.4 5.9h2.5l1-1.9zm5.8 0-1.8 0 1 1.9h2.5zM7.9 4 7 5.9h2l-1-1.9zM3.6 7.3 7 11.3l-1.3-4zm3.7 0L8 11.7l.7-4.4zm3 0-1.3 4 3.4-4z"
      />
    </svg>
  );
}

function MoreGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="3.4" cy="8" r="1.5" fill="currentColor" />
      <circle cx="8" cy="8" r="1.5" fill="currentColor" />
      <circle cx="12.6" cy="8" r="1.5" fill="currentColor" />
    </svg>
  );
}

function InstallGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M7.1 1.8h1.8v6.1l2.2-2.2 1.3 1.3L8 11.4 3.6 7l1.3-1.3 2.2 2.2zM2.4 12.4h11.2v1.8H2.4z"
      />
    </svg>
  );
}

function UpdateGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 1.6 12.6 6.2l-1.3 1.3-2.4-2.4v8.7H7.1V5.1L4.7 7.5 3.4 6.2z"
      />
    </svg>
  );
}

function DownloadGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M7.1 1.8h1.8v6.1l2.2-2.2 1.3 1.3L8 11.4 3.6 7l1.3-1.3 2.2 2.2zM2.4 12.4h1.8v1h7.6v-1h1.8v2.8H2.4z"
      />
    </svg>
  );
}

function ListGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M2 3h1.8v1.8H2zm3.2.1h8.8v1.6H5.2zM2 7.1h1.8v1.8H2zm3.2.1h8.8v1.6H5.2zM2 11.2h1.8V13H2zm3.2.1h8.8v1.6H5.2z"
      />
    </svg>
  );
}

function RemoveGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M5.8 1.6h4.4l.6 1.4h3v1.8H2.2V3h3zM3.4 5.6h9.2l-.7 8.8H4.1zm2.1 2.2 1.3 1.3-1.3 1.3 1 1 1.3-1.3 1.3 1.3 1-1-1.3-1.3 1.3-1.3-1-1-1.3 1.3-1.3-1.3z"
      />
    </svg>
  );
}

function UninstallGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M5.8 1.6h4.4l.6 1.4h3v1.8H2.2V3h3zM3.4 5.6h9.2l-.7 8.8H4.1zm2.4 1.6.3 5.6h1.4l-.2-5.6zm2.9 0-.2 5.6h1.4l.3-5.6z"
      />
    </svg>
  );
}

function IgnoreGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 1.4A6.6 6.6 0 1 1 1.4 8 6.6 6.6 0 0 1 8 1.4m-3.6 4.1A4.8 4.8 0 0 0 10.5 12zm1.1-1.3 6.3 6.3A4.8 4.8 0 0 0 5.5 4.2"
      />
    </svg>
  );
}

function PlayedIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 1.4A6.6 6.6 0 1 0 14.6 8 6.6 6.6 0 0 0 8 1.4m3.1 4.5L7.2 10.6 4.8 8.2l1-1 1.4 1.4 2.9-3.7z"
      />
    </svg>
  );
}

function IgnoreUpdateIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path fill="currentColor" d="M2.2 3.1v9.8L9 8zm7.2 0v9.8L16 8z" />
    </svg>
  );
}

function RosterIcon({ inRoster }: { inRoster: boolean }): JSX.Element {
  if (inRoster) {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          fill="currentColor"
          d="M3.2 2.2h9.6v11.6L8 11.4l-4.8 2.4zm1.6 2v1.4h6.4V4.2zm0 2.8v1.4h6.4V7zm0 2.8v1.2h3.6V9.8z"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M3.2 2.2h7.2v1.6H4.8v8.8H3.2zm4.8 3.2h6.4v1.4H8zm0 3.2h4.2v1.4H8zM12.2 2.4h1.4v2.2H16v1.4h-2.4V8.2h-1.4V6H10V4.6h2.2z"
      />
    </svg>
  );
}

function sameGame(prev: GameCardProps["game"], next: GameCardProps["game"]): boolean {
  if (prev === next) return true;
  return (
    prev.threadId === next.threadId &&
    prev.title === next.title &&
    prev.creator === next.creator &&
    prev.version === next.version &&
    prev.coverUrl === next.coverUrl &&
    prev.rating === next.rating &&
    prev.likes === next.likes &&
    prev.views === next.views &&
    prev.prefixes === next.prefixes &&
    prev.screens === next.screens &&
    prev.timestamp === next.timestamp &&
    prev.updatedAt === next.updatedAt &&
    prev.source === next.source &&
    prev.rarity === next.rarity &&
    prev.tags === next.tags &&
    prev.engine === next.engine &&
    prev.lastPlayedVersion === next.lastPlayedVersion &&
    prev.lastPlayedAt === next.lastPlayedAt &&
    prev.playtimeMs === next.playtimeMs &&
    prev.playedVersions === next.playedVersions &&
    prev.checkedAt === next.checkedAt
  );
}

function cardPropsEqual(prev: GameCardProps, next: GameCardProps): boolean {
  return (
    sameGame(prev.game, next.game) &&
    prev.subscribed === next.subscribed &&
    prev.favoriteTags === next.favoriteTags &&
    prev.hatedTags === next.hatedTags &&
    prev.library === next.library &&
    prev.playing === next.playing &&
    prev.prefixCatalog === next.prefixCatalog &&
    prev.coverRetryKey === next.coverRetryKey &&
    prev.coverEager === next.coverEager &&
    prev.inRoster === next.inRoster &&
    prev.archived === next.archived &&
    Boolean(prev.onToggle) === Boolean(next.onToggle) &&
    Boolean(prev.onOpen) === Boolean(next.onOpen) &&
    Boolean(prev.onPlay) === Boolean(next.onPlay) &&
    Boolean(prev.onStop) === Boolean(next.onStop) &&
    Boolean(prev.onMarkPlayed) === Boolean(next.onMarkPlayed) &&
    Boolean(prev.onIgnoreUpdate) === Boolean(next.onIgnoreUpdate) &&
    Boolean(prev.onToggleRoster) === Boolean(next.onToggleRoster)
  );
}

export default memo(GameCard, cardPropsEqual);

function CoverDownloadProgress({
  percent,
  action = "Downloading",
}: {
  percent: number | null;
  action?: "Downloading" | "Installing" | "Uninstalling";
}): JSX.Element {
  const label = percent == null ? action : `${action} ${percent}%`;
  const ringStyle =
    percent == null
      ? undefined
      : {
          background: `conic-gradient(var(--accent) ${percent}%, rgba(255, 255, 255, 0.16) 0)`,
        };
  return (
    <div
      className="cover-download-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
    >
      <span
        className={
          percent == null
            ? "cover-download-ring is-unknown"
            : "cover-download-ring"
        }
        style={ringStyle}
      >
        <span className="cover-download-ring-inner">
          {percent == null ? "…" : `${percent}%`}
        </span>
      </span>
    </div>
  );
}
