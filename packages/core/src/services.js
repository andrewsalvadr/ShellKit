// Hand each block only the services it asked for.
import { ensure } from "@shellkit/contracts";

/**
 * Keep the services that blocks offer to each other.
 * @param {Map<string,any>} owners - Which block provides each capability.
 * @returns Functions to add services and hand them out.
 */
export function serviceRegistry(owners) {
  const services = new Map();
  /** @type {Map<string,{consumer:string,methods:string[]}[]>} */
  const requiredMethods = new Map();
  return {
    /**
     * Remember which functions a block expects from a service.
     * @param {string} capability - Name of the service.
     * @param {string} consumer - ID of the block that uses it.
     * @param {string[]} [methods] - Names of the functions it needs.
     */
    require(capability, consumer, methods = []) {
      const checks = requiredMethods.get(capability) ?? [];
      checks.push({ consumer, methods });
      requiredMethods.set(capability, checks);
    },

    /**
     * Store a service after checking that it has every expected function.
     * Adapters are checked before startup. Services created by a module are
     * checked right after its setup.
     * @param {string} capability - Name of the service.
     * @param {any} service - The service itself.
     */
    bind(capability, service) {
      for (const { consumer, methods } of requiredMethods.get(capability) ??
        []) {
        for (const method of methods) {
          const implementation = service?.[method];
          // Inherited class methods are valid. Built-in Object methods are not a service contract.
          ensure(
            typeof implementation === "function" &&
              implementation !== /** @type {any} */ (Object.prototype)[method],
            "INVALID_CAPABILITY",
            consumer +
              " requires " +
              method +
              "() on " +
              capability +
              " from " +
              owners.get(capability).id,
          );
        }
      }

      services.set(capability, service);
    },

    /**
     * Give a block its settings and only the services it asked for.
     * @param {any} item - Module, tool, event handler or scheduled task.
     * @returns {import('@shellkit/contracts').Services} Settings and services for that block.
     */
    context(item) {
      const owner = item.owner ?? item;
      const requirements = [
        ...(item.owner?.requires ?? []),
        ...(item.requires ?? []),
      ];

      return {
        config: structuredClone(owner.config ?? {}),
        dependencies: Object.fromEntries(
          requirements.map(({ capability }) => [
            capability,
            services.get(capability),
          ]),
        ),
      };
    },
  };
}
