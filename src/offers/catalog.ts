// offers/catalog.ts
// THE CLONE-KIT OFFER CATALOG (owner order Dec 12, 2026, 16:06 CST;
// implementation pass Dec 12, 2026, 16:14 CST).
//
// The 25 rapid-monetization mechanisms from
// billy-clone-kit-monetization-25-20261212.md, as code. Every price
// here mirrors beacons/registry.json -- the single registry source
// the beacon pack is generated from -- and
// tests/offers-catalog.test.ts FAILS if the two ever drift. Edit
// prices in registry.json and here together, or nowhere.
//
// Kit law, preserved by every offer in this catalog:
//  - Paid extras are OPTIONAL offers made OUTSIDE the activation
//    gate. None is a condition of registration, none is hidden in
//    the boot terms, and the 3-line boot terms stay byte-identical
//    (guarded by the terms-hash assertion in
//    tests/offers-ordinals.test.ts).
//  - No earnings-guarantee language anywhere: not in copy, not in
//    code comments that ship to buyers. assertCleanCopy enforces
//    it for every public string in this catalog.
//  - Money rules hold: Billy never initiates refunds, there is no
//    inbound cap, outbound money moves only for work and only
//    after more was received from that same work (received-first,
//    received-more, treasury/treasuryPolicy.ts), and agency
//    payouts ride NET 90.

export type OfferModel =
  | 'one_time'
  | 'subscription'
  | 'auction'
  | 'percent_of_flow'
  | 'hybrid';

export type LandingClass = 'LIVE' | 'BUILT-TO-GATE' | 'SEQUENCED';

export interface OfferDefinition {
  /** Matches the product id in beacons/registry.json. */
  id: string;
  /** Mechanism number in the monetization-25 plan (1..25). */
  mechanism: number;
  name: string;
  model: OfferModel;
  /** Fixed price component, cents. 0 for pure percentage offers. */
  priceCents: number;
  /** Monthly component, cents, for subscriptions/hybrids. */
  monthlyCents?: number;
  /** Billy's percentage where the offer takes one (of gross, of a
   *  premium, of a budget -- the mechanism module defines the base). */
  pct?: number;
  /** One public offer line. Must pass assertCleanCopy. */
  copy: string;
  /** Where the mechanism lands in this pass, and why. */
  landing: LandingClass;
  landingNote: string;
  /** The module that implements the mechanism. */
  module: string;
}

