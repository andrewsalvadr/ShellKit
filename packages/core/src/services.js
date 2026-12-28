// Hold the actual services behind capability names and hand each block only what it declared.
import { ensure } from "@shellkit/contracts";

/**
 * Create the service table for one plan.
 * @param {Map<string,any>} owners - Provider of each capability, for error messages.
 * @returns Requirement recorder, binder and context factory.
 */
export function serviceRegistry(owners) {
  const services = new Map();
  /** @type {Map<string,{consumer:string,methods:string[]}[]>} */
  const requiredMethods = new Map();
  return {
    /**
     * Remember which methods a consumer will call.
     * @param {string} capability - Declared service name.
     * @param {string} consumer - Module or tool ID.
     * @param {string[]} [methods] - Required function names.
     */
    require(capability, consumer, methods = []) {
      const checks = requiredMethods.get(capability) ?? [];
      checks.push({ consumer, methods });
      requiredMethods.set(capability, checks);
    },
    /**
     * Check each consumer's method requirements as soon as its provider exists.
     * Adapter objects exist at validation time. Module exports arrive during setup.
     * @param {string} capability - Declared service name.
     * @param {any} service - Injected implementation or capability marker.
     */
    bind(capability, service) {
      for (const { consumer, methods } of requiredMethods.get(capability) ??
        []) {
        for (const method of methods) {
          const implementation = service?.[method];
          // Inherited class methods are valid. Built-in Object methods are not a service contract.
          ensure(
            typeof implementation === "function" &&
              implementation !== Object.prototype[method],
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
     * Project only declared services into the extension.
     * @param {any} item - Module, tool, handler or schedule.
     * @returns {import('@shellkit/contracts').Services}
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
