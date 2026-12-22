/// <reference types="node" />

/**
 * The CPU time this thread has used so far, in ms. A timing guard reads this clock and not the wall clock: on a busy
 * machine a test worker waits its turn for a core, and that wait is the machine's load, not the measured code's cost.
 */
export function cpuNow(): number {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
}

/**
 * The limit for a test or hook whose own work takes seconds to minutes: a sweep of hundreds of seeds through a real
 * generator, or hashing the shipped Hidden Word shards. It only stops a hang, so it sits well above the slowest run
 * seen: 200 Loop Fence deals at 10×10 took 165 s in a full suite on a loaded 2.2 GHz machine (T501).
 */
export const SLOW_TIMEOUT = 600_000;
