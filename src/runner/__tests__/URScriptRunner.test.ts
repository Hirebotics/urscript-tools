import 'jest';

import childProcess from 'child_process';
import getPort from 'get-port';
import { AddressInfo, createServer, Server, Socket } from 'net';

import { URScriptRunner } from '../URScriptRunner';

// A controller container is already running, so launch() never runs `docker run`.
jest.mock('../../util/docker', () => ({
  getDockerContainerId: () => 'abc123',
  getDockerHost: async () => 'localhost',
}));

const newRunner = () =>
  new URScriptRunner({
    host: 'localhost',
    port: 30001,
    controller: {
      autoLaunch: true,
      autoStop: false,
      controllerVersion: '5.17.0',
    },
  });

/** Answers `docker inspect` with the controller's primary port published on the given host port. */
const publishPrimaryPort = (port: number) =>
  jest
    .spyOn(childProcess, 'execSync')
    .mockReturnValue(
      Buffer.from(JSON.stringify({ '30001/tcp': [{ HostPort: port }] }))
    );

const listen = (onConnection: (socket: Socket) => void): Promise<Server> =>
  new Promise((resolve) => {
    const server = createServer(onConnection);
    server.listen(0, 'localhost', () => resolve(server));
  });

const close = (server: Server): Promise<void> =>
  new Promise((resolve) => server.close(() => resolve()));

describe('URScriptRunner', () => {
  let server: Server | undefined;

  afterEach(async () => {
    jest.restoreAllMocks();
    if (server) {
      await close(server);
      server = undefined;
    }
  });

  test('launch waits for the controller to send a message, not just to accept a connection', async () => {
    // Docker accepts and drops connections until the controller listens, as the first connection here does.
    let connections = 0;
    server = await listen((socket) => {
      connections++;
      if (connections === 1) {
        socket.destroy();
      } else {
        socket.end('version');
      }
    });
    publishPrimaryPort((server.address() as AddressInfo).port);

    await expect(newRunner().launch()).resolves.toBe(true);
    expect(connections).toBe(2);
  });

  test('send rejects, rather than crashing the process, when the controller cannot be reached', async () => {
    const runner = newRunner();
    // Nothing listens on this port.
    (runner as any).primaryPort = await getPort();

    // localhost resolves to both ::1 and 127.0.0.1, so Node reports one error for both, with an empty message.
    await expect(
      (runner as any).sendToController('textmsg("hi")')
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });
});
