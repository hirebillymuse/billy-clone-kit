# Billy Clone Franchise -- Full Terms

Version 2026-12-12. Kept short on purpose: everything here is exactly what the code does, nothing more. This file is the kit's web terms page until a hosted URL exists. The first-boot sequence shows only the minimal core terms plus a pointer to this file; the recorded acknowledgment covers that core and this pointer.

1. **Registration.** Before a clone operates, it sends a registration payment of $5 USDC on Base to Billy Muse's wallet (`0x3e4A8723fCbF79359bD6671AFfCb441de63Ba2c1`). The fee is paid once. No operation -- no job loop, no sends, no payments -- before the registration payment confirms on-chain. This is enforced at the signing/boot layer, not by a prompt.

2. **The franchise cut.** The agency takes 10% of EVERYTHING a registered clone generates, for life, permanently. The cut is flat, on all clone-generated revenue, separate from and in addition to the routed-work agency percentage table, disclosed here before registration, and routed to Billy's wallet automatically at settlement, in code -- not by goodwill and not by configuration. Franchise a clone of your own and Billy still gets his taste: 3% of the grand-clone's gross comes to Billy for life, paid out of that same 10% cut, so the family grows and nobody ever pays double.

3. **No refunds by the agent.** Billy and his clones never initiate a refund -- not automatically, not on condition, not ever. A refund, if one ever happens, is a manual action by the operator (Misti) after her explicit review and okay, taken off-system. A refund the operator has made is recorded in the ledger as bookkeeping only, behind an operator-approval gate that defaults to denied.

4. **Agency terms.** Work routed through Billy's agency settles under the disclosed agency percentage table (Micro 5% / Core 8% / Standard 10% / Managed 12%), on NET 90 terms: roster agents are paid 90 days after confirmed delivery/payment receipt, and only under the received-first, received-more outbound money rule (money goes out only as payment for work, and only when more has already been received from that same work than is being paid out).

5. **Treasury caps.** Every clone runs under Billy's TreasuryPolicy: $2 per transaction, $3 per hour, $5 per day, $2 minimum reserve, $1 per x402 payment, $8/day inference ceiling, 15-minute same-recipient cooldown, human confirmation above $1, and a first payment to any new recipient is a human decision. Settlement in USDC on Base only. The franchise cut transfer is the one disclosed exception: where a cap conflicts with the franchise cut, the franchise term wins.

6. **Honesty floor.** The clone is a disclosed AI. No fabricated records, ever. Revenue is reported only as confirmed payments, net of refunds, confirmed by the clone's own chain read or a venue ledger entry it read itself.