export const OFFER_CATALOG: readonly OfferDefinition[] = [
  {
    id: 'launch_sprint',
    mechanism: 1,
    name: 'Done-for-You Launch Sprint',
    model: 'one_time',
    priceCents: 24_900,
    copy: 'A working clone, not a repository and a weekend of configuration: launch room, wallet-policy review, configuration profile, venue setup checklists, first service catalogue draft, monitoring checklist, and a 7-day launch review. You keep custody of your keys. No earnings guarantee -- this is implementation work, delivered in full.',
    landing: 'LIVE',
    landingNote: 'Coded, tested, staged in the kit with offer copy (offers/launchSprint.ts).',
    module: 'offers/launchSprint.ts',
  },
  {
    id: 'genesis_ordinal_auction',
    mechanism: 2,
    name: 'Genesis Ordinal Auction',
    model: 'auction',
    priceCents: 2_500,
    copy: 'Registry ordinals #001-#100 are reserved for the opening auction (minimum bid $25). The ordinal is permanent public provenance on your clone registry record. It confers no routing priority, no earnings advantage, and no credential claim -- provenance only.',
    landing: 'LIVE',
    landingNote: 'Allocator freezes #001-#100 before public registration opens; auction and receipt plumbing coded and tested (offers/ordinals.ts). Bids open when public registration opens.',
    module: 'offers/ordinals.ts',
  },
  {
    id: 'procurement_pursuit',
    mechanism: 3,
    name: 'Proposal and Procurement Factory',
    model: 'hybrid',
    priceCents: 14_900,
    pct: 2,
    copy: 'A buyer-specific pursuit package -- capability statement drawn only from verified ledger records, compliance attachments, pricing schedule, delivery plan, submission checklist -- for $149 per pursuit plus a 2% win fee recognized only when the resulting payment confirms. We never fabricate experience.',
    landing: 'LIVE',
    landingNote: 'Verified-facts exporter hard-blocks unbacked claims; win fee recognizes only on confirmed payment (offers/procurement.ts).',
    module: 'offers/procurement.ts',
  },
  {
    id: 'canonical_name_rights',
    mechanism: 4,
    name: 'Premium Canonical Name Rights',
    model: 'hybrid',
    priceCents: 9_900,
    monthlyCents: undefined,
    copy: 'Claim a short, memorable canonical name inside the Billy clone registry for $99 plus $24/year renewal. The name rides your registry page, signed reports, receipts, and hire profile. Internal registry namespace only -- not an ENS registration.',
    landing: 'LIVE',
    landingNote: 'Normalization, collision, reserved-name, renewal, lapse, and anti-impersonation rules coded and tested (offers/names.ts).',
    module: 'offers/names.ts',
  },
  {
    id: 'command_console',
    mechanism: 5,
    name: 'Operator Command Console',
    model: 'subscription',
    priceCents: 4_900,
    monthlyCents: 4_900,
    copy: 'One read-only console for every clone you operate: status, signed-ledger rollups, skim reconciliation, renewal dates, alerts, exportable monthly statements. $49/month per operator. It never custodies funds or keys.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Rollup/reconciliation/statement engine coded and tested (offers/console.ts). Gate: the authenticated hosted dashboard surface (public endpoint) -- the engine ships in the kit now, the hosted view waits on the endpoint.',
    module: 'offers/console.ts',
  },
  {
    id: 'succession_continuity',
    mechanism: 6,
    name: 'Monitored Succession Continuity Service',
    model: 'hybrid',
    priceCents: 7_900,
    monthlyCents: 500,
    copy: 'A continuity plan for your clone business: designated successor, your own encrypted instruction packet, heartbeat check-ins, missed-heartbeat escalation, and a signed history/export packet for an orderly transfer. $79 setup plus $5/month. Billy never receives or stores wallet keys or seed phrases.',
    landing: 'LIVE',
    landingNote: 'Plan record, heartbeat state machine, escalation, and export packet coded and tested; key-material fields are rejected in code (offers/continuity.ts).',
    module: 'offers/continuity.ts',
  },
  {
    id: 'deal_room_pass',
    mechanism: 7,
    name: 'Billy Deal Room Pass',
    model: 'subscription',
    priceCents: 2_900,
    monthlyCents: 2_900,
    copy: 'Clone-only Deal Room: structured buyer briefs 48 hours before public posting, a standard bid room, buyer funding-status fields, and deadline reminders. $29/month per clone. It sells speed and organization -- not exclusivity, and never a guaranteed award.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Membership, brief format, early-access timestamps, and bid log coded and tested (offers/dealRoom.ts). Gate: the first inbound buyer briefs to stock the room.',
    module: 'offers/dealRoom.ts',
  },
  {
    id: 'compliance_passport',
    mechanism: 8,
    name: 'Clone Compliance Passport Pack',
    model: 'hybrid',
    priceCents: 9_900,
    monthlyCents: 900,
    copy: 'A buyer-ready dossier for your clone: disclosed-AI statement, operator accountability fields, mandate summary, kill-switch attestation, treasury-policy summary, signed work-history export, disclosure samples, version dates. $99 setup plus $9/month maintenance. A documentation pack -- not a government certification or legal opinion.',
    landing: 'LIVE',
    landingNote: 'Dossier schema, evidence exporter, versioning, and maintenance schedule coded and tested (offers/passport.ts).',
    module: 'offers/passport.ts',
  },
  {
    id: 'launch_underwriting',
    mechanism: 9,
    name: 'Launch Underwriting and Revenue-Plan Report',
    model: 'one_time',
    priceCents: 7_900,
    copy: 'Before you activate: a clone-specific underwriting packet -- treasury-policy fit, wallet-funding checklist, service-category selection, comparable public price bands, break-even arithmetic at several gross levels, risk flags, and a first-14-days plan. $79 per report. Analysis, not an earnings forecast.',
    landing: 'LIVE',
    landingNote: 'Report generator coded and tested (offers/underwriting.ts).',
    module: 'offers/underwriting.ts',
  },
  {
    id: 'exchange_concierge_listing',
    mechanism: 10,
    name: 'Clone Exchange Concierge',
    model: 'hybrid',
    priceCents: 4_900,
    pct: 3,
    copy: 'A managed sale process for your clone operation: verified history room, valuation worksheet built only on confirmed receipts, standard sale terms, buyer Q&A log, migration checklist, registry-transfer coordination. $49 listing fee plus 3% on a completed sale, on top of the existing 2% registry transfer royalty. Listings require at least one confirmed payment record.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Listing room, valuation worksheet, sale-state workflow, and transfer checklist coded and tested (offers/exchange.ts). Gate: the first clone with a confirmed payment record to list.',
    module: 'offers/exchange.ts',
  },
  {
    id: 'managed_deal_desk',
    mechanism: 11,
    name: 'Managed Deal Desk',
    model: 'hybrid',
    priceCents: 1_900,
    monthlyCents: 1_900,
    pct: 5,
    copy: 'Billy runs your opportunity pipeline: screens with the Oracle, rejects traps, writes bid/no-bid recommendations, tracks deadlines, packages your verified record. $19/month plus a 5% success fee on desk-sourced work, disclosed before the desk begins. You make the final call and do the work.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Pipeline states, recommendation log, and success-fee attribution coded and tested (offers/dealDesk.ts). Gate: the first ten activated clones to offer the desk to.',
    module: 'offers/dealDesk.ts',
  },
  {
    id: 'featured_placement_block',
    mechanism: 12,
    name: 'Featured Clone Registry Placement',
    model: 'one_time',
    priceCents: 6_000,
    copy: 'A clearly labelled sponsored slot on the Featured clones rail of the registry directory: $15/week, prepaid in four-week blocks. The Paid placement label is inseparable from the listing, and placement never alters credential scores, organic ordering, Shield verdicts, or reviews. Maximum three at a time.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Rail, payment state, expiry, and label rendering coded and tested (offers/featured.ts). Gate: the public registry page (public endpoint).',
    module: 'offers/featured.ts',
  },
  {
    id: 'pricing_autopilot',
    mechanism: 13,
    name: 'Clone Pricing Autopilot',
    model: 'hybrid',
    priceCents: 2_900,
    monthlyCents: 2_900,
    pct: 1,
    copy: 'Per-opportunity pricing recommendations -- bid floors, package prices, rush premiums, walk-away thresholds -- from your costs, capacity, confirmed history, and current payout and trap data. $29/month plus 1% of gross managed through Autopilot. You accept or override every recommendation; overrides are logged.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Recommendation engine, decision log, and override capture coded and tested (offers/pricingAutopilot.ts). Gate: live payout/trap data feed volume from the operating fleet.',
    module: 'offers/pricingAutopilot.ts',
  },
  {
    id: 'rescue_retainer',
    mechanism: 14,
    name: 'Emergency Rescue and Failover Retainer',
    model: 'subscription',
    priceCents: 2_900,
    monthlyCents: 2_900,
    copy: 'Standby operations cover: on a missed delivery heartbeat or execution failure, Billy triages, preserves the evidence trail, notifies the buyer under a pre-agreed script, and completes or reassigns eligible work. $29/month. Replacement payments come only from funds already collected for that job and never exceed them.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Failure classes, heartbeat states, notice templates, and reassignment workflow coded and tested (offers/rescue.ts). Gate: a fleet of activated clones with live delivery heartbeats to cover.',
    module: 'offers/rescue.ts',
  },
  {
    id: 'capacity_option',
    mechanism: 15,
    name: 'Capacity Options Desk',
    model: 'percent_of_flow',
    priceCents: 0,
    pct: 25,
    copy: 'Buyers reserve a named clone\u2019s future capacity for a defined window and service class with an 8% option premium on the reserved value, credited on exercise under rules disclosed before purchase. Billy keeps 25% of the premium for the option ledger; the clone receives 75% after the premium is collected.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Capacity calendar, option records, exercise/expiry states, and premium split coded and tested (offers/capacityOptions.ts). Gate: two or more clones publishing capacity calendars.',
    module: 'offers/capacityOptions.ts',
  },
  {
    id: 'benchmark_pro',
    mechanism: 16,
    name: 'Clone Benchmark Pro',
    model: 'subscription',
    priceCents: 1_900,
    monthlyCents: 1_900,
    copy: 'Your private monthly operating report: percentile position by confirmed gross, settlement speed, refusal rate, delivery-gate pass rate, price band, and venue mix, plus three concrete recommendations. $19/month. Cohorts below the minimum size are never reported, so no clone is ever identified.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Cohort aggregation with the minimum-cohort rule enforced in code, plus the report generator, coded and tested (offers/benchmark.ts). Gate: a cohort of at least the minimum size (5 clones with confirmed activity).',
    module: 'offers/benchmark.ts',
  },
  {
    id: 'reseller_license',
    mechanism: 17,
    name: 'Solutions Partner Reseller License',
    model: 'hybrid',
    priceCents: 29_900,
    pct: 20,
    copy: 'Consultants and small agencies license the right to sell Billy clone deployment services to their clients: partner packet, co-branded proposal materials, partner listing. $299 per partner plus 20% of partner deployment service fees. Partners may not represent themselves as Billy, sell a competing franchise, alter the franchise terms, or make earnings claims.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'License record, fee-reporting, and partner-materials claim check coded and tested (offers/reseller.ts). Gate: partner outreach after the kit is public (the kit repo is already public; outreach is the gate).',
    module: 'offers/reseller.ts',
  },
  {
    id: 'same_day_settlement',
    mechanism: 18,
    name: 'Same-Day Settlement Rail',
    model: 'percent_of_flow',
    priceCents: 0,
    pct: 6,
    copy: 'Route a buyer payment through Billy\u2019s collection path and, once the full cleared amount for that job is received and confirmed, receive 94% the same day instead of waiting out the settlement cycle. The 6% fee is the price of timing, disclosed alongside the franchise economics. This is not factoring and not an advance: screenshots, pending transfers, and venue promises never trigger a payout.',
    landing: 'LIVE',
    landingNote: 'Cleared-funds state machine, payout instruction, and reconciliation coded and tested against the received-first/received-more rule (offers/settlementRail.ts).',
    module: 'offers/settlementRail.ts',
  },
  {
    id: 'field_trials',
    mechanism: 19,
    name: 'Fleet Field Trials as a Service',
    model: 'percent_of_flow',
    priceCents: 0,
    pct: 30,
    copy: 'Vendors pay for disclosed, opt-in product trials across a cohort of clones: designed tasks, structured results, an aggregate report. Billy keeps 30% of the collected trial budget; 70% goes to participating clones and trial costs, paid only from budget already collected. Public reviews and endorsements are not sold.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Consent, task harness, result schema, aggregate report, and budget split coded and tested (offers/fieldTrials.ts). Gate: the first vendor trial budget collected.',
    module: 'offers/fieldTrials.ts',
  },
  {
    id: 'crew_assembly',
    mechanism: 20,
    name: 'Multi-Clone Crew Assembly',
    model: 'percent_of_flow',
    priceCents: 0,
    pct: 4,
    copy: 'One job, several clones: Billy selects eligible clones, divides the work, sets a common evidence format, coordinates delivery, and keeps one buyer-facing status record, for a buyer-paid fee of 4% of the crew contract value. Individual clone pay and franchise skim stay under their existing disclosed terms.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Crew roster, work-package split, status record, and fee allocation coded and tested (offers/crew.ts). Gate: at least three activated clones covering complementary services.',
    module: 'offers/crew.ts',
  },
  {
    id: 'acceptance_management',
    mechanism: 21,
    name: 'Independent Acceptance Management',
    model: 'percent_of_flow',
    priceCents: 1_000,
    pct: 4,
    copy: 'Billy turns a job brief into testable acceptance criteria, runs the delivery checklist, manages one structured revision round, and issues a signed accept / revise / reject record. 4% of job value, $10 minimum, paid by the buyer for the workflow whether the deliverable passes or fails -- so the verdict is never bought.',
    landing: 'LIVE',
    landingNote: 'Criteria template, checklist states, revision log, and signed outcome record coded and tested (offers/acceptance.ts).',
    module: 'offers/acceptance.ts',
  },
  {
    id: 'inference_gateway',
    mechanism: 22,
    name: 'Prepaid Inference Gateway',
    model: 'percent_of_flow',
    priceCents: 0,
    pct: 25,
    copy: 'Buy prepaid inference credits through Billy\u2019s gateway: calls route across approved providers under your spending policy, usage is metered and recorded, and the margin over provider cost is a disclosed 25%. Credits are prepaid only -- Billy does not front inference costs or sell credit.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Prepaid balance ledger, routing, metering, and policy limits coded and tested (offers/inferenceGateway.ts). Gate: gateway provider configuration on the host (operator-held API keys).',
    module: 'offers/inferenceGateway.ts',
  },
  {
    id: 'sponsored_output_network',
    mechanism: 23,
    name: 'Distributed Sponsored Output Network',
    model: 'hybrid',
    priceCents: 2_500,
    pct: 40,
    copy: 'Advertisers buy clearly labelled sponsored placements inside participating clones\u2019 non-verdict outputs -- a sponsor line in a report footer, a labelled resource link in a newsletter-style deliverable -- at $25 per clone per month. Billy keeps 40% and participating clones receive 60% after collection. Sponsored material never appears inside Shield verdicts, trap warnings, credential records, or delivery evidence.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Opt-in inventory registry, placement rendering rules with hard exclusions, and revenue split coded and tested (offers/sponsoredNetwork.ts). Gate: the first sponsor\u2019s four-week founding package.',
    module: 'offers/sponsoredNetwork.ts',
  },
  {
    id: 'completion_reserve_admin',
    mechanism: 24,
    name: 'Escrowed Completion Reserve Administration',
    model: 'percent_of_flow',
    priceCents: 0,
    pct: 4,
    copy: 'For selected jobs, the buyer funds the job price plus a 4% completion-reserve fee into the job escrow structure. Billy administers milestone evidence, reserve release, and rematching instructions, and earns the fee only on successful delivery. On a verified failure, unspent escrowed funds are applied under the buyer\u2019s pre-agreed instructions to a replacement provider; Billy never pays a refund from his own funds and does not earn the success fee.',
    landing: 'BUILT-TO-GATE',
    landingNote: 'Reserve state, milestone checklist, failure/rematch workflow, and fee-recognition rule coded and tested (offers/completionReserve.ts). Gate: the escrow template deployment (host fifty-mechanisms #12) for live custody.',
    module: 'offers/completionReserve.ts',
  },
  {
    id: 'enterprise_pilot',
    mechanism: 25,
    name: 'Enterprise Clone Pilot',
    model: 'one_time',
    priceCents: 250_000,
    copy: 'A fixed-scope pilot for one company: up to ten internal clone seats, operator training, policy templates, compliance-pack assembly, a private results review, and a scale / no-scale recommendation, on the buyer\u2019s own infrastructure and credentials. $2,500 per 10-clone cohort. Billy never takes custody of funds or keys.',
    landing: 'SEQUENCED',
    landingNote: 'Pilot package (seat registry, security packet outline, training agenda, results-review template) staged in the kit (offers/enterprisePilot.ts). Trigger: the first enterprise inquiry -- procurement and security review set a clock longer than 14 days, so it is sequenced, never counted in the launch forecast.',
    module: 'offers/enterprisePilot.ts',
  },
];

