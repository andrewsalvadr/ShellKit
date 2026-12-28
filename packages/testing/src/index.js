// Local reference providers use factory-owned state. No credentials or network required.
import {
  ShellKitError,
  validateSource,
  knowledgeSchemas,
  ensure,
} from "@shellkit/contracts";
/**
 * Clone on both boundaries to prevent mutation.
 * @returns {import('@shellkit/contracts').Storage}
 */
export function memoryStorage() {
  const records = new Map();
  return {
    get: (key) => structuredClone(records.get(key)),
    set: (key, value) => records.set(key, structuredClone(value)),
    delete: (key) => records.delete(key),
  };
}
/**
 * Script model decisions or inspect real tool output.
 * @param {Array<import('@shellkit/contracts').Proposal|Error>|import('@shellkit/contracts').AI['generate']} [script] - Sequential responses or callback.
 * @param {string} [id] - Binding.
 */
export function mockAI(
  script = [{ type: "final", text: "Hello from mock AI" }],
  id = "mock-ai",
) {
  let index = 0;
  /** @type {import('@shellkit/contracts').AI} */
  const service = {
    /**
     * Repeat the last decision for limit tests.
     * @param {import('@shellkit/contracts').Prompt} prompt - Normalized request.
     */
    async generate(prompt) {
      if (typeof script === "function") return script(prompt);
      const next = script[Math.min(index++, script.length - 1)];
      if (!next || next instanceof Error)
        throw new ShellKitError("PROVIDER_ERROR");
      return structuredClone(next);
    },
  };
  return { id, capability: "ai." + id, service };
}
/**
 * Search authorized fixture data.
 * @param {import('@shellkit/contracts').Source[]} sources - Public and internal documents.
 */
export function mockKnowledge(sources) {
  ensure(Array.isArray(sources));
  const documents = structuredClone(sources);
  for (const document of documents)
    validateSource(document, "INVALID_CONFIGURATION");
  /** @type {import('@shellkit/contracts').Knowledge} */
  const service = {
    /** Return a bounded copy in fixture order, preserving source metadata. */
    search({ query, collection, limit = knowledgeSchemas.results.maxItems }) {
      const needle = query.toLowerCase();
      const matches = [];
      for (const document of documents) {
        if (
          document.collection === collection &&
          document.text.toLowerCase().includes(needle)
        )
          matches.push(document);
        if (matches.length >= limit) break;
      }
      return structuredClone(matches);
    },
  };
  return { id: "mock-knowledge", capability: "knowledge.search", service };
}
/**
 * Collect simulated deliveries.
 * @returns Mock adapter with inspectable outbox.
 */
export function mockMessaging() {
  const outbox = [];
  /** @type {import('@shellkit/contracts').Messaging} */
  const service = {
    send: async (destination, text) => {
      outbox.push({ destination, text });
      return { sent: true };
    },
  };
  return {
    id: "mock-messaging",
    capability: "messaging.send",
    service,
    outbox,
  };
}
/**
 * Echo workflow requests for mapping tests.
 * @returns Local automation provider.
 */
export function mockAutomation() {
  /** @type {import('@shellkit/contracts').Automation} */
  const service = {
    run: async (action, input) => ({ action, input, mock: true }),
  };
  return { id: "mock-automation", capability: "automation.run", service };
}
/** Advance time explicitly. One tick per due interval, coalescing missed runs. */
export function manualClock() {
  let time = 0;
  const jobs = new Set();
  return {
    now: () => time,
    /**
     * Subscribe a timer.
     * @param {number} ms - Period.
     * @param {Function} tick - Work.
     */
    every(ms, tick) {
      const job = { ms, tick, next: time + ms };
      jobs.add(job);
      return () => jobs.delete(job);
    },
    /**
     * Run due jobs.
     * @param {number} ms - Elapsed milliseconds.
     */
    async advance(ms) {
      time += ms;
      await Promise.all(
        [...jobs]
          .filter((job) => job.next <= time)
          .map((job) => {
            job.next = time + job.ms;
            return job.tick();
          }),
      );
    },
  };
}
