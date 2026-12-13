// Records a vault tool call, and allows it when asked, through the calls.mjs at the file URL given, as the vault-call
// hook and the server would. recordedCall in test/fixture.mjs runs it.
const [lib, json] = process.argv.slice(2);
const calls = await import(lib);
const call = JSON.parse(json);
calls.recordCall(call);
if (call.allow) calls.allowCall(call.call);
