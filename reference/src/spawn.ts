/** Starts an execution's thread from the file beside this one. A host whose bundler cannot do that passes its own. */
import { Worker } from 'node:worker_threads'
import type { ThreadStart } from './isolated.ts'

export function threadFromFile(start: ThreadStart): Worker {
  const file = import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js'
  return new Worker(new URL(file, import.meta.url), start)
}
