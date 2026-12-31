import { describe, expect, it } from 'vitest';
import { getInstrument } from '../instruments.js';
import { seededRandom } from '../random.js';
import type { InstrumentId } from '../types.js';
import {
  BEAT_PARTS,
  EAR_RHYTHMS,
  EAR_SKILLS,
  earItemsAt,
  EAR_STEPS,
  getEarItem,
  maxEarLevel,
  type EarSkill,
} from './items.js';
import { createEarQuestion, gradeEarAnswer, phraseRange, type EarQuestion } from './question.js';
import {
  earAnswerNotes,
  earChordNames,
  earNoteNames,
  earResolution,
  earSound,
  earSoundLength,
  placeEarNotes,
} from './sound.js';

const INSTRUMENTS: InstrumentId[] = ['bass_4_eadg', 'bass_5_beadg', 'electric_guitar_6', 'piano_88'];

/** Asks about every item of every level, a few times each. */
function everyQuestion(
  skill: EarSkill,
  times: number,
  check: (question: EarQuestion, item: string, level: number, instrument: InstrumentId) => void,
) {
  const rng = seededRandom(7);
  for (let level = 1; level <= maxEarLevel(skill); level++) {
    for (const item of earItemsAt(skill, level)) {
      for (let i = 0; i < times; i++) {
        const instrument = INSTRUMENTS[i % INSTRUMENTS.length];
        const question = createEarQuestion({ skill, level, item, rng, instrument, chordStyle: 'random' });
        check(question, item, level, instrument);
      }
    }
  }
}

describe('ear training items', () => {
  it.each(EAR_SKILLS)('%s: brings in each item once, all with their own names', (skill) => {
    const items = earItemsAt(skill, maxEarLevel(skill));
    expect(new Set(items).size).toBe(items.length);
    expect(new Set(items.map((id) => getEarItem(skill, id).name)).size).toBe(items.length);
    expect(earItemsAt(skill, 1)).toEqual(EAR_STEPS[skill][0].adds);
    expect(earItemsAt(skill, 0)).toEqual(earItemsAt(skill, 1));
    expect(earItemsAt(skill, 99)).toEqual(items);
  });

  it('covers the twelve intervals in the three directions and the twelve degrees in both modes', () => {
    expect(earItemsAt('intervals', 99)).toHaveLength(36);
    expect(earItemsAt('degrees', 99)).toHaveLength(24);
  });

  it('fills exactly one beat with each rhythm, struck at moments of its own', () => {
    expect(earItemsAt('rhythm', 99).sort()).toEqual(EAR_RHYTHMS.map((r) => r.id).sort());
    const moments = EAR_RHYTHMS.map(({ figures }) => {
      let at = 0;
      const struck: number[] = [];
      for (const { parts, rest } of figures) {
        if (!rest) struck.push(at);
        at += parts;
      }
      expect(at).toBe(BEAT_PARTS);
      return struck.join(' ');
    });
    expect(new Set(moments).size).toBe(EAR_RHYTHMS.length);
  });
});

