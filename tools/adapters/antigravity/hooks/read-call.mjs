import { runHook } from '../../../lib/vault.mjs';
import * as agent from '../adapter.mjs';
import { readCall } from '../../../lib/handlers/read-call.mjs';
runHook('read-call', agent, readCall);
