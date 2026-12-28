// Replace the search backend while keeping the tool and collection grants identical.
import assert from "node:assert/strict";
import { createShellKit } from "@shellkit/core";
import { knowledgeSearch } from "@shellkit/examples";
import { defineKnowledgeProvider } from "@shellkit/sdk";
import { mockKnowledge } from "@shellkit/testing";

const faq = {
  collection: "handbook",
  sourceId: "faq",
  title: "FAQ",
  text: "Hours are posted weekly.",
};

// Only the local repository knows who may see the draft.
const documents = [
  {
    folder: "handbook",
    key: "faq",
    heading: "FAQ",
    body: "Hours are posted weekly.",
  },
  {
    folder: "handbook",
    key: "draft",
    heading: "Draft",
    body: "Proposed hours start Monday.",
    owner: "editor",
  },
];

const library = defineKnowledgeProvider({
  id: "library",
  /** Filter by document access before ranking or limiting results. */
  search({ collection, query, limit = 50 }, { principal, signal }) {
    signal.throwIfAborted();
    return documents
      .filter(
        (doc) =>
          doc.folder === collection &&
          (!doc.owner || doc.owner === principal.id),
      )
      .filter((doc) => doc.body.toLowerCase().includes(query.toLowerCase()))
      .slice(0, limit)
      .map((doc) => ({
        collection: doc.folder,
        sourceId: doc.key,
        title: doc.heading,
        text: doc.body,
      }));
  },
});

/**
 * Run the same query as two trusted local users and release this host.
 * @param {import("@shellkit/contracts").Adapter} adapter - Backend selected at startup.
 * @returns {Promise<string[][]>} Source IDs visible to each user.
 */
async function compareReaders(adapter) {
  const shell = createShellKit();
  shell.registerTool(knowledgeSearch);
  shell.registerAdapter(adapter);
  await shell.start();
  try {
    const results = [];
    for (const id of ["reader", "editor"]) {
      const principal = {
        id,
        permissions: [
          "tools.execute",
          "knowledge.search",
          "knowledge.handbook.read",
        ],
      };

      const { output } = await shell.executeTool(
        "knowledge.search",
        { collection: "handbook", query: "hours", limit: 2 },
        { principal },
      );

      const ids = output.map(
        (/** @type {import("@shellkit/contracts").Source} */ row) =>
          row.sourceId,
      );

      console.log(adapter.id, id, ids);
      results.push(ids);
    }

    return results;
  } finally {
    await shell.stop();
  }
}

assert.deepEqual(await compareReaders(mockKnowledge([faq])), [
  ["faq"],
  ["faq"],
]);

assert.deepEqual(await compareReaders(library), [["faq"], ["faq", "draft"]]);
