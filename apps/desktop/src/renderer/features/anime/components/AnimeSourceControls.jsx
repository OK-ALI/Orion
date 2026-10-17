import {ANIME_HANDOFF_NOT_READY} from '../services/animeHandoff';
import '../../../styles/anime.css';
import { DESKTOP_ANIME_SOURCES, DEFAULT_CINEMA_SOURCE_ID } from '../../player/sources/registry';
export function AnimeSourceChoices({ anime, sourceId, selectSource, close }) {
  if (!anime) return null;
  return <><div className="source-dropdown__heading">Anime Sources</div>
    {DESKTOP_ANIME_SOURCES.map(source => <button key={source.id} className={'source-dropdown__item' + (sourceId === source.id ? ' source-dropdown__item--active' : '')}
      onClick={() => { selectSource(source.id); close(); }}>
      <span className="source-dropdown__identity"><strong>{source.label}</strong><small>{source.id === 'anilink' ? 'Manual source · Resume and availability may vary' : 'Anime · Sub and Dub'}</small></span>
      <span className="source-dropdown__health">Streaming only</span></button>)}
    <div className="source-dropdown__heading">General Sources</div></>;
}
export function AnimeIdentityStatus({ anime, selectSource }) {
  if (!anime?.active || anime.state === 'verified') return null;
  return <div className="anime-identity-status" role={anime.state === 'blocked' ? 'alert' : 'status'}>
    <p>{anime.message}</p><div>
    {anime.state === 'blocked' && <button className="btn btn-primary btn-sm" onClick={anime.retry}>Retry</button>}
    <button className="btn btn-secondary btn-sm" onClick={() => selectSource(DEFAULT_CINEMA_SOURCE_ID)}>Use General source</button>
    </div></div>;
}
export function AnimeVariantControl({ anime }) {
  if (!anime?.active) return null;
  return <button className="player-overlay-btn" onClick={() => anime.changeVariant(anime.variant === 'sub' ? 'dub' : 'sub')}
    aria-label={'Audio: ' + (anime.variant === 'dub' ? 'Dub' : 'Sub') + '. Switch to ' + (anime.variant === 'sub' ? 'Dub' : 'Sub')}>
    {anime.variant === 'sub' ? 'SUB' : 'DUB'}</button>;
}

export function AnimeHandoffNotice({error,dismiss}) {
  if(error!==ANIME_HANDOFF_NOT_READY)return null;
  return <div className="anime-handoff-notice" role="status"><span>{error}</span><button className="btn btn-secondary btn-sm" aria-label="Dismiss mini-player message" onClick={dismiss}>Dismiss</button></div>;
}
