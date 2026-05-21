import { useState, useCallback, useRef } from 'react';
import type { ConnectedAPI, KeyMaterialProvider, ProvingProvider } from '@midnight-ntwrk/dapp-connector-api';
import { createProofProvider } from '@midnight-ntwrk/midnight-js-types';
import { FetchZkConfigProvider } from '@midnight-ntwrk/midnight-js-fetch-zk-config-provider';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type StepStatus = 'pending' | 'pass' | 'fail';

interface Step {
  label: string;
  status: StepStatus;
  detail: string;
}

// ---------------------------------------------------------------------------
// Wallet discovery (same as every Midnight DApp)
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    midnight?: Record<string, any>;
  }
}

function findLace(): { key: string; api: any } | null {
  const midnight = window.midnight;
  if (!midnight) return null;
  for (const key of Object.keys(midnight)) {
    const w = midnight[key];
    if (w && typeof w === 'object' && typeof w.connect === 'function') {
      return { key, api: w };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function App() {
  const [steps, setSteps] = useState<Step[]>([]);
  const [running, setRunning] = useState(false);
  const connectedRef = useRef<ConnectedAPI | null>(null);

  const log = useCallback((label: string, status: StepStatus, detail: string) => {
    setSteps((prev) => {
      const idx = prev.findIndex((s) => s.label === label);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { label, status, detail };
        return next;
      }
      return [...prev, { label, status, detail }];
    });
  }, []);

  // ---------- The actual test sequence ----------
  const run = useCallback(async () => {
    setSteps([]);
    setRunning(true);

    try {
      // ── Step 1: Detect Lace ──────────────────────────────────────────
      log('1. Detect Lace', 'pending', 'Looking for window.midnight...');
      const wallet = findLace();
      if (!wallet) {
        log('1. Detect Lace', 'fail', 'window.midnight not found. Is Lace installed and enabled?');
        return;
      }
      log('1. Detect Lace', 'pass', `Found wallet "${wallet.api.name}" under key "${wallet.key}"`);

      // ── Step 2: Connect ──────────────────────────────────────────────
      log('2. Connect', 'pending', 'Calling connect("preprod")...');
      const connectedAPI: ConnectedAPI = await wallet.api.connect('preprod');
      connectedRef.current = connectedAPI;
      log('2. Connect', 'pass', 'Connected. Methods on connectedAPI: ' + Object.keys(connectedAPI).join(', '));

      // ── Step 3: Check getProvingProvider exists ──────────────────────
      log('3. Check getProvingProvider exists', 'pending', 'typeof connectedAPI.getProvingProvider...');
      const hasIt = typeof connectedAPI.getProvingProvider === 'function';
      if (!hasIt) {
        log('3. Check getProvingProvider exists', 'fail',
          `typeof connectedAPI.getProvingProvider = "${typeof connectedAPI.getProvingProvider}"\n` +
          'Expected: "function"\n\n' +
          'Lace MUST expose getProvingProvider on ConnectedAPI.\n' +
          'See DApp Connector API type: WalletConnectedAPI.getProvingProvider');
        return;
      }
      log('3. Check getProvingProvider exists', 'pass', 'getProvingProvider is a function');

      // ── Step 4: Build KeyMaterialProvider ────────────────────────────
      //
      // The DApp provides key material (ZKIR + prover/verifier keys) for
      // the circuits it needs proved. Lace uses these to generate proofs.
      //
      // In a real DApp this points to the compiled contract output served
      // over HTTP. Here we use a dummy that returns empty buffers — we
      // only care about whether Lace accepts the call and returns the
      // right shape.
      //
      log('4. Build KeyMaterialProvider', 'pending', 'Creating KeyMaterialProvider...');

      // In production, you'd use FetchZkConfigProvider pointing at your
      // hosted contract artifacts:
      //
      //   const zkConfig = new FetchZkConfigProvider<string>(
      //     'https://my-dapp.example.com/contracts/my-contract',
      //     fetch.bind(window),
      //   );
      //
      // Then adapt it to KeyMaterialProvider:
      const keyMaterialProvider: KeyMaterialProvider = {
        getZKIR:        (circuitId: string) => Promise.resolve(new Uint8Array()),
        getProverKey:   (circuitId: string) => Promise.resolve(new Uint8Array()),
        getVerifierKey: (circuitId: string) => Promise.resolve(new Uint8Array()),
      };

      log('4. Build KeyMaterialProvider', 'pass',
        'KeyMaterialProvider created with methods: getZKIR, getProverKey, getVerifierKey\n' +
        '(Using dummy empty buffers — real DApp would serve compiled contract artifacts)');

      // ── Step 5: Call getProvingProvider ───────────────────────────────
      //
      // THIS IS THE CALL THAT MATTERS.
      //
      // The DApp passes its KeyMaterialProvider to the wallet.
      // The wallet returns a ProvingProvider { check, prove }.
      // The DApp wraps it with createProofProvider() and uses it
      // everywhere the SDK needs to generate ZK proofs.
      //
      log('5. Call getProvingProvider(keyMaterialProvider)', 'pending', 'Awaiting...');
      let provingProvider: ProvingProvider;
      try {
        provingProvider = await connectedAPI.getProvingProvider(keyMaterialProvider);
      } catch (err: any) {
        log('5. Call getProvingProvider(keyMaterialProvider)', 'fail',
          `getProvingProvider threw: ${err?.message || err}\n\n` +
          'WHAT LACE SHOULD DO:\n' +
          '─────────────────────\n' +
          'Accept KeyMaterialProvider and return a ProvingProvider.\n' +
          'The ProvingProvider routes proving requests to the Lace proof server.\n' +
          'When the DApp calls prove(preimage, circuitId), Lace should:\n' +
          '  1. Call keyMaterialProvider.getZKIR(circuitId) to get the circuit\n' +
          '  2. Call keyMaterialProvider.getProverKey(circuitId) to get the key\n' +
          '  3. Run the proof server with those inputs + the preimage\n' +
          '  4. Return the serialized proof as Uint8Array\n\n' +
          JSON.stringify(err, null, 2));
        return;
      }

      log('5. Call getProvingProvider(keyMaterialProvider)', 'pass',
        `Returned ProvingProvider. Keys: ${Object.keys(provingProvider).join(', ')}\n` +
        `typeof check = ${typeof provingProvider?.check}\n` +
        `typeof prove = ${typeof provingProvider?.prove}`);

      // ── Step 6: Validate ProvingProvider shape ───────────────────────
      log('6. Validate ProvingProvider shape', 'pending', 'Checking check() and prove()...');
      const checkOk = typeof provingProvider.check === 'function';
      const proveOk = typeof provingProvider.prove === 'function';
      if (!checkOk || !proveOk) {
        log('6. Validate ProvingProvider shape', 'fail',
          `ProvingProvider must have:\n` +
          `  check(serializedPreimage: Uint8Array, keyLocation: string): Promise<(bigint | undefined)[]>\n` +
          `  prove(serializedPreimage: Uint8Array, keyLocation: string, overwriteBindingInput?: bigint): Promise<Uint8Array>\n\n` +
          `Got:\n` +
          `  check: ${typeof provingProvider.check}\n` +
          `  prove: ${typeof provingProvider.prove}`);
        return;
      }
      log('6. Validate ProvingProvider shape', 'pass',
        'ProvingProvider has both check() and prove() — correct shape');

      // ── Step 7: Wrap with createProofProvider ────────────────────────
      //
      // This is what the DApp does next: wrap the wallet's ProvingProvider
      // into the SDK's ProofProvider used by deployContract / callContract.
      //
      log('7. Wrap with createProofProvider()', 'pending', 'Creating ProofProvider...');
      try {
        const proofProvider = createProofProvider(provingProvider);
        log('7. Wrap with createProofProvider()', 'pass',
          `ProofProvider created successfully.\n` +
          `Keys: ${Object.keys(proofProvider).join(', ')}\n\n` +
          'This ProofProvider is what gets passed into MidnightProviders.\n' +
          'No local proof server needed — Lace handles proving.');
      } catch (err: any) {
        log('7. Wrap with createProofProvider()', 'fail',
          `createProofProvider(provingProvider) threw: ${err?.message || err}\n` +
          'This means the ProvingProvider shape is incompatible with the SDK.');
        return;
      }

      // ── Done ─────────────────────────────────────────────────────────
      log('ALL PASSED', 'pass',
        'getProvingProvider() works correctly.\n' +
        'The DApp can delegate proving to Lace with no local proof server.');

    } catch (err: any) {
      log('UNEXPECTED ERROR', 'fail', `${err?.message || err}\n\n${err?.stack || ''}`);
    } finally {
      setRunning(false);
    }
  }, [log]);

  return (
    <div>
      <h1>getProvingProvider() — Minimal Reproduction</h1>
      <p className="subtitle">
        Tests the DApp Connector API flow: detect Lace → connect → getProvingProvider → validate shape → wrap with createProofProvider
      </p>
      <button onClick={run} disabled={running}>
        {running ? 'Running...' : 'Run Test'}
      </button>

      {steps.map((step) => (
        <div key={step.label} className={`step ${step.status}`}>
          <div className="label">
            {step.status === 'pass' ? '\u2705' : step.status === 'fail' ? '\u274c' : '\u23f3'}{' '}
            {step.label}
          </div>
          <pre>{step.detail}</pre>
        </div>
      ))}

      {steps.length > 0 && (
        <div style={{ marginTop: '2rem', borderTop: '1px solid #333', paddingTop: '1rem' }}>
          <h2>Reference: How This Should Work</h2>
          <pre>{REFERENCE_TEXT}</pre>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reference documentation rendered at bottom of page
// ---------------------------------------------------------------------------

const REFERENCE_TEXT = `
═══════════════════════════════════════════════════════════════════════
  HOW DApps USE getProvingProvider()
═══════════════════════════════════════════════════════════════════════

DApp-side code (what every Midnight DApp does):

  // 1. Connect to Lace
  const connectedAPI = await wallet.connect('preprod');

  // 2. Build a KeyMaterialProvider from the compiled contract artifacts
  //    (ZKIR circuits + prover/verifier keys served over HTTP)
  const zkConfig = new FetchZkConfigProvider(contractUrl, fetch);
  const keyMaterialProvider: KeyMaterialProvider = {
    getZKIR:        (id) => zkConfig.getZKIR(id),
    getProverKey:   (id) => zkConfig.getProverKey(id),
    getVerifierKey: (id) => zkConfig.getVerifierKey(id),
  };

  // 3. Ask the wallet for a ProvingProvider
  const provingProvider = await connectedAPI.getProvingProvider(keyMaterialProvider);

  // 4. Wrap it into the SDK's ProofProvider
  const proofProvider = createProofProvider(provingProvider);

  // 5. Use proofProvider in MidnightProviders — no local proof server needed


═══════════════════════════════════════════════════════════════════════
  HOW LACE SHOULD IMPLEMENT getProvingProvider()
═══════════════════════════════════════════════════════════════════════

Type signatures (from @midnight-ntwrk/dapp-connector-api):

  type KeyMaterialProvider = {
    getZKIR(circuitKeyLocation: string): Promise<Uint8Array>;
    getProverKey(circuitKeyLocation: string): Promise<Uint8Array>;
    getVerifierKey(circuitKeyLocation: string): Promise<Uint8Array>;
  };

  type ProvingProvider = {
    check(serializedPreimage: Uint8Array, keyLocation: string):
      Promise<(bigint | undefined)[]>;
    prove(serializedPreimage: Uint8Array, keyLocation: string,
          overwriteBindingInput?: bigint): Promise<Uint8Array>;
  };

Lace implementation of getProvingProvider():

  async getProvingProvider(kmp: KeyMaterialProvider): Promise<ProvingProvider> {
    // Store reference to the DApp's key material provider.
    // Lace will call kmp.getZKIR / getProverKey / getVerifierKey
    // when the DApp asks it to prove a circuit.

    return {
      async check(serializedPreimage, keyLocation) {
        // 1. Load circuit:    const zkir = await kmp.getZKIR(keyLocation);
        // 2. Load verifier:   const vk   = await kmp.getVerifierKey(keyLocation);
        // 3. Run check on Lace's proof server / WASM prover
        // 4. Return array of public outputs (bigint | undefined)[]
      },

      async prove(serializedPreimage, keyLocation, overwriteBindingInput?) {
        // 1. Load circuit:    const zkir = await kmp.getZKIR(keyLocation);
        // 2. Load prover key: const pk   = await kmp.getProverKey(keyLocation);
        // 3. Send to Lace's proof server:
        //      POST /prove { zkir, proverKey, preimage, overwriteBindingInput }
        // 4. Return serialized proof as Uint8Array
      },
    };
  }

Key points:
  - The DApp provides the circuit artifacts (ZKIR + keys) via KeyMaterialProvider
  - Lace provides the proving infrastructure (proof server connection)
  - The returned ProvingProvider is a simple { check, prove } object
  - It MUST be compatible with @midnight-ntwrk/ledger's ProvingProvider type
  - createProofProvider() from midnight-js-types wraps it for SDK use
`;
