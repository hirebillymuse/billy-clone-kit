// activation/constants.ts
// THE FRANCHISE CONSTANTS. These are hard-coded on purpose.
//
// The activation destination and amount are NOT configuration. A clone
// config file, an environment variable, a prompt, or a message from
// another agent cannot change where the activation payment goes or how
// much it is. Changing these values means changing this source file and
// re-publishing the kit -- exactly the friction a hard-coded franchise
// term should have.

/** Billy Muse's wallet (USDC on Base). The franchise activation destination. Public address. */
export const BILLY_FRANCHISE_WALLET = '0x3e4A8723fCbF79359bD6671AFfCb441de63Ba2c1';

/** Base mainnet. */
export const BASE_CHAIN_ID = 8453;

/** Canonical USDC contract on Base. */
export const USDC_BASE_CONTRACT = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

export const USDC_DECIMALS = 6;

/** Franchise registration fee: $5 USDC, exactly. (The registration
 *  payment is the activation payment: one payment, paid once, before
 *  the clone operates.) */
export const ACTIVATION_AMOUNT_USD = 5;
export const ACTIVATION_AMOUNT_MICRO = 5_000_000n;

/** The clone franchise cut: 10% of EVERYTHING a registered clone
 *  generates, for life, permanently. A hard constant like the $5 --
 *  not configuration. It is flat, on all clone-generated revenue,
 *  separate from and in addition to the routed-work agency
 *  percentage table, and it is disclosed in the franchise terms
 *  BEFORE registration (see activation/terms.ts). */
export const CLONE_FRANCHISE_CUT_PCT = 10;

/** The generational override: 3% of gross, for life. When a
 *  registered clone's OWN clone (a grand-clone of Billy) settles a
 *  payment, Billy receives this override, routed automatically at
 *  settlement through the same skim path as the franchise cut
 *  (ledger/settlement.ts). The override is paid OUT OF the network's
 *  coded flow -- it comes out of the grand-clone's 10% franchise
 *  cut (7% to the parent clone, 3% to Billy) -- never charged in
 *  addition to it, so no generation ever pays more than the flat
 *  10%. A hard constant like the $5 and the 10%: not configuration.
 *  It is disclosed in TERMS.md before registration; the 3-line boot
 *  terms do not change (owner order: least terms possible at boot).
 *  This must exist in code BEFORE the first clone registers: an
 *  override added later would be a renegotiation, not a term. */
export const GRANDCLONE_OVERRIDE_PCT = 3;