describe('ear training questions', () => {
  it.each(EAR_SKILLS.filter((s) => s !== 'phrases'))(
    '%s: offers the right answer once and nothing unknown',
    (skill) => {
      everyQuestion(skill, 4, (question, item, level) => {
        const known = earItemsAt(skill, level);
        expect(question.answer).toContain(item);
        expect(new Set(question.options).size).toBe(question.options.length);
        expect(question.options.length).toBeGreaterThan(0);
        for (const id of question.answer) expect(question.options).toContain(id);
        for (const id of question.options) expect(known).toContain(id);
        expect(gradeEarAnswer(question, question.answer).right).toBe(true);
        // No other single choice is right
        if (question.answer.length === 1) {
          const right = question.options.filter((id) => gradeEarAnswer(question, [id]).right);
          expect(right).toEqual(question.answer);
        }
      });
    },
  );

  it('tells every choice of a question apart by its sound', () => {
    for (const skill of ['intervals', 'degrees', 'chords'] as const) {
      everyQuestion(skill, 1, (question) => {
        const sounds = question.options.map((id) => JSON.stringify(earSound(question, [id])));
        expect(new Set(sounds).size).toBe(sounds.length);
      });
    }
  });

  it('writes progressions of four chords that really move', () => {
    let repeated = 0;
    let total = 0;
    everyQuestion('progressions', 12, (question) => {
      expect(question.answer).toHaveLength(4);
      expect(new Set(question.answer).size).toBeGreaterThan(1);
      const [a, b, c, d] = question.answer;
      total += 1;
      if (a === c && b === d) repeated += 1;
    });
    // The pattern used when the generator finds nothing must stay an exception
    expect(repeated / total).toBeLessThan(0.15);
  });

  it('writes phrases that fit the instrument and use only known moves', () => {
    everyQuestion('phrases', 12, (question, item, level, instrument) => {
      const notes = earAnswerNotes(question, question.answer);
      const { low, high } = phraseRange(instrument);
      expect(notes).toHaveLength(EAR_STEPS.phrases[level - 1].length!);
      expect(Math.min(...notes)).toBeGreaterThanOrEqual(low);
      expect(Math.max(...notes)).toBeLessThanOrEqual(high);
      const { outcomes, right } = gradeEarAnswer(question, question.answer);
      expect(right).toBe(true);
      expect(outcomes.map((o) => o.item)).toContain(item);
      for (const outcome of outcomes) expect(earItemsAt('phrases', level)).toContain(outcome.item);
    });
  });

  it('writes measures that move, with at most one silent beat', () => {
    everyQuestion('rhythm', 12, (question) => {
      expect(question.answer).toHaveLength(4);
      expect(new Set(question.answer).size).toBeGreaterThan(1);
      expect(question.answer.filter((id) => id === 'rest').length).toBeLessThan(2);
    });
  });

  it('is the same for the same seed', () => {
    const draw = () =>
      createEarQuestion({
        skill: 'progressions',
        level: 3,
        item: 'major:ii',
        rng: seededRandom(42),
        instrument: 'bass_5_beadg',
      });
    expect(draw()).toEqual(draw());
  });
});

describe('grading', () => {
  it('says what a chord of the progression was taken for', () => {
    const question: EarQuestion = {
      skill: 'progressions',
      mode: 'major',
      tonic: 0,
      answer: ['major:I', 'major:V', 'major:vi', 'major:IV'],
      options: ['major:I', 'major:IV', 'major:V', 'major:vi'],
    };
    const grade = gradeEarAnswer(question, ['major:I', 'major:V', 'major:IV', 'major:IV']);
    expect(grade.right).toBe(false);
    expect(grade.marks).toEqual([true, true, false, true]);
    expect(grade.outcomes[2]).toEqual({ item: 'major:vi', right: false, chosen: 'major:IV' });
  });

  it('judges a phrase by its moves, up to the first wrong note', () => {
    const question: EarQuestion = {
      skill: 'phrases',
      first: 40,
      preferFlats: false,
      answer: ['42', '45', '40'],
      options: [],
    };
    expect(gradeEarAnswer(question, ['42', '46', '40'])).toEqual({
      right: false,
      marks: [true, false, true],
      outcomes: [
        { item: '+2', right: true },
        { item: '+3', right: false, chosen: '+4' },
      ],
    });
    // The same note in another octave is another note
    expect(gradeEarAnswer(question, ['54', '45', '40']).outcomes).toEqual([
      { item: '+2', right: false, chosen: '+14' },
    ]);
    expect(getEarItem('phrases', '+14').name).toBe('2ª maior e 8ª subindo');
    expect(getEarItem('phrases', '0').name).toBe('Nota repetida');
  });
});

