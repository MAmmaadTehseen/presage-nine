// Checks that the SmartSpectra native library loads and that the API key works.
// Uses synthetic grey frames through the custom-input path: no camera is opened.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sdkPkg from '@smartspectra/node-sdk';

const { SmartSpectraSDK, ProcessingStatus, PixelFormat, SmartSpectraErrorCode, MetricType } = sdkPkg;
const nameOf = (table, value) => Object.keys(table).find((k) => table[k] === value) ?? String(value);

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (!process.env.SMARTSPECTRA_API_KEY && existsSync(envPath)) process.loadEnvFile(envPath);
const apiKey = (process.env.SMARTSPECTRA_API_KEY ?? '').trim();

console.log(`SDK ${SmartSpectraSDK.version} loaded on ${process.platform}-${process.arch}`);
console.log(`API key present: ${apiKey ? 'yes' : 'no'}`);

const sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: [MetricType.CHEST_BREATHING, MetricType.BREATHING_RATE], enableTelemetry: false });
let failed = false;
let ran = false;
sdk.on('processingStatus', (s) => {
  console.log('status:', nameOf(ProcessingStatus, s));
  if (s === ProcessingStatus.kRunning) ran = true;
});
sdk.on('validationStatus', (c, _t, hint) => console.log('validation:', c, hint));
sdk.on('error', (code, message) => {
  failed = true;
  console.log('error:', nameOf(SmartSpectraErrorCode, code), '-', message);
});

const W = 640;
const H = 480;
const frame = Buffer.alloc(W * H * 3, 128);
try {
  sdk.useCustomInput();
  sdk.start();
  for (let i = 0; i < 150 && !failed; i += 1) {
    sdk.sendFrame(frame, W, H, W * 3, PixelFormat.kRGB, Number(process.hrtime.bigint() / 1000n));
    await new Promise((r) => setTimeout(r, 33));
  }
} catch (err) {
  failed = true;
  console.log('threw:', nameOf(SmartSpectraErrorCode, err.code), '-', err.message);
}
await sdk.stopAsync().catch(() => {});
await sdk.destroy();
console.log(ran && !failed ? 'OK: key accepted and the pipeline ran.' : 'NOT READY: see the lines above.');
process.exit(ran && !failed ? 0 : 1);
