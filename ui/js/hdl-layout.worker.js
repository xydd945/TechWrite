// A classic worker loads only the bundled ELK dispatch module. The host
// keeps the paired ELK API and uses its normal asynchronous worker protocol.
importScripts('../vendor/hdl/digitaljs/main.js');
if (typeof self.onmessage!=='function') throw Error('ELK worker entry unavailable');
