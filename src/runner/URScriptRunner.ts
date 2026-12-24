import childProcess, { ChildProcessWithoutNullStreams } from 'child_process';
import getPort from 'get-port';
import { createConnection } from 'net';
import * as Rx from 'rxjs';
import { getDockerContainerId } from '../util/docker';
import { logger } from '../util/logger';
import {
  IScriptRunner,
  IScriptRunnerConfig,
  IURScriptMessageHandler,
} from './types';
import { URScriptMessageHandler } from './URScriptMessageHandler';
import { RTEClientImpl } from '../client/realtime/rte/rte.client';
import { RealtimeMessage } from '../client/realtime/realtime-client.types';

/** How long a launched controller gets to start. URSim under emulation, as on an Apple Silicon Mac, takes the longest. */
const CONTROLLER_START_TIMEOUT_MS = 120000;

/** How long each check for a started controller waits, and the pause between checks. */
const CONTROLLER_CHECK_INTERVAL_MS = 1000;

/** The simulator image a controller launches from when the config doesn't name one. */
const DEFAULT_IMAGE = 'hirebotics/ursim';

/** The real time a controller takes for each of its 2 ms cycles when it runs in real time. */
const REAL_TIME_CYCLE_MICROSECONDS = 2000;

export class URScriptRunner implements IScriptRunner {
  private config: IScriptRunnerConfig;
  private logTail: ChildProcessWithoutNullStreams | undefined;
  private primaryPort: number | undefined;
  private controllerStarted = false;

  private rteClientInitialized: boolean;
  private rteClient: RTEClientImpl;
  private rteClientSubscription: Rx.Subscription;
  private rteMessageSubject = new Rx.Subject<RealtimeMessage>();

  constructor(config: IScriptRunnerConfig) {
    this.config = {
      messageHandler: new URScriptMessageHandler(),
      ...config,
    };

    const { speed } = this.config.controller;

    if (speed !== undefined && !(speed >= 1 && speed <= 10)) {
      throw new Error(
        `the controller's speed must be from 1 to 10, not ${speed}`
      );
    }
  }

  public async send(script: string): Promise<void> {
    const launched: boolean = await this.launch();

    if (!launched) {
      throw new Error('failed to auto launch controller');
    }

    await this.initializeRTEClient();

    if (!this.logTail) {
      await this.startLogMonitor();
    }

    await this.sendToController(script);
  }

  public getConfig(): IScriptRunnerConfig {
    return this.config;
  }

  public async launch(): Promise<boolean> {
    const {
      controller: { autoLaunch },
    } = this.config;

    const running = await this.isRunning();

    if (!running && !autoLaunch) {
      return true;
    }

    if (!running) {
      const command: string = await this.getLaunchCommand();

      logger.info('auto launching controller', {
        command,
      });

      try {
        await childProcess.execSync(command);
      } catch (err) {
        logger.error('error launching controller', {
          config: this.config,
          errorMessage: err.message,
        });

        return false;
      }

      this.controllerStarted = false;
    }

    if (!this.controllerStarted) {
      this.controllerStarted = await this.waitForController();
    }

    return this.controllerStarted;
  }

  public async shutdown(kill: boolean = false): Promise<void> {
    if (this.logTail) {
      logger.info('shutting down urcontroller log monitor');
      this.logTail.kill();
      this.logTail = undefined;
    }

    if (kill || this.config.controller.autoStop) {
      await this.stop();
      this.primaryPort = undefined;
      this.controllerStarted = false;
    }
  }

  public async isRunning(): Promise<boolean> {
    const containerId = await this.getContainerId();

    if (containerId && containerId !== '') {
      return true;
    }

    return false;
  }

  public getRealtimeClientObservable(): Rx.Observable<RealtimeMessage> {
    return this.rteMessageSubject.asObservable();
  }

  private async sendToController(script: string) {
    const { host } = this.config;

    if (!this.primaryPort) {
      this.primaryPort = await this.getRealtimePort();
    }

    return new Promise<void>((resolve, reject) => {
      const socket = createConnection({
        host,
        port: this.primaryPort as number,
      });

      const commands = script.split('\n');

      // Without a listener, a controller that drops the connection, such as with EPIPE,
      // kills the process before the test run can stop the controller.
      socket.on('error', reject);

      socket.on('connect', () => {
        commands.forEach((command) => socket.write(`${command}\n`));
        socket.end(() => resolve());
      });
    });
  }

  /**
   * Waits for the controller to send its first message on the primary port, and says whether it did in time.
   * Docker accepts a connection on a published port before the controller listens, then drops it,
   * so only a message shows the controller can take a script.
   */
  private async waitForController(): Promise<boolean> {
    const port = await this.getRealtimePort();
    const deadline = Date.now() + CONTROLLER_START_TIMEOUT_MS;

    logger.info('waiting for controller to start', { port });

    while (Date.now() < deadline) {
      if (await this.controllerResponds(port)) {
        logger.info('controller started');
        return true;
      }

      await new Promise((resolve) =>
        setTimeout(resolve, CONTROLLER_CHECK_INTERVAL_MS)
      );
    }

    logger.error('controller did not start in time', {
      timeoutMs: CONTROLLER_START_TIMEOUT_MS,
    });

    return false;
  }

