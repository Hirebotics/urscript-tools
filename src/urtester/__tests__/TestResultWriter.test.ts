import 'jest';

import { TestResultWriter } from '../TestResultWriter';

describe('TestResultWriter', () => {
  afterEach(() => jest.restoreAllMocks());

  test('writeResults prints the group, the file, then one table row per result', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

    await new TestResultWriter().writeResults(
      { group: 'motion', file: 'motion.test.script', code: '' },
      [
        { name: 'test_moves_home', status: 'passed', message: 'ok' },
        { name: 'test_stops\x07', status: 'failed', message: 'expected 1' },
      ]
    );

    // chalk adds color codes only when the terminal supports them
    const printed = log.mock.calls.map(([line]) =>
      String(line).replace(/\x1b\[[0-9;]*m/g, '')
    );

    expect(printed).toEqual([
      '\nmotion',
      '\nmotion.test.script',
      [
        '┌─────────────────┬────────┬────────────┐',
        '│ test_moves_home │ passed │ ok         │',
        '├─────────────────┼────────┼────────────┤',
        '│ test_stops      │ failed │ expected 1 │',
        '└─────────────────┴────────┴────────────┘',
        '',
      ].join('\n'),
    ]);
  });
});
