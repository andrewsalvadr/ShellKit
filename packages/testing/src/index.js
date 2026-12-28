// Pretend services for tests and examples. They need no account, password or network.
import {
  ShellKitError,
  validateSource,
  knowledgeSchemas,
  ensure,
} from "@shellkit/contracts";

/**
 * Create storage that lives in memory. It copies records when saving and
 * reading, so they cannot be changed by accident.
 * @returns {import('@shellkit/contracts').Storage}
 */
export function memoryStorage() {
  const records = new Map();
  return {
    /** Read a copy of a record. */
    get: (key) => structuredClone(records.get(key)),
    /** Save a copy of a record. */
    set: (key, value) => records.set(key, structuredClone(value)),
    /** Remove a record. */
    delete: (key) => records.delete(key),
  };
}

/**
 * Create a pretend AI model with replies that you choose. Tests become
 * predictable and need no account.
 * @param {Array<import('@shellkit/contracts').Proposal|Error>|import('@shellkit/contracts').AI['generate']} [script] - List of replies, or a function that returns one.
 * @param {string} [id] - Provider ID for the agent's aiProvider setting.
 * @returns Adapter for registerAdapter.
 */
export function mockAI(
  script = [{ type: "final", text: "Hello from mock AI" }],
  id = "mock-ai",
) {
  let index = 0;

  /** @type {import('@shellkit/contracts').AI} */
  const service = {
    /**
     * Return the next reply from the list. The last one repeats.
     * @param {import('@shellkit/contracts').Prompt} prompt - What a real model would receive.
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
 * Create a pretend document search. It looks for the exact text, ignoring
 * upper and lower case.
 * @param {import('@shellkit/contracts').Source[]} sources - Documents to search.
 * @returns Adapter for registerAdapter.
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
 * Create a pretend message service. Messages are collected in outbox instead
 * of being sent.
 * @returns Mock adapter with inspectable outbox.
 */
export function mockMessaging() {
  /** @type {{destination:string,text:string}[]} */
  const outbox = [];

  /** @type {import('@shellkit/contracts').Messaging} */
  const service = {
    /** Put the message in the outbox. */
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
 * Create a pretend automation service that returns what it was asked to do.
 * @returns Local automation provider.
 */
export function mockAutomation() {
  /** @type {import('@shellkit/contracts').Automation} */
  const service = {
    /** Return the request instead of starting a workflow. */
    run: async (action, input) => ({ action, input, mock: true }),
  };

  return { id: "mock-automation", capability: "automation.run", service };
}

/** Create a clock that you move by hand, so tests never wait for real time. */
export function manualClock() {
  let time = 0;
  const jobs = new Set();
  return {
    /** Read the pretend time in milliseconds. */
    now: () => time,
    /**
     * Run a function repeatedly at an interval.
     * @param {number} ms - Interval in milliseconds.
     * @param {Function} tick - Function to run.
     * @returns Function that stops the timer.
     */
    every(ms, tick) {
      const job = { ms, tick, next: time + ms };
      jobs.add(job);
      return () => jobs.delete(job);
    },

    /**
     * Move the time forward and run every timer that is due. A timer runs
     * once, even if several intervals have passed.
     * @param {number} ms - Milliseconds to add.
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
