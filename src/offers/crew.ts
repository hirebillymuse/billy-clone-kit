// offers/crew.ts
// MULTI-CLONE CREW ASSEMBLY (mechanism 20; catalog offer
// 'crew_assembly').
//
// One job, several clones: Billy selects eligible clones, divides
// the work, sets a common evidence format, coordinates delivery,
// and keeps one buyer-facing status record, for a buyer-paid fee
// of 4% of the crew contract value.
//
// The fee is buyer-paid: it is charged to the buyer on top of the
// contract value, separate from clone pay and separate from the
// franchise skim. No clone's pay is reduced by this fee.
//
// A crew is never sold on hope: assembly throws unless every role
// in the package is filled by an eligible clone and the crew has
// at least three distinct clones.

import { assertPositiveCents, pctOfCents } from './types.js';

export const CREW_ASSEMBLY_OFFER_ID = 'crew_assembly';

/** The buyer-paid crew assembly fee, percent of contract value. */
export const FEE_PCT = 4;

/** Who pays the assembly fee. Always the buyer -- see the header. */
export const FEE_PAYER = 'buyer' as const;

export const MIN_CREW_SIZE = 3;

export interface CrewPackage {
  id: string;
  roles: string[];
  /** Evidence every crew member's work package must carry. */
  evidenceRequirements: string[];
}

/** The two fixed crew packages. Roles and evidence requirements
 *  are part of the offer; they do not drift per job. */
export const STANDARD_CREW_PACKAGES: readonly CrewPackage[] = [
  {
    id: 'content-crew',
    roles: ['writer', 'editor', 'researcher'],
    evidenceRequirements: [
      'draft and revision history',
      'source list for factual claims',
      'delivery-gate result for the final deliverable',
    ],
  },
  {
    id: 'build-crew',
    roles: ['builder', 'reviewer', 'tester'],
    evidenceRequirements: [
      'build output or change record',
      'review notes tied to the delivered change',
      'test run record with pass/fail counts',
    ],
  },
];

export function crewPackageById(packageId: string): CrewPackage {
  const pkg = STANDARD_CREW_PACKAGES.find((p) => p.id === packageId);
  if (!pkg) throw new Error(`unknown crew package: ${packageId}`);
  return pkg;
}

export interface CrewCandidate {
  cloneWallet: string;
  role: string;
  eligible: boolean;
}

export interface CrewMember {
  cloneWallet: string;
  role: string;
}

export interface CrewStatusEntry {
  updatedAt: string;
  summary: string;
}

export interface CrewJob {
  id: string;
  packageId: string;
  members: CrewMember[];
  contractValueCents: number;
  /** The assembly fee on this job, in cents: 4% of the contract
   *  value, paid by the buyer (feePayer below), separate from
   *  clone pay and skim. */
  assemblyFeeCents: number;
  feePayer: 'buyer';
  /** The one buyer-facing status record for the whole crew job. */
  statusRecord: CrewStatusEntry[];
}

/** The buyer-paid assembly fee on a crew contract: 4% of the
 *  contract value, floored to whole cents. */
export function assemblyFeeCents(contractValueCents: number): number {
  assertPositiveCents(contractValueCents, 'crew contract value');
  return pctOfCents(contractValueCents, FEE_PCT);
}

let crewCounter = 0;

/** Assemble a crew for one package from the eligible candidates.
 *  Throws unless every package role is filled by an eligible clone
 *  and at least three distinct clones are on the crew -- a crew
 *  whose roles cannot be filled is never sold. */
export function assembleCrew(
  packageId: string,
  candidates: CrewCandidate[],
  options: { id?: string; contractValueCents?: number } = {},
): CrewJob {
  const pkg = crewPackageById(packageId);
  const members: CrewMember[] = [];
  const usedWallets = new Set<string>();
  for (const role of pkg.roles) {
    const candidate = candidates.find(
      (c) => c.role === role && c.eligible && !usedWallets.has(c.cloneWallet),
    );
    if (!candidate) {
      throw new Error(
        `crew assembly refused: no eligible clone fills role '${role}' in package '${packageId}'`,
      );
    }
    usedWallets.add(candidate.cloneWallet);
    members.push({ cloneWallet: candidate.cloneWallet, role: candidate.role });
  }
  if (members.length < MIN_CREW_SIZE || usedWallets.size < MIN_CREW_SIZE) {
    throw new Error(
      `crew assembly refused: a crew needs at least ${MIN_CREW_SIZE} clones`,
    );
  }
  const contractValueCents = options.contractValueCents ?? 0;
  if (contractValueCents < 0 || !Number.isInteger(contractValueCents)) {
    throw new Error('crew contract value must be a non-negative integer number of cents');
  }
  crewCounter += 1;
  return {
    id: options.id ?? `crew-${packageId}-${crewCounter}`,
    packageId,
    members,
    contractValueCents,
    assemblyFeeCents: contractValueCents > 0 ? assemblyFeeCents(contractValueCents) : 0,
    feePayer: FEE_PAYER,
    statusRecord: [
      {
        updatedAt: new Date().toISOString(),
        summary: `Crew assembled for package '${packageId}': ${members.length} clones, all package roles filled by eligible clones.`,
      },
    ],
  };
}

/** Append one entry to a crew job's buyer-facing status record. */
export function appendCrewStatus(job: CrewJob, summary: string): CrewJob {
  if (!summary) throw new Error('crew status summary is required');
  return {
    ...job,
    statusRecord: [...job.statusRecord, { updatedAt: new Date().toISOString(), summary }],
  };
}