  /** Connects to the given port once, and says whether the controller sent anything before the check interval passed. */
  private controllerResponds(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = createConnection({ host: this.config.host, port });

      const finish = (responded: boolean) => {
        resolve(responded);
        socket.destroy();
      };

      socket.setTimeout(CONTROLLER_CHECK_INTERVAL_MS, () => finish(false));
      socket.once('data', () => finish(true));
      socket.once('error', () => finish(false));
      socket.once('close', () => finish(false));
    });
  }

  private async startLogMonitor(): Promise<void> {
    if (this.logTail !== undefined) {
      logger.info('log monitor already started');
      return;
    }

    const containerId = await this.getContainerId();

    const command: string = 'docker';
    const args = ['logs', '--follow', '--since', '0m', containerId];

    logger.debug('starting log monitor', {
      command,
      args,
    });

    this.logTail = childProcess.spawn(command, args as any);

    const messageHandler = this.config
      .messageHandler as IURScriptMessageHandler;

    this.logTail.stdout.on('data', (data) => {
      data
        .toString()
        .split('\n')
        .forEach((message) => {
          messageHandler.stdout(message);
        });
    });

    this.logTail.stderr.on('data', (data) => {
      data
        .toString()
        .split('\n')
        .forEach((message) => {
          messageHandler.stderr(message);
        });
    });
  }

  private async stop(): Promise<boolean> {
    const command: string | undefined = await this.getStopCommand();

    logger.debug('stopping auto launched controller', {
      command,
    });

    this.rteClientSubscription?.unsubscribe();

    if (this.rteClient) {
      await this.rteClient.disconnect();
    }

    if (command) {
      try {
        await childProcess.execSync(command);
        return true;
      } catch (err) {
        logger.error('error stopping controller', {
          config: this.config,
          errorMessage: err.message,
        });
      }
    }

    return false;
  }

  private async initializeRTEClient(): Promise<void> {
    if (this.rteClientInitialized) {
      return;
    }

    const realtimePort = await this.getRealtimePort();

    this.rteClient = new RTEClientImpl({
      host: this.config.host,
      port: realtimePort,
    });

    const observable = await this.rteClient.connect();
    this.rteClientSubscription = observable.subscribe((m) => {
      this.rteMessageSubject.next(m);
    });

    this.rteClientInitialized = true;
  }

  private async getRealtimePort(): Promise<number> {
    const containerId: string | undefined = await this.getContainerId();

    if (containerId) {
      const command:
        | string
        | undefined = `docker inspect --format="{{json .NetworkSettings.Ports }}" ${containerId}`;

      logger.debug('get realtime port', {
        command,
      });

      if (command) {
        try {
          const result = JSON.parse(
            await childProcess.execSync(command).toString()
          );
          return result['30001/tcp'][0].HostPort;
        } catch (err) {
          logger.error('error stopping controller', {
            config: this.config,
            errorMessage: err.message,
          });
        }
      }
    }

    return this.config.port;
  }

  private async getContainerId(): Promise<string | undefined> {
    const image = await this.getDockerImageName();
    return getDockerContainerId(image);
  }

  private async getDockerImageName(): Promise<string> {
    const { image = DEFAULT_IMAGE, controllerVersion } = this.config.controller;

    return `${image}:${controllerVersion}`;
  }

  private async getLaunchCommand(): Promise<string> {
    const image: string = await this.getDockerImageName();
    const { port, controller } = this.config;
    const { speed = 1 } = controller;

    const primaryPort = await getPort({
      port,
      host: '0.0.0.0',
    });

    const secondaryPort: number = await getPort({
      port: 30002,
      host: '0.0.0.0',
    });

    const realtimePort: number = await getPort({
      port: 30003,
      host: '0.0.0.0',
    });

    const rtdePort: number = await getPort({
      port: 30004,
      host: '0.0.0.0',
    });

    logger.info('binding to ports', {
      primaryPort,
      secondaryPort,
      realtimePort,
      rtdePort,
    });

    // Images older than 5.26.3 ignore this and always run in real time.
    const cyclePeriod = Math.round(REAL_TIME_CYCLE_MICROSECONDS / speed);

    return `docker run -d --rm --privileged -e SIM_CYCLE_PERIOD=${cyclePeriod} -p ${primaryPort}:30001 -p ${secondaryPort}:30002 -p ${realtimePort}:30003 -p ${rtdePort}:30004 ${image}`;
  }

  private async getStopCommand(): Promise<string | undefined> {
    const containerId: string | undefined = await this.getContainerId();

    if (containerId) {
      return `docker stop ${containerId}`;
    }
  }
}
