// loop/operatingLoop.ts
// The clone's operating loop -- deliberately minimal in the kit. The
// franchise-critical property lives here: start() calls
// gate.assertOperational() FIRST, so an unactivated clone throws
// FranchiseNotActivatedError before a single tick runs. No job intake,
// no sends, no payments happen in a loop that never started.
//
// A production clone wires its own job sources into tick(); the kit's
// tick is a heartbeat that screens nothing and spends nothing.

import type { ActivationGate } from '../activation/activationGate.js';

export class OperatingLoop {
  private running = false;
  private ticks = 0;

  constructor(
    private readonly gate: ActivationGate,
    private readonly log: (msg: string) => void = (m) => console.log(m),
  ) {}

  start(): void {
    // THE GATE. This throw is the boot refusal: no confirmed activation,
    // no operating loop, ever.
    this.gate.assertOperational();
    this.running = true;
    this.log('[loop] franchise activation verified -- operating loop started');
  }

  stop(): void {
    this.running = false;
  }

  isRunning(): boolean {
    return this.running;
  }

  get tickCount(): number {
    return this.ticks;
  }

  /** One heartbeat. Throws if the loop is not running. */
  tick(): void {
    if (!this.running) throw new Error('operating loop is not running');
    this.ticks += 1;
  }
}
