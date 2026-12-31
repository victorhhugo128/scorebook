#!/usr/bin/env node
import { Command, InvalidArgumentError } from 'commander';
import {
  BACKING_STYLE_LIST,
  INSTRUMENT_IDS,
  type BackingStyle,
  type CompInstrument,
  type InstrumentId,
} from '@epart/core';
import {
  failure,
  runFromChordsCommand,
  runInfoCommand,
  runMidiInspectCommand,
  runValidateCommand,
} from './commands.js';

type Result = { exitCode: number; output: string };

/**
 * Runs a command and shows its result. Errors go apart from the rest, unless they are in JSON or
 * are what `validate` was asked to look for.
 */
function show(json: boolean | undefined, command: () => Result): void {
  let result: Result;
  try {
    result = command();
  } catch (error) {
    result = failure(error instanceof Error ? error.message : String(error), json);
  }
  if (result.exitCode === 0 || json || 'reports' in result) console.log(result.output);
  else console.error(result.output);
  process.exitCode = result.exitCode;
}

const wholeFrom = (lowest: number) => (text: string) => {
  const value = Number(text.trim() || Number.NaN);
  if (Number.isInteger(value) && value >= lowest) return value;
  throw new InvalidArgumentError(`Expected a whole number from ${lowest} up.`);
};

function parseBpm(text: string): number {
  const value = Number(text.trim() || Number.NaN);
  if (Number.isFinite(value) && value > 0) return value;
  throw new InvalidArgumentError('Expected a number above zero.');
}

const program = new Command();

program
  .name('epart')
  .description('e-partitura CLI — validador, importador de cifras/MIDI e utilitários para .epart.yaml')
  .version('0.1.0')
  // Inherited by the commands. An argument too many is an option that was lost on the way here
  .allowExcessArguments(false);

program
  .command('validate')
  .description('Valida um arquivo .epart.yaml ou uma pasta de estudos')
  .argument('<target>', 'Arquivo .epart.yaml ou pasta')
  .option('--json', 'Retorna resultado em JSON estruturado')
  .action((target: string, opts: { json?: boolean }) =>
    show(opts.json, () => runValidateCommand(target, opts)),
  );

program
  .command('from-chords')
  .description('Converte uma progressão de cifras em um arquivo .epart.yaml (mode: backing)')
  .argument('<progression>', 'Progressão de acordes (ex.: "| Dm7 | G7 | Cmaj7 | A7 |")')
  .option('--key <key>', 'Tonalidade (ex.: C, G, Bb, Am)')
  .option('--instrument <id>', `Instrumento (${INSTRUMENT_IDS.join(' | ')})`, 'bass_5_beadg')
  .option(
    '--style <style>',
    `Estilo de acompanhamento (${BACKING_STYLE_LIST.map(({ id }) => id).join(' | ')})`,
    'pop_rock',
  )
  .option('--comp <comp>', 'Instrumento harmônico (rhodes | acoustic_guitar | none)')
  .option('--tempo <bpm>', 'Andamento padrão em BPM (sem ela, o do estilo)', parseBpm)
  .option('--time <sig>', 'Fórmula de compasso, ex.: 4/4, 3/4, 6/8 (sem ela, a do estilo)')
  .option('--title <title>', 'Título do estudo')
  .option('--out <file>', 'Salva o .epart.yaml no caminho informado, se ainda não existir')
  .option('--force', 'Com --out, sobrescreve o arquivo se ele já existir')
  .action(
    (
      progression: string,
      opts: {
        key?: string;
        instrument: InstrumentId;
        style: BackingStyle;
        comp?: CompInstrument;
        tempo?: number;
        time?: string;
        title?: string;
        out?: string;
        force?: boolean;
      },
    ) => show(false, () => runFromChordsCommand(progression, opts)),
  );

program
  .command('midi-inspect')
  .description('Inspeciona um arquivo .mid e gera resumo compacto de faixas, acordes e linha de baixo')
  .argument('<file>', 'Caminho do arquivo .mid')
  .option('--track <n>', 'Índice (0-based) da faixa de baixo', wholeFrom(0))
  .option('--max-measures <n>', 'Limita a quantidade de compassos', wholeFrom(1))
  .option('--out <file>', 'Salva o resumo no arquivo informado, se ainda não existir')
  .option('--force', 'Com --out, sobrescreve o arquivo se ele já existir')
  .option('--json', 'Retorna resultado em JSON estruturado')
  .action(
    (
      file: string,
      opts: { track?: number; maxMeasures?: number; out?: string; force?: boolean; json?: boolean },
    ) => show(opts.json, () => runMidiInspectCommand(file, opts)),
  );

program
  .command('info')
  .description('Exibe resumo de compassos, acordes, extensão de notas e casas usadas')
  .argument('<file>', 'Arquivo .epart.yaml')
  .option('--json', 'Retorna resumo em JSON')
  .action((file: string, opts: { json?: boolean }) =>
    show(opts.json, () => runInfoCommand(file, opts)),
  );

program.parse();
