import React from 'react';
import { Icon } from './Icon';

export interface FavoriteButtonProps {
  /** Title of the study. */
  title: string;
  favorite: boolean;
  onToggle: () => void;
}

export const FavoriteButton: React.FC<FavoriteButtonProps> = ({ title, favorite, onToggle }) => (
  <button
    type="button"
    className={`btn btn-quiet btn-icon favorite-button${favorite ? ' is-favorite' : ''}`}
    aria-pressed={favorite}
    aria-label={`Favorito: ${title}`}
    title={favorite ? 'Tirar dos favoritos' : 'Marcar como favorito'}
    onClick={onToggle}
  >
    <Icon name={favorite ? 'starFilled' : 'star'} />
  </button>
);