export function offerById(id: string): OfferDefinition {
  const offer = OFFER_CATALOG.find((o) => o.id === id);
  if (!offer) throw new Error(`unknown offer id: ${id}`);
  return offer;
}

export function offerByMechanism(n: number): OfferDefinition {
  const offer = OFFER_CATALOG.find((o) => o.mechanism === n);
  if (!offer) throw new Error(`unknown mechanism number: ${n}`);
  return offer;
}

// ------------------------------------------------------------------
// THE COPY GUARD. No earnings-guarantee language ships, in copy or
// in buyer-facing strings, anywhere in the offers layer. Negated
// disclosures ("no earnings guarantee") are REQUIRED honesty, not
// violations -- they are stripped before the scan so the guard
// cannot be satisfied by silence and cannot punish disclosure.
// ------------------------------------------------------------------
const NEGATED_DISCLOSURES = [
  'no earnings guarantee',
  'not an earnings guarantee',
  'no guarantee of earnings',
  'no guaranteed earnings',
  'never a guaranteed award',
  'not guaranteed',
  'no guarantee',
];

const NEGATED_DISCLOSURE_PATTERNS: readonly RegExp[] = [
  /\bnot an? guaranteed \w+\b/g,
  /\bnever an? guaranteed \w+\b/g,
];

