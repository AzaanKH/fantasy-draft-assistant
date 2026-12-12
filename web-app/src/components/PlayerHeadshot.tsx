import * as React from 'react';
import { cn } from '@/lib/utils';

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * The stand-in shown until (or instead of) a photo: the player's initials, or a defense's team abbreviation ("HOU"),
 * which reads better than "HD" for "HOU Defense".
 */
export function getHeadshotLabel(name: string, position?: string, team?: string): string {
  if (position === 'DEF') return (team ?? name.split(/\s+/)[0] ?? '').slice(0, 3).toUpperCase();
  return getInitials(name);
}

function getPlayerImageUrl(playerId: string, position?: string): string | null {
  if (position === 'DEF' || !/^\d+$/.test(playerId)) return null;
  // Keep the provider URL isolated so a licensed image service can replace it centrally.
  return `https://sleepercdn.com/content/nfl/players/${encodeURIComponent(playerId)}.jpg`;
}

interface PlayerHeadshotProps {
  readonly playerId: string;
  readonly name: string;
  readonly position?: string;
  /** A defense shows its team abbreviation instead of initials. */
  readonly team?: string;
  readonly className?: string;
  readonly imageClassName?: string;
}

export function PlayerHeadshot(props: PlayerHeadshotProps): React.ReactElement {
  const imageUrl = typeof document !== 'undefined' &&
    document.documentElement.hasAttribute('data-visual-test')
    ? null
    : getPlayerImageUrl(props.playerId, props.position);
  // Each image starts fresh, even when switching back before the next player's photo has loaded.
  return <HeadshotContent key={imageUrl} {...props} imageUrl={imageUrl} />;
}

function HeadshotContent({
  name, position, team, className, imageClassName, imageUrl,
}: PlayerHeadshotProps & { readonly imageUrl: string | null }): React.ReactElement {
  const [photo, setPhoto] = React.useState<'loading' | 'loaded' | 'failed'>('loading');
  const loaded = photo === 'loaded';

  return (
    <span
      className={cn(
        'player-headshot relative inline-flex shrink-0 items-center justify-center overflow-hidden text-xs font-bold',
        className
      )}
      data-position={position}
      data-loaded={loaded || undefined}
      aria-hidden="true"
    >
      {/* Some photos have transparent backgrounds. Remove the artwork only when this player's photo is ready. */}
      {!loaded && <span data-headshot-label="">{getHeadshotLabel(name, position, team)}</span>}
      {imageUrl && photo !== 'failed' ? (
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className={cn('absolute inset-0 size-full object-cover object-top', loaded ? 'opacity-100' : 'opacity-0', imageClassName)}
          onLoad={() => { setPhoto('loaded'); }}
          onError={() => { setPhoto('failed'); }}
        />
      ) : null}
    </span>
  );
}
