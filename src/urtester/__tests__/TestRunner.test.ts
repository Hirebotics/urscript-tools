import 'jest';

import getPort from 'get-port';
import { createConnection } from 'net';
import { Subject } from 'rxjs';

import { RealtimeMessage } from '../../client/realtime/realtime-client.types';
import { RTERobotRuntimeExceptionMessage } from '../../client/realtime/rte/messages/RTERobotMessage';
import { RTEMessageSource } from '../../client/realtime/rte/rte.types';
import { IScriptRunner } from '../../runner/types';
import { TestRunner } from '../TestRunner';

const test1 = { file: 'first.test.script', code: '', group: 'g' };
const test2 = { file: 'second.test.script', code: '', group: 'g' };

/** A script runner whose controller takes every script and runs none of them. */
const silentController = (
  overrides: Partial<IScriptRunner> = {}
): IScriptRunner => ({
  send: jest.fn().mockResolvedValue(undefined),
  launch: jest.fn().mockResolvedValue(true),
  shutdown: jest.fn().mockResolvedValue(undefined),
  isRunning: jest.fn().mockResolvedValue(true),
  getRealtimeClientObservable: () => new Subject<never>(),
  getConfig: () => ({
    host: 'localhost',
    port: 30001,
    controller: {
      autoLaunch: true,
      autoStop: false,
      controllerVersion: '5.17.0',
    },
  }),
  ...overrides,
});

/** Reports a finished test to the result server, as the test framework script does. */
const reportComplete = (port: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const socket = createConnection({ host: 'localhost', port }, () =>
      socket.end('type&&&EXECUTION_COMPLETE$^', () => resolve())
    );
    socket.on('error', reject);
  });

describe('TestRunner', () => {
  let testRunner: TestRunner | undefined;

  afterEach(async () => {
    await testRunner?.stop();
    testRunner = undefined;
  });

  test('run fails a test the controller never starts, after one that passed', async () => {
    const port = await getPort();
    testRunner = new TestRunner({
      runner: silentController(),
      port,
      executionTimeout: 50,
    });

    const first = testRunner.run(test1);
    // run() sends the script, then waits for results, so the report has to come after the send.
    await new Promise((resolve) => setImmediate(resolve));
    await reportComplete(port);
    await expect(first).resolves.toEqual([]);

    await expect(testRunner.run(test2)).rejects.toBe(
      'execution timed out - 50ms'
    );
  });

  test('run fails as soon as the script crashes, without waiting for the time limit', async () => {
    const messages = new Subject<RealtimeMessage>();
    testRunner = new TestRunner({
      runner: silentController({ getRealtimeClientObservable: () => messages }),
      port: await getPort(),
      executionTimeout: 60000,
    });

    const run = testRunner.run(test1);
    // run() sends the script, then waits for results, so the crash has to come after the send.
    await new Promise((resolve) => setImmediate(resolve));
    messages.next(
      new RTERobotRuntimeExceptionMessage(
        RTEMessageSource.CONTROLLER,
        12,
        30,
        'XMLRPC: Failed with exception'
      )
    );

    await expect(run).rejects.toBe(
      'test failed - runtime error at line 12, column 30: XMLRPC: Failed with exception'
    );
  });

  test('run fails when the controller does not start', async () => {
    const runner = silentController({
      launch: jest.fn().mockResolvedValue(false),
    });
    testRunner = new TestRunner({
      runner,
      port: await getPort(),
      executionTimeout: 50,
    });

    await expect(testRunner.run(test1)).rejects.toThrow(
      'failed to launch controller'
    );
    expect(runner.send).not.toHaveBeenCalled();
  });
});
