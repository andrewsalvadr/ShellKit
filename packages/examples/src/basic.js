// Two very small modules, greeter and calculator. Start here to see how a module is written.
import { fields, label } from "@shellkit/contracts";
import { defineModule } from "@shellkit/sdk";

export const greeter = defineModule({
  id: "greeter",
  name: "Greeter",
  version: "0.1.0",
  tools: [
    {
      id: "greeter.hello",
      name: "Greet",
      description: "Greet a named visitor",
      sideEffect: "read-only",
      requiredPermissions: ["greeter.use"],
      inputSchema: fields({ name: label }),
      outputSchema: fields({ greeting: label }),
      /** Return a greeting for the given name. */
      handler: ({ name }) => ({ greeting: "Hello, " + name + "!" }),
    },
  ],
});

const number = { type: "number" };

export const calculator = defineModule({
  id: "calculator",
  name: "Calculator",
  version: "0.1.0",
  tools: [
    {
      id: "calculator.add",
      name: "Add",
      description: "Add two numbers",
      sideEffect: "read-only",
      requiredPermissions: ["calculator.execute"],
      inputSchema: fields({ a: number, b: number }),
      outputSchema: fields({ result: number }),
      /** Add the two numbers. */
      handler: ({ a, b }) => ({ result: a + b }),
    },
  ],
});
