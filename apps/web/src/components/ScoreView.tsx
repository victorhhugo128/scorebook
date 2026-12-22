import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Accidental,
  Annotation,
  Articulation,
  Beam,
  Dot,
  Formatter,
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  StaveTie,
  TabNote,
  TabStave,
  TabTie,
  Tuplet,
  Voice,
} from 'vexflow';
import {
  analyzeChordFunction,
  type DurationDenom,
  type EpartDocument,
  type HarmonicFunctionInfo,
  type ResolvedMeasure,
  type ResolvedNoteEvent,
} from '@epart/core';
import { getHarmonicFunctionColor, getIntervalColor, useTheme, type ThemeTokens } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';

export interface ScoreViewProps {
  document: EpartDocument;
  scaffolding: ScaffoldingSettings;
  activeMeasureIndex: number;
  activeBeat: number;
  activeEventId: string | null;
  isPlaying: boolean;
  loopEnabled: boolean;
  loopStart: number;
  loopEnd: number;
  onMeasureClick: (measureIndex: number, shiftKey: boolean) => void;
  onResetLoop: () => void;
}

const KEY_SIGNATURE_ACCIDENTALS: Record<string, Record<string, '#' | 'b'>> = {
  C: {},
  Am: {},
  G: { F: '#' },
  Em: { F: '#' },
  D: { F: '#', C: '#' },
  Bm: { F: '#', C: '#' },
  A: { F: '#', C: '#', G: '#' },
  'F#m': { F: '#', C: '#', G: '#' },
  E: { F: '#', C: '#', G: '#', D: '#' },
  'C#m': { F: '#', C: '#', G: '#', D: '#' },
  B: { F: '#', C: '#', G: '#', D: '#', A: '#' },
  'G#m': { F: '#', C: '#', G: '#', D: '#', A: '#' },
  'F#': { F: '#', C: '#', G: '#', D: '#', A: '#', E: '#' },
  'C#': { F: '#', C: '#', G: '#', D: '#', A: '#', E: '#', B: '#' },
  F: { B: 'b' },
  Dm: { B: 'b' },
  Bb: { B: 'b', E: 'b' },
  Gm: { B: 'b', E: 'b' },
  Eb: { B: 'b', E: 'b', A: 'b' },
  Cm: { B: 'b', E: 'b', A: 'b' },
  Ab: { B: 'b', E: 'b', A: 'b', D: 'b' },
  Fm: { B: 'b', E: 'b', A: 'b', D: 'b' },
  Db: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b' },
  Bbm: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b' },
  Gb: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b', C: 'b' },
  Ebm: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b', C: 'b' },
};

const VALID_VEXFLOW_KEYS = new Set(Object.keys(KEY_SIGNATURE_ACCIDENTALS));

