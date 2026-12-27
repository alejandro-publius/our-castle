// Loaded only in the startup test's fresh Node processes, before the application module graph.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@paypal/agent-toolkit' || specifier.startsWith('@paypal/agent-toolkit/')) {
      console.error('Fixture blocked ' + specifier);
      throw new Error('The PayPal Agent Toolkit is unavailable in this fixture.');
    }
    return nextResolve(specifier, context);
  },
});
