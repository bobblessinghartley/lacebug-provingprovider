# getProvingProvider() — Minimal Reproduction

Minimal DApp that tests the `getProvingProvider()` flow from the [DApp Connector API](https://www.npmjs.com/package/@midnight-ntwrk/dapp-connector-api).

## What it tests

1. Detect Lace via `window.midnight`
2. Connect to preprod network
3. Check `connectedAPI.getProvingProvider` exists as a function
4. Build a `KeyMaterialProvider` (dummy — we only test the handshake, not actual proving)
5. Call `getProvingProvider(keyMaterialProvider)` and check it resolves
6. Validate the returned `ProvingProvider` has `check()` and `prove()` methods
7. Wrap it with `createProofProvider()` from `@midnight-ntwrk/midnight-js-types`

## The flow

```
DApp                                    Lace Wallet
────                                    ───────────
                                        
1. wallet.connect('preprod')  ────────► ConnectedAPI
                                        
2. Build KeyMaterialProvider            
   (serves ZKIR + prover/verifier       
    keys from compiled contract)        
                                        
3. connectedAPI                         
     .getProvingProvider(kmp) ────────► Lace stores reference to kmp
                                        Returns ProvingProvider { check, prove }
                                        
4. createProofProvider(                 
     provingProvider                    
   )                                    
   → ProofProvider for SDK              
                                        
5. SDK calls proofProvider              
   .prove(preimage, circuitId) ───────► Lace calls kmp.getZKIR(circuitId)
                                               kmp.getProverKey(circuitId)
                                        Lace runs proof server
                                        Returns Uint8Array (proof)
```

## Run

```bash
npm install
npm run dev
```

Open in a browser with Lace installed. Click "Run Test".

## Type signatures (from dapp-connector-api 4.0.1)

```typescript
// What the DApp provides to Lace:
type KeyMaterialProvider = {
  getZKIR(circuitKeyLocation: string): Promise<Uint8Array>;
  getProverKey(circuitKeyLocation: string): Promise<Uint8Array>;
  getVerifierKey(circuitKeyLocation: string): Promise<Uint8Array>;
};

// What Lace returns to the DApp:
type ProvingProvider = {
  check(serializedPreimage: Uint8Array, keyLocation: string):
    Promise<(bigint | undefined)[]>;
  prove(serializedPreimage: Uint8Array, keyLocation: string,
        overwriteBindingInput?: bigint): Promise<Uint8Array>;
};
```