function normalizeKeyForVexFlow(key?: string): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (VALID_VEXFLOW_KEYS.has(trimmed)) return trimmed;
  // Support forms like "G major" or "D minor"
  const m = /^([A-G][#b]?)\s*(maj|major|min|minor|m)?$/i.exec(trimmed);
  if (!m) return null;
  const root = m[1][0].toUpperCase() + m[1].slice(1);
  const qual = (m[2] ?? '').toLowerCase();
  const candidate = qual === 'm' || qual === 'min' || qual === 'minor' ? `${root}m` : root;
  return VALID_VEXFLOW_KEYS.has(candidate) ? candidate : null;
}

function durationToVex(denom: DurationDenom, dotted: boolean, isRest: boolean): string {
  const baseMap: Record<DurationDenom, string> = {
    1: 'w',
    2: 'h',
    4: 'q',
    8: '8',
    16: '16',
    32: '32',
  };
  let dur = baseMap[denom] ?? 'q';
  if (dotted) dur += 'd';
  if (isRest) dur += 'r';
  return dur;
}

function parsePitchParts(pitch: string): { letter: string; accidental: string; octave: number } | null {
  const match = /^([A-Ga-g])([#b]{0,2})(-?\d+)$/.exec(pitch.trim());
  if (!match) return null;
  return {
    letter: match[1].toUpperCase(),
    accidental: match[2] ?? '',
    octave: Number.parseInt(match[3], 10),
  };
}

function pitchClassLabel(pitch?: string): string {
  if (!pitch) return '';
  const parts = parsePitchParts(pitch);
  if (!parts) return pitch;
  return `${parts.letter}${parts.accidental}`;
}

function toVexKey(displayPitch: string): string {
  const parts = parsePitchParts(displayPitch);
  if (!parts) return 'd/3';
  return `${parts.letter.toLowerCase()}${parts.accidental}/${parts.octave}`;
}

function formatTechniqueLabel(techniques: ResolvedNoteEvent['techniques']): string {
  const labels: string[] = [];
  for (const t of techniques) {
    if (t === 'h') labels.push('H');
    else if (t === 'p') labels.push('P');
    else if (t === '/') labels.push('/');
    else if (t === '\\') labels.push('\\');
    else if (t === 'S') labels.push('S');
    else if (t === 'P') labels.push('Pop');
  }
  return labels.join(' ');
}

interface MeasureRenderMeta {
  measureIndex: number;
  width: number;
  height: number;
  noteStartX: number;
  noteEndX: number;
  eventPositions: Record<string, number>;
}

interface SingleMeasureSvgProps {
  document: EpartDocument;
  measure: ResolvedMeasure;
  isFirstInRow: boolean;
  isFirstOverall: boolean;
  measureWidth: number;
  scaffolding: ScaffoldingSettings;
  theme: ThemeTokens;
  isCurrentMeasure: boolean;
  isPlaying: boolean;
  activeBeat: number;
  activeEventId: string | null;
  inLoop: boolean;
  onMeasureClick: (measureIndex: number, shiftKey: boolean) => void;
}

const SingleMeasureSvg: React.FC<SingleMeasureSvgProps> = React.memo(
  ({
    document,
    measure,
    isFirstInRow,
    isFirstOverall,
    measureWidth,
    scaffolding,
    theme,
    isCurrentMeasure,
    isPlaying,
    activeBeat,
    activeEventId,
    inLoop,
    onMeasureClick,
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [meta, setMeta] = useState<MeasureRenderMeta | null>(null);

    const showScore = scaffolding.showScore;
    const showTab = scaffolding.showTab;
    const numStrings = document.instrumentProfile.strings.length;
    const vexKeySig = normalizeKeyForVexFlow(document.key);

    const svgHeight = useMemo(() => {
      const topPadding = 6;
      const scoreHeight = showScore ? 108 : 0;
      const tabHeight = showTab ? (numStrings === 5 ? 92 : 80) : 0;
      const overlayExtra =
        (scaffolding.showNoteNames ? 16 : 0) +
        (scaffolding.showDegrees ? 16 : 0) +
        (scaffolding.showFingering ? 14 : 0);
      return topPadding + scoreHeight + tabHeight + overlayExtra + 18;
    }, [
      showScore,
      showTab,
      numStrings,
      scaffolding.showNoteNames,
      scaffolding.showDegrees,
      scaffolding.showFingering,
    ]);

    useEffect(() => {
      const host = containerRef.current;
      if (!host) return;
      host.innerHTML = '';

      if (!showScore && !showTab) {
        setMeta(null);
        return;
      }

      const renderer = new Renderer(host, Renderer.Backends.SVG);
      renderer.resize(measureWidth, svgHeight);
      const context = renderer.getContext();
      context.setFont('Inter', 11, '600');
      context.setStrokeStyle(theme.score.noteStroke);
      context.setFillStyle(theme.score.noteFill);
      context.setBackgroundFillStyle(theme.score.bg);

      const topY = 4;
      const scoreY = topY;
      const tabY = showScore ? scoreY + 106 : topY + 14;

      let stave: Stave | null = null;
      let tabStave: TabStave | null = null;

      if (showScore) {
        stave = new Stave(0, scoreY, measureWidth);
        stave.setStyle({
          strokeStyle: theme.score.staffLine,
          fillStyle: theme.score.noteFill,
        });
        if (isFirstInRow) {
          stave.addClef('bass');
          if (vexKeySig) {
            stave.addKeySignature(vexKeySig);
          }
        }
        if (isFirstOverall) {
          stave.addTimeSignature(document.time.raw);
        }
        stave.setContext(context).draw();
      }

      if (showTab) {
        tabStave = new TabStave(0, tabY, measureWidth, {
          num_lines: numStrings,
          spacing_between_lines_px: 13,
        });
        tabStave.setStyle({
          strokeStyle: theme.score.tabString,
          fillStyle: theme.score.tabText,
        });
        if (isFirstInRow) {
          tabStave.addClef('tab');
        }
        if (isFirstOverall && !showScore) {
          tabStave.addTimeSignature(document.time.raw);
        }
        tabStave.setContext(context).draw();
      }

      if (stave && tabStave) {
        const alignedStartX = Math.max(stave.getNoteStartX(), tabStave.getNoteStartX());
        stave.setNoteStartX(alignedStartX);
        tabStave.setNoteStartX(alignedStartX);
      }

      if (stave && tabStave && isFirstInRow) {
        const connector = new StaveConnector(stave, tabStave);
        connector.setType('singleLeft');
        connector.setStyle({ strokeStyle: theme.score.staffLine, fillStyle: theme.score.staffLine });
        connector.setContext(context).draw();
      }

      // Build notes for both staves
      const events = measure.events;
      const staveNotes: StaveNote[] = [];
      const tabNotes: TabNote[] = [];
      const eventIndexToStaveNote = new Map<number, StaveNote>();
      const eventIndexToTabNote = new Map<number, TabNote>();

      // Track accidentals per letter+octave within measure starting from key signature
      const keyAccMap = vexKeySig ? KEY_SIGNATURE_ACCIDENTALS[vexKeySig] ?? {} : {};
      const activeAccidentalState = new Map<string, string>();

      const getRequiredAccidental = (displayPitch: string): string | null => {
        const parts = parsePitchParts(displayPitch);
        if (!parts) return null;
        const slot = `${parts.letter}${parts.octave}`;
        const current = activeAccidentalState.has(slot)
          ? activeAccidentalState.get(slot)!
          : keyAccMap[parts.letter] ?? '';
        if (parts.accidental !== current) {
          activeAccidentalState.set(slot, parts.accidental);
          return parts.accidental === '' ? 'n' : parts.accidental;
        }
        return null;
      };

      const stringIndexMap = new Map<string, number>();
      document.instrumentProfile.strings.forEach((s, idx) => {
        // VexFlow TabStave: string 1 = top line (G), string N = bottom line (B or E)
        stringIndexMap.set(s.name, numStrings - idx);
      });

      const attachAnnotation = (
        note: StaveNote | TabNote,
        text: string,
        color: string,
        verticalPos: number,
        fontSize = 10,
        weight = '600',
      ) => {
        const ann = new Annotation(text)
          .setFont('JetBrains Mono', fontSize, weight)
          .setVerticalJustification(verticalPos);
        ann.setStyle({ fillStyle: color, strokeStyle: color });
        note.addModifier(ann, 0);
      };

      events.forEach((ev, idx) => {
        const isRest = ev.kind === 'rest';
        const isGhost = ev.kind === 'ghost';
        const vexDur = durationToVex(ev.duration.denom, ev.duration.dotted, isRest);
        const roleColor =
          scaffolding.showDegrees && ev.role
            ? getIntervalColor(theme, ev.role)
            : theme.score.noteFill;

        if (showScore) {
          let key = 'd/3';
          if (ev.kind === 'note' && ev.displayPitch) {
            key = toVexKey(ev.displayPitch);
          } else if (isGhost) {
            key = 'd/3/x2';
          }

          const sn = new StaveNote({
            clef: 'bass',
            keys: [key],
            duration: vexDur,
            auto_stem: !isRest,
          });
          sn.setAttribute('id', `vf-score-${ev.id}`);

          if (isRest) {
            sn.setStyle({ fillStyle: theme.score.restFill, strokeStyle: theme.score.restFill });
          } else {
            sn.setStyle({ fillStyle: roleColor, strokeStyle: theme.score.noteStroke });
            sn.setKeyStyle(0, { fillStyle: roleColor, strokeStyle: roleColor });
          }

          if (ev.duration.dotted) {
            Dot.buildAndAttach([sn], { all: true });
          }

          if (ev.kind === 'note' && ev.displayPitch) {
            const neededAcc = getRequiredAccidental(ev.displayPitch);
            if (neededAcc) {
              const acc = new Accidental(neededAcc);
              acc.setStyle({ fillStyle: roleColor, strokeStyle: roleColor });
              sn.addModifier(acc, 0);
            }
          }

          if (ev.techniques.includes('.')) {
            const art = new Articulation('a.').setPosition(3);
            art.setStyle({ fillStyle: theme.score.noteFill, strokeStyle: theme.score.noteFill });
            sn.addModifier(art, 0);
          }

          const techLabel = formatTechniqueLabel(ev.techniques);
          if (techLabel) {
            attachAnnotation(sn, techLabel, theme.score.chordText, Annotation.VerticalJustify.TOP, 9, '700');
          }

          if (!isRest) {
            if (scaffolding.showDegrees && ev.degree) {
              attachAnnotation(
                sn,
                ev.degree,
                getIntervalColor(theme, ev.role),
                Annotation.VerticalJustify.BOTTOM,
                10,
                '700',
              );
            }
            if (scaffolding.showNoteNames && ev.pitch) {
              attachAnnotation(
                sn,
                pitchClassLabel(ev.pitch),
                theme.score.text,
                Annotation.VerticalJustify.BOTTOM,
                9.5,
                '600',
              );
            }
            if (scaffolding.showFingering && ev.finger !== undefined) {
              attachAnnotation(
                sn,
                String(ev.finger),
                theme.score.fingerText,
                Annotation.VerticalJustify.TOP,
                9.5,
                '700',
              );
            }
          }

          staveNotes.push(sn);
          eventIndexToStaveNote.set(idx, sn);
        }

        if (showTab) {
          const tabDur = durationToVex(ev.duration.denom, ev.duration.dotted, false);
          let positions: Array<{ str: number; fret: string | number }>;
          if (isRest) {
            positions = [{ str: Math.ceil(numStrings / 2), fret: '' }];
          } else if (isGhost) {
            const strNum = ev.position ? (stringIndexMap.get(ev.position.string) ?? 2) : 2;
            positions = [{ str: strNum, fret: 'X' }];
          } else if (ev.position) {
            const strNum = stringIndexMap.get(ev.position.string) ?? 1;
            positions = [{ str: strNum, fret: ev.position.fret }];
          } else {
            positions = [{ str: 1, fret: '?' }];
          }

          const tn = new TabNote({
            positions,
            duration: tabDur,
          });
          tn.setAttribute('id', `vf-tab-${ev.id}`);
          tn.setStyle({
            fillStyle: isRest ? 'transparent' : roleColor,
            strokeStyle: isRest ? 'transparent' : roleColor,
          });

          if (!showScore && !isRest) {
            if (scaffolding.showDegrees && ev.degree) {
              attachAnnotation(
                tn,
                ev.degree,
                getIntervalColor(theme, ev.role),
                Annotation.VerticalJustify.BOTTOM,
                10,
                '700',
              );
            }
            if (scaffolding.showNoteNames && ev.pitch) {
              attachAnnotation(
                tn,
                pitchClassLabel(ev.pitch),
                theme.score.text,
                Annotation.VerticalJustify.BOTTOM,
                9.5,
                '600',
              );
            }
            if (scaffolding.showFingering && ev.finger !== undefined) {
              attachAnnotation(
                tn,
                String(ev.finger),
                theme.score.fingerText,
                Annotation.VerticalJustify.TOP,
                9.5,
                '700',
              );
            }
          }

          tabNotes.push(tn);
          eventIndexToTabNote.set(idx, tn);
        }
      });

      // Group triplets
      const scoreTuplets: Tuplet[] = [];
      const tabTuplets: Tuplet[] = [];
      let i = 0;
      while (i < events.length) {
        if (events[i].duration.triplet) {
          const denom = events[i].duration.denom;
          const groupIndices: number[] = [];
          while (
            i < events.length &&
            events[i].duration.triplet &&
            events[i].duration.denom === denom &&
            groupIndices.length < 3
          ) {
            groupIndices.push(i);
            i++;
          }
          if (groupIndices.length === 3) {
            if (showScore) {
              const group = groupIndices
                .map((gi) => eventIndexToStaveNote.get(gi))
                .filter((n): n is StaveNote => Boolean(n));
              if (group.length === 3) {
                scoreTuplets.push(new Tuplet(group));
              }
            }
            if (showTab) {
              const group = groupIndices
                .map((gi) => eventIndexToTabNote.get(gi))
                .filter((n): n is TabNote => Boolean(n));
              if (group.length === 3) {
                tabTuplets.push(new Tuplet(group));
              }
            }
          }
        } else {
          i++;
        }
      }

      // Format voices together so Score and Tab align vertically
      const voicesToFormat: Voice[] = [];
      let scoreVoice: Voice | null = null;
      let tabVoice: Voice | null = null;

      if (showScore && stave && staveNotes.length > 0) {
        staveNotes.forEach((sn) => sn.setStave(stave));
        scoreVoice = new Voice({
          num_beats: document.time.numerator,
          beat_value: document.time.denominator,
        }).setStrict(false);
        scoreVoice.addTickables(staveNotes);
        scoreVoice.setStave(stave);
        voicesToFormat.push(scoreVoice);
      }

      if (showTab && tabStave && tabNotes.length > 0) {
        tabNotes.forEach((tn) => tn.setStave(tabStave));
        tabVoice = new Voice({
          num_beats: document.time.numerator,
          beat_value: document.time.denominator,
        }).setStrict(false);
        tabVoice.addTickables(tabNotes);
        tabVoice.setStave(tabStave);
        voicesToFormat.push(tabVoice);
      }

      const noteStartX =
        stave && tabStave
          ? Math.max(stave.getNoteStartX(), tabStave.getNoteStartX())
          : (stave ?? tabStave)?.getNoteStartX() ?? 16;
      const noteEndX =
        stave && tabStave
          ? Math.min(stave.getNoteEndX(), tabStave.getNoteEndX())
          : (stave ?? tabStave)?.getNoteEndX() ?? measureWidth - 10;
      const formatWidth = Math.max(60, noteEndX - noteStartX - 18);

      if (voicesToFormat.length > 0) {
        const formatter = new Formatter();
        formatter.joinVoices(voicesToFormat).format(voicesToFormat, formatWidth);

        // Guarantee pixel-exact horizontal pairing between each StaveNote and its TabNote
        // (even when accidentals, dots, or multi-digit fret widths introduce small shifts)
        if (stave && tabStave && scoreVoice && tabVoice) {
          events.forEach((_, idx) => {
            const sn = eventIndexToStaveNote.get(idx);
            const tn = eventIndexToTabNote.get(idx);
            if (!sn || !tn) return;
            const scoreCenter = sn.getAbsoluteX() + sn.getGlyphWidth() / 2;
            const tabCenter = tn.getAbsoluteX() + tn.getWidth() / 2;
            const delta = scoreCenter - tabCenter;
            if (Math.abs(delta) > 0.25) {
              tn.setXShift(tn.getXShift() + delta);
            }
          });
        }
      }

      if (stave && scoreVoice) {
        const beams = Beam.generateBeams(staveNotes, {
          maintain_stem_directions: false,
        });
        beams.forEach((b) =>
          b.setStyle({ fillStyle: theme.score.noteStroke, strokeStyle: theme.score.noteStroke }),
        );
        scoreVoice.draw(context, stave);
        beams.forEach((b) => b.setContext(context).draw());
        scoreTuplets.forEach((t) => t.setContext(context).draw());

        // Ties
        for (let idx = 0; idx < events.length - 1; idx++) {
          if (events[idx].tie) {
            const firstNote = eventIndexToStaveNote.get(idx);
            const nextNote = eventIndexToStaveNote.get(idx + 1);
            if (firstNote && nextNote) {
              const tie = new StaveTie({
                first_note: firstNote,
                last_note: nextNote,
                first_indices: [0],
                last_indices: [0],
              });
              tie.setStyle({ strokeStyle: theme.score.noteStroke, fillStyle: theme.score.noteStroke });
              tie.setContext(context).draw();
            }
          }
        }
      }

      if (tabStave && tabVoice) {
        tabVoice.draw(context, tabStave);
        tabTuplets.forEach((t) => t.setContext(context).draw());

        for (let idx = 0; idx < events.length - 1; idx++) {
          if (events[idx].tie) {
            const firstNote = eventIndexToTabNote.get(idx);
            const nextNote = eventIndexToTabNote.get(idx + 1);
            if (firstNote && nextNote) {
              const tie = new TabTie({
                first_note: firstNote,
                last_note: nextNote,
                first_indices: [0],
                last_indices: [0],
              });
              tie.setStyle({ strokeStyle: theme.score.tabText, fillStyle: theme.score.tabText });
              tie.setContext(context).draw();
            }
          }
        }
      }

      // Draw SVG overlays inside the VexFlow SVG (measure number, 8vb label, chord symbols)
      const svgEl = host.querySelector('svg');
      const eventPositions: Record<string, number> = {};

      if (svgEl) {
        // Style tab fret masks & numbers so VexFlow's clearRect matches the active theme background
        const tabNoteGroups = svgEl.querySelectorAll('.vf-tabnote');
        tabNoteGroups.forEach((group) => {
          const texts = group.querySelectorAll('text');
          const hasVisibleFret = Array.from(texts).some(
            (t) => (t.textContent ?? '').trim().length > 0,
          );
          const rects = group.querySelectorAll('rect');
          rects.forEach((rect) => {
            if (!hasVisibleFret) {
              rect.setAttribute('fill', 'none');
              return;
            }
            const curY = Number.parseFloat(rect.getAttribute('y') ?? '0');
            const curH = Number.parseFloat(rect.getAttribute('height') ?? '6');
            const targetH = Math.max(curH, 12);
            rect.setAttribute('y', String(curY - (targetH - curH) / 2));
            rect.setAttribute('height', String(targetH));
            rect.setAttribute('rx', '3');
            rect.setAttribute('fill', theme.score.bg);
          });
          texts.forEach((el) => {
            el.setAttribute('fill', theme.score.tabText);
            el.setAttribute('font-family', 'JetBrains Mono, monospace');
            el.setAttribute('font-weight', '700');
            el.setAttribute('font-size', '11.5');
          });
        });

        // Tag each note group with data-event-id and capture center X positions
        events.forEach((ev, idx) => {
          const sn = eventIndexToStaveNote.get(idx);
          const tn = eventIndexToTabNote.get(idx);
          const centerX = sn
            ? sn.getAbsoluteX() + sn.getGlyphWidth() / 2
            : tn
              ? tn.getAbsoluteX() + tn.getWidth() / 2
              : noteStartX;
          eventPositions[ev.id] = centerX;

          const scoreNode = svgEl.querySelector(`#vf-vf-score-${ev.id}, #vf-score-${ev.id}`);
          if (scoreNode) scoreNode.setAttribute('data-event-id', ev.id);
          const tabNode = svgEl.querySelector(`#vf-vf-tab-${ev.id}, #vf-tab-${ev.id}`);
          if (tabNode) tabNode.setAttribute('data-event-id', ev.id);
        });

        const svgNs = 'http://www.w3.org/2000/svg';

        // 8vb indicator under bass clef on first measure of row
        if (showScore && isFirstInRow) {
          const octText = window.document.createElementNS(svgNs, 'text');
          octText.setAttribute('x', '14');
          octText.setAttribute('y', String(scoreY + 95));
          octText.setAttribute('fill', theme.score.measureNumber);
          octText.setAttribute('font-family', 'JetBrains Mono, monospace');
          octText.setAttribute('font-size', '9');
          octText.setAttribute('font-style', 'italic');
          octText.setAttribute('font-weight', '700');
          octText.textContent = '8vb';
          svgEl.appendChild(octText);
        }
      }

      setMeta({
        measureIndex: measure.index,
        width: measureWidth,
        height: svgHeight,
        noteStartX,
        noteEndX,
        eventPositions,
      });
    }, [
      document,
      measure,
      isFirstInRow,
      isFirstOverall,
      measureWidth,
      svgHeight,
      showScore,
      showTab,
      numStrings,
      vexKeySig,
      scaffolding.showNoteNames,
      scaffolding.showDegrees,
      scaffolding.showFingering,
      theme,
    ]);

    // Lightweight 60fps active-note highlight directly on SVG elements (no VexFlow re-render)
    useEffect(() => {
      const host = containerRef.current;
      if (!host) return;
      const svgEl = host.querySelector('svg');
      if (!svgEl) return;

      const prevHighlighted = svgEl.querySelectorAll('[data-epart-active="true"]');
      prevHighlighted.forEach((el) => {
        el.removeAttribute('data-epart-active');
        (el as SVGElement).style.filter = '';
      });

      if (!activeEventId || !isCurrentMeasure) return;

      const targets = svgEl.querySelectorAll(`[data-event-id="${activeEventId}"]`);
      targets.forEach((el) => {
        el.setAttribute('data-epart-active', 'true');
        (el as SVGElement).style.filter = `drop-shadow(0 0 6px ${theme.score.activeNote})`;
      });
    }, [activeEventId, isCurrentMeasure, theme.score.activeNote]);

    // Compute smooth cursor X inside the measure
    const cursorX = useMemo(() => {
      if (!meta || !isCurrentMeasure) return null;
      if (activeEventId && meta.eventPositions[activeEventId] !== undefined) {
        return meta.eventPositions[activeEventId];
      }
      const totalBeats = document.time.quarterBeats || 4;
      const clampedBeat = Math.max(0, Math.min(totalBeats, activeBeat));
      return meta.noteStartX + (clampedBeat / totalBeats) * Math.max(20, meta.noteEndX - meta.noteStartX);
    }, [meta, isCurrentMeasure, activeEventId, activeBeat, document.time.quarterBeats]);

    const resolvedHarmonicFunctions = useMemo<Array<HarmonicFunctionInfo | undefined>>(() => {
      if (measure.chords.length === 0) return [];
      const nextMeasure =
        document.measures.length > 1
          ? document.measures[(measure.index + 1) % document.measures.length]
          : undefined;
      return measure.chords.map((seg, idx) => {
        if (seg.harmonicFunction) return seg.harmonicFunction;
        if (!document.key) return undefined;
        const nextSymbol =
          measure.chords[idx + 1]?.symbol ?? nextMeasure?.chords[0]?.symbol;
        return analyzeChordFunction(seg.symbol, document.key, nextSymbol);
      });
    }, [document.key, document.measures, measure.chords, measure.index]);

    const showHeaderChords =
      measure.chords.length > 0 &&
      (scaffolding.showChordsAndTips ||
        (scaffolding.showHarmonicFunction &&
          resolvedHarmonicFunctions.some((fn) => Boolean(fn))));

    return (
      <div
        className={`score-measure-wrapper${inLoop ? ' in-loop' : ''}${
          isCurrentMeasure ? ' is-current' : ''
        }`}
        style={{ width: measureWidth }}
        onClick={(e) => onMeasureClick(measure.index, e.shiftKey)}
        title={
          measure.tip
            ? `Compasso ${measure.number}: ${measure.tip}`
            : `Compasso ${measure.number} — Clique para definir loop`
        }
      >
        <div className="score-measure-header">
          <span className="score-measure-num" title={`Compasso ${measure.number}`}>
            C.{measure.number}
          </span>

          {measure.section && (
            <span className="score-measure-section">{measure.section}</span>
          )}

          {showHeaderChords && (
            <div
              className="score-chord-strip"
              style={{
                gridTemplateColumns: measure.chords
                  .map((seg) => `${Math.max(0.5, seg.durationBeats)}fr`)
                  .join(' '),
              }}
            >
              {measure.chords.map((seg, idx) => {
                const segActive =
                  isCurrentMeasure &&
                  activeBeat >= seg.startBeat - 1e-4 &&
                  activeBeat < seg.startBeat + seg.durationBeats - 1e-4;
                const fn = resolvedHarmonicFunctions[idx];
                const fnColor = fn ? getHarmonicFunctionColor(theme, fn.category) : undefined;
                return (
                  <div key={idx} className="score-chord-item">
                    {scaffolding.showChordsAndTips && (
                      <span
                        className={`score-chord-symbol${segActive ? ' active-chord' : ''}`}
                      >
                        {seg.symbol}
                      </span>
                    )}
                    {scaffolding.showHarmonicFunction && fn && fnColor && (
                      <span
                        className="score-roman-badge"
                        style={{
                          color: fnColor,
                          borderColor: fnColor,
                        }}
                        title={`${fn.roman} · ${fn.label}: ${fn.description}`}
                      >
                        {fn.roman}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="score-measure-svg-host">
          <div ref={containerRef} />
          {cursorX !== null && (isPlaying || activeEventId !== null) && (
            <div
              style={{
                position: 'absolute',
                top: 6,
                bottom: 8,
                left: cursorX,
                width: 2.5,
                borderRadius: 2,
                background: theme.score.cursor,
                boxShadow: `0 0 10px ${theme.score.cursor}`,
                pointerEvents: 'none',
                transform: 'translateX(-1px)',
              }}
            />
          )}
        </div>
      </div>
    );
  },
);

SingleMeasureSvg.displayName = 'SingleMeasureSvg';

export const ScoreView: React.FC<ScoreViewProps> = ({
  document,
  scaffolding,
  activeMeasureIndex,
  activeBeat,
  activeEventId,
  isPlaying,
  loopEnabled,
  loopStart,
  loopEnd,
  onMeasureClick,
  onResetLoop,
}) => {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const currentMeasureRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState(960);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setViewportWidth(Math.max(480, el.clientWidth - 36));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Smooth auto-scroll on longer chord charts (12/16/24/32 bars) while playing
  useEffect(() => {
    if (!isPlaying || document.measures.length <= 8) return;
    currentMeasureRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeMeasureIndex, isPlaying, document.measures.length]);

  const hasWrittenNotes = useMemo(
    () => document.measures.some((m) => m.events.length > 0),
    [document],
  );

  // Compute responsive measures per row for VexFlow mode
  const measuresPerRow = useMemo(() => {
    const maxEvents = Math.max(4, ...document.measures.map((m) => m.events.length));
    const minMeasureWidth = maxEvents >= 12 ? 360 : maxEvents >= 8 ? 270 : 220;
    return Math.max(1, Math.min(4, Math.floor(viewportWidth / minMeasureWidth)));
  }, [document.measures, viewportWidth]);

  const rows = useMemo(() => {
    const result: ResolvedMeasure[][] = [];
    for (let i = 0; i < document.measures.length; i += measuresPerRow) {
      result.push(document.measures.slice(i, i + measuresPerRow));
    }
    return result;
  }, [document.measures, measuresPerRow]);

  const isPartialLoop =
    loopEnabled && (loopStart > 0 || loopEnd < document.measures.length - 1);

  return (
    <section className="panel-card">
      <div className="panel-card-header">
        <div className="panel-card-title">
          <span>
            {hasWrittenNotes
              ? scaffolding.showScore && scaffolding.showTab
                ? 'Partitura (Clave de Fá 8vb) + Tablatura'
                : scaffolding.showScore
                  ? 'Partitura (Clave de Fá 8vb)'
                  : scaffolding.showTab
                    ? `Tablatura (${document.instrumentProfile.strings.length} cordas)`
                    : 'Grade de Compassos'
              : 'Grade Harmônica (Modo Backing)'}
          </span>
          {isPartialLoop && (
            <span className="badge badge-backing">
              Loop: C.{loopStart + 1} → C.{loopEnd + 1}
            </span>
          )}
        </div>
        <div className="panel-controls">
          <span
            style={{
              fontSize: 11,
              color: theme.ui.textMuted,
            }}
          >
            Clique nos compassos para selecionar trecho de loop (Shift+clique para fim)
          </span>
          {isPartialLoop && (
            <button type="button" className="btn btn-sm" onClick={onResetLoop}>
              Limpar loop
            </button>
          )}
        </div>
      </div>

      <div className="score-viewport" ref={containerRef}>
        {!hasWrittenNotes || (!scaffolding.showScore && !scaffolding.showTab) ? (
          <div
            className={`backing-chart-grid${
              document.measures.length >= 8 ? ' is-realbook-4col' : ''
            }`}
          >
            {document.measures.map((measure) => {
              const isCurrent = measure.index === activeMeasureIndex;
              const inLoop =
                loopEnabled &&
                measure.index >= loopStart &&
                measure.index <= loopEnd;
              const beatCount = document.time.numerator;
              const activeBeatSlot = isCurrent
                ? Math.floor(activeBeat / document.time.beatUnitQuarter)
                : -1;

              return (
                <React.Fragment key={measure.index}>
                  {measure.section && (
                    <div className="backing-section-divider">
                      <span className="backing-section-tag">{measure.section}</span>
                      <span className="backing-section-line" />
                    </div>
                  )}
                  <div
                    ref={isCurrent ? currentMeasureRef : undefined}
                    className={`backing-measure-cell${inLoop ? ' in-loop' : ''}${
                      isCurrent ? ' is-current' : ''
                    }`}
                    onClick={(e) => onMeasureClick(measure.index, e.shiftKey)}
                  >
                    <div className="backing-measure-num">
                      <span>Compasso {measure.number}</span>
                      {inLoop && (
                        <span
                          style={{
                            color: theme.score.loopBorder,
                            fontWeight: 700,
                          }}
                        >
                          LOOP
                        </span>
                      )}
                    </div>

                    <div className="backing-chord-row">
                      {measure.chords.length > 0 ? (
                        measure.chords.map((seg, idx) => {
                          const segActive =
                            isCurrent &&
                            activeBeat >= seg.startBeat - 1e-4 &&
                            activeBeat < seg.startBeat + seg.durationBeats - 1e-4;
                          const fn = seg.harmonicFunction;
                          const fnColor = fn
                            ? getHarmonicFunctionColor(theme, fn.category)
                            : undefined;
                          return (
                            <div key={idx} className="backing-chord-item">
                              <div className="backing-chord-headline">
                                <div
                                  className={`backing-chord-symbol${
                                    segActive ? ' active-chord' : ''
                                  }`}
                                >
                                  {seg.symbol}
                                </div>
                                {scaffolding.showHarmonicFunction && fn && fnColor && (
                                  <span
                                    className="backing-roman-badge"
                                    style={{
                                      color: fnColor,
                                      borderColor: fnColor,
                                    }}
                                    title={`${fn.roman} · ${fn.label}: ${fn.description}`}
                                  >
                                    {fn.roman}
                                  </span>
                                )}
                              </div>
                              {scaffolding.showHarmonicFunction && fn && fnColor && (
                                <div
                                  className="backing-function-label"
                                  style={{ color: fnColor }}
                                >
                                  {fn.label}
                                </div>
                              )}
                              {scaffolding.showChordsAndTips && seg.scale && (
                                <div className="backing-scale-label">{seg.scale}</div>
                              )}
                            </div>
                          );
                        })
                      ) : (
                        <div className="backing-chord-symbol">—</div>
                      )}
                    </div>

                    <div
                      className="backing-beats-bar"
                      style={{ gridTemplateColumns: `repeat(${beatCount}, 1fr)` }}
                    >
                      {Array.from({ length: beatCount }, (_, bIdx) => (
                        <div
                          key={bIdx}
                          className={`backing-beat-pip${
                            isCurrent && isPlaying && activeBeatSlot === bIdx ? ' active' : ''
                          }`}
                        />
                      ))}
                    </div>

                    {scaffolding.showChordsAndTips && measure.tip && (
                      <div
                        style={{
                          fontSize: 11,
                          lineHeight: 1.4,
                          color: theme.score.tipText,
                          marginTop: 2,
                        }}
                      >
                        {measure.tip}
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        ) : (
          <div className="score-measures-grid">
            {rows.map((row, rowIdx) => {
              const firstBonus = 58;
              const baseWidth = Math.floor(
                (viewportWidth - (row.length > 1 ? firstBonus : 0)) / row.length,
              );
              return (
                <div
                  key={rowIdx}
                  style={{
                    display: 'flex',
                    width: '100%',
                    alignItems: 'flex-start',
                    marginBottom: 8,
                  }}
                >
                  {row.map((measure, colIdx) => {
                    const isFirstInRow = colIdx === 0;
                    const width =
                      row.length > 1 && isFirstInRow ? baseWidth + firstBonus : baseWidth;
                    const inLoop =
                      loopEnabled &&
                      measure.index >= loopStart &&
                      measure.index <= loopEnd;
                    return (
                      <SingleMeasureSvg
                        key={measure.index}
                        document={document}
                        measure={measure}
                        isFirstInRow={isFirstInRow}
                        isFirstOverall={measure.index === 0}
                        measureWidth={Math.max(180, width)}
                        scaffolding={scaffolding}
                        theme={theme}
                        isCurrentMeasure={measure.index === activeMeasureIndex}
                        isPlaying={isPlaying}
                        activeBeat={activeBeat}
                        activeEventId={activeEventId}
                        inLoop={inLoop}
                        onMeasureClick={onMeasureClick}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
