import React, { useLayoutEffect, useRef } from 'react';
import { getEarRhythm } from '@epart/core';
import { Beam, Dot, Formatter, Renderer, Stave, StaveNote, Stem, Tuplet, Voice } from 'vexflow';

const WIDTH = 84;
const HEIGHT = 52;
/** Of the drawing before it is cropped to the figure. */
const CANVAS = 160;

/** How each length is written, in twelfths of a beat; thirds of it are written as eighths. */
const DURATIONS: Readonly<Record<number, string>> = {
  12: 'q',
  9: '8d',
  8: 'q',
  6: '8',
  4: '8',
  3: '16',
};

/** The written notes of a beat, without a staff. Its name has to be written next to it. */
export const RhythmFigure: React.FC<{ id: string }> = ({ id }) => {
  const hostRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = '';
    const { figures } = getEarRhythm(id);
    const renderer = new Renderer(host as unknown as HTMLDivElement, Renderer.Backends.SVG);
    renderer.resize(CANVAS, CANVAS);
    const context = renderer.getContext();
    // Follows the text around it, whatever the theme
    context.setFillStyle('currentColor');
    context.setStrokeStyle('currentColor');

    const notes = figures.map(({ parts, rest }) => {
      const duration = DURATIONS[parts];
      const note = new StaveNote({
        keys: ['b/4'],
        duration: rest ? `${duration}r` : duration,
        stem_direction: Stem.UP,
      });
      if (duration.endsWith('d')) Dot.buildAndAttach([note], { all: true });
      return note;
    });
    const isTriplet = figures.some(({ parts }) => parts === 4);
    // Before the beams, which only join the three notes once they fit in the beat
    const tuplets = isTriplet ? [new Tuplet(notes, { num_notes: 3, notes_occupied: 2 })] : [];
    const beams = Beam.generateBeams(notes, { stem_direction: Stem.UP });

    // Never drawn: it only says where the notes go
    const stave = new Stave(0, 30, CANVAS);
    const voice = new Voice({ num_beats: 1, beat_value: 4 }).setStrict(false).addTickables(notes);
    new Formatter().joinVoices([voice]).format([voice], notes.length * 17);
    voice.draw(context, stave);
    beams.forEach((beam) => beam.setContext(context).draw());
    tuplets.forEach((tuplet) => tuplet.setContext(context).draw());

    const svg = host.querySelector('svg');
    if (!svg) return;
    const box = svg.getBBox();
    const left = box.x + (box.width - WIDTH) / 2;
    const top = box.y + (box.height - HEIGHT) / 2;
    svg.setAttribute('viewBox', `${left} ${top} ${WIDTH} ${HEIGHT}`);
    svg.setAttribute('width', String(WIDTH));
    svg.setAttribute('height', String(HEIGHT));
    svg.removeAttribute('style');
  }, [id]);

  return <span ref={hostRef} className="rhythm-figure" aria-hidden="true" />;
};