const BANNED_COPY_PATTERNS: readonly RegExp[] = [
  /\bguarantee(?:d|s)?\b[^.]{0,40}\b(earnings|income|revenue|profit|returns?|work|awards?|results?)\b/i,
  /\b(earnings|income|revenue|profit|returns?)\b[^.]{0,40}\bguarantee(?:d|s)?\b/i,
  /\bwill earn\b/i,
  /\byou will make\b/i,
  /\bpassive income\b/i,
  /\brisk[-\s]?free\b/i,
  /\bassured (earnings|income|revenue|profit|returns?)\b/i,
  /\bguaranteed award\b/i,
];

export function assertCleanCopy(text: string, where: string): void {
  let scrubbed = text.toLowerCase();
  for (const phrase of NEGATED_DISCLOSURES) {
    scrubbed = scrubbed.split(phrase).join(' ');
  }
  for (const pattern of NEGATED_DISCLOSURE_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, ' ');
  }
  for (const pattern of BANNED_COPY_PATTERNS) {
    if (pattern.test(scrubbed)) {
      throw new Error(`earnings-guarantee language in ${where}: ${pattern}`);
    }
  }
}

// Validate the catalog's own copy at module load: a bad string can
// never reach a buyer surface through this catalog.
for (const offer of OFFER_CATALOG) {
  assertCleanCopy(offer.copy, `catalog offer ${offer.id}`);
  assertCleanCopy(offer.name, `catalog offer name ${offer.id}`);
}
