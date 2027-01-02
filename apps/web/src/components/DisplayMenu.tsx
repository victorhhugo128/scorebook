import React from 'react';
import type { EpartDocument } from '@epart/core';
import { displayOptions, type DisplayToggle } from '../display-options';
import type { Display, NeckLabels, NeckLayer, NeckRegion } from '../hooks/useDisplay';
import { Icon } from './Icon';
import { Popover } from './Popover';

const LAYERS: ReadonlyArray<[NeckLayer, string]> = [
  ['all', 'Escala completa'],
  ['tetrad', 'Tétrade (R-3-5-7)'],
  ['triad', 'Tríade (R-3-5)'],
  ['guide_tones', 'Notas-Guia (3ª e 7ª)'],
  ['roots_only', 'Só Tônicas (R)'],
];

const REGIONS: ReadonlyArray<[NeckRegion, string]> = [
  ['all', 'Braço todo (0–20)'],
  ['auto', 'Região ativa'],
  ['0-5', 'Casas 0–5'],
  ['4-9', 'Casas 4–9 (5ª)'],
  ['7-12', 'Casas 7–12'],
  ['12-17', 'Casas 12–17'],
];

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <label className="settings-row">
      {label}
      <select className="field" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

export interface DisplayMenuProps {
  document: EpartDocument;
  display: Display;
}

/** Everything about what is on screen: the panels, what is written on the notes and the neck. */
export const DisplayMenu: React.FC<DisplayMenuProps> = ({ document: doc, display }) => {
  const { scaffolding, toggle, neck, changeNeck } = display;
  const options = displayOptions(doc, scaffolding);
  const followed = scaffolding.showDegrees ? 'degree' : 'note';
  const labels: Array<[NeckLabels, string]> = [
    ['degree', 'Graus (R, 3, 5, 7)'],
    ['note', 'Notas (C, E, G, B)'],
  ];
  if (options.neck?.followsScore) {
    labels.unshift(['auto', `Igual à partitura (${followed === 'degree' ? 'graus' : 'notas'})`]);
  }

  const section = (label: string, toggles: readonly DisplayToggle[]) =>
    toggles.length > 0 && (
      <div className="display-section" role="group" aria-label={label}>
        <span className="menu-heading">{label}</span>
        {toggles.map(({ key, label: name }) => (
          <label key={key} className="settings-row">
            {name}
            <input
              type="checkbox"
              role="switch"
              checked={scaffolding[key]}
              onChange={() => toggle(key)}
            />
          </label>
        ))}
      </div>
    );

  return (
    <Popover
      label="Exibir"
      title="Escolher o que aparece na tela"
      trigger={
        <>
          <Icon name="eye" />
          Exibir
        </>
      }
    >
      <div className="settings-list display-menu">
        {section('Painéis', options.panels)}
        {section('Notas', options.notes)}
        {options.neck && (
          <div className="display-section" role="group" aria-label="Braço">
            <span className="menu-heading">Braço</span>
            {options.neck.hasChords && (
              <Choice
                label="Notas marcadas"
                value={neck.layer}
                options={LAYERS}
                onChange={(layer) => changeNeck({ layer })}
              />
            )}
            <Choice
              label="Região"
              value={neck.region}
              options={REGIONS}
              onChange={(region) => changeNeck({ region })}
            />
            {options.neck.hasChords && (
              <Choice
                label="Rótulos"
                value={
                  neck.labels === 'auto' && !options.neck.followsScore ? followed : neck.labels
                }
                options={labels}
                onChange={(next) => changeNeck({ labels: next })}
              />
            )}
          </div>
        )}
      </div>
    </Popover>
  );
};