describe('ear training sound', () => {
  it.each(EAR_SKILLS)('%s: stays in a range that small speakers can play', (skill) => {
    everyQuestion(skill, 4, (question, _item, _level, instrument) => {
      for (const playback of ['normal', 'slow', 'focus'] as const) {
        const notes = earSound(question, question.answer, playback);
        expect(notes.length).toBeGreaterThan(0);
        expect(earSoundLength(notes)).toBeLessThan(11);
        for (const { midi, start, duration, part } of notes) {
          expect(start).toBeGreaterThanOrEqual(0);
          expect(duration).toBeGreaterThan(0);
          const lowest = part === 'bass' ? 33 : skill === 'phrases' ? phraseRange(instrument).low : 48;
          expect(midi).toBeGreaterThanOrEqual(lowest);
          expect(midi).toBeLessThanOrEqual(80);
        }
      }
    });
  });

  it('counts a measure and strikes the rhythm on the beats of the next one', () => {
    const question: EarQuestion = {
      skill: 'rhythm',
      midi: 60,
      bpm: 60,
      answer: ['offbeat', 'quarter', 'rest', 'triplet'],
      options: [],
    };
    const starts = (part: string, playback?: 'slow' | 'focus') =>
      earSound(question, question.answer, playback)
        .filter((n) => n.part === part)
        .map((n) => Math.round(n.start * 100) / 100);
    expect(starts('click')).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(starts('melody')).toEqual([4.5, 5, 7, 7.33, 7.67]);
    expect(starts('click', 'focus')).toEqual([0, 1, 2, 3]);
    expect(starts('melody', 'focus')).toEqual([0.5, 1, 3, 3.33, 3.67]);
    expect(starts('melody', 'slow')[0]).toBe(6.75);
  });

  it('walks a degree home', () => {
    const degree = (id: string): EarQuestion => ({
      skill: 'degrees',
      mode: 'major',
      tonic: 60,
      answer: [id],
      options: [id],
    });
    expect(earResolution(degree('major5'))!.map((n) => n.midi)).toEqual([65, 64, 62, 60]);
    expect(earResolution(degree('major11'))!.map((n) => n.midi)).toEqual([71, 72]);
    expect(earResolution(degree('major0'))).toBeNull();
  });

  it('spells the notes by their distance to the root', () => {
    const chord: EarQuestion = {
      skill: 'chords',
      root: 60,
      broken: false,
      answer: ['half'],
      options: ['half'],
    };
    expect(earNoteNames(chord, ['half'])).toEqual(['C', 'Eb', 'Gb', 'Bb']);
    const down: EarQuestion = {
      skill: 'intervals',
      direction: 'down',
      root: 60,
      answer: ['down3'],
      options: ['down3'],
    };
    expect(earNoteNames(down, ['down3'])).toEqual(['C', 'A']);
  });

  it('writes augmented and diminished chords in thirds', () => {
    const spell = (id: string, root: number) =>
      earNoteNames({ skill: 'chords', root, broken: false, answer: [id], options: [id] }, [id]).join(' ');
    expect(spell('aug', 60)).toBe('C E G#');
    expect(spell('aug', 55)).toBe('G B D#');
    expect(spell('dim7', 59)).toBe('B D F Ab');
    expect(spell('dim7', 52)).toBe('E G Bb Db');
    // Bbb would be harder to read
    expect(spell('dim7', 60)).toBe('C Eb Gb A');
  });

  it('names the chords in the key of the question', () => {
    const question: EarQuestion = {
      skill: 'progressions',
      mode: 'major',
      tonic: 3,
      answer: ['major:I', 'major:V/ii', 'major:ii', 'major:bVII'],
      options: [],
    };
    expect(earChordNames(question, question.answer)).toEqual(['Eb', 'C7', 'Fm', 'Db']);
    const minor: EarQuestion = { ...question, mode: 'minor', tonic: 9 };
    expect(earChordNames(minor, ['minor:i', 'minor:ii', 'minor:VI'])).toEqual(['Am', 'Bdim', 'F']);
  });

  it('puts every answer on the instrument, at the pitch it says', () => {
    for (const skill of EAR_SKILLS) {
      if (skill === 'progressions' || skill === 'rhythm') continue;
      everyQuestion(skill, 4, (question, _item, _level, instrument) => {
        const wrong = question.options.length > 0 ? [question.options[0]] : question.answer;
        const profile = getInstrument(instrument);
        for (const notes of placeEarNotes(question, [question.answer, wrong], instrument)) {
          for (const { midi, position } of notes) {
            if (profile.strings.length === 0) {
              expect(midi).toBeGreaterThanOrEqual(profile.range.low);
              continue;
            }
            const string = profile.strings.find((s) => s.name === position?.string)!;
            expect(string.openMidi + position!.fret).toBe(midi);
            // The neck is drawn up to the 20th fret
            expect(position!.fret).toBeLessThanOrEqual(20);
          }
        }
      });
    }
  });
});
