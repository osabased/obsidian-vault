import { runHook } from '../../../lib/vault.mjs';
import * as agent from '../adapter.mjs';
import { lookupCall } from '../../../lib/handlers/lookup-call.mjs';
runHook('lookup-call', agent, lookupCall);
