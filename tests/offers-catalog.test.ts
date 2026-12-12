// tests/offers-catalog.test.ts
// The offers catalog is the code face of the monetization-25 plan;
// beacons/registry.json is the single registry source the beacon
// pack is generated from. This suite fails if the two ever drift
// on a price, if an offer loses its registry product, or if any
// catalog copy picks up earnings-guarantee language.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  OFFER_CATALOG,
  assertCleanCopy,
  offerById,
  offerByMechanism,
} from '../src/offers/catalog.js';

const here = dirname(fileURLToPath(import.meta.url));
const registry = JSON.parse(
  readFileSync(join(here, '..', 'beacons', 'registry.json'), 'utf8'),
) as {
  products: { id: string; price_usd: number; notes?: string }[];
};
const productById = new Map(registry.products.map((p) => [p.id, p]));

describe('offers catalog shape', () => {
  it('carries exactly 25 offers, mechanisms 1..25, each once', () => {
    expect(OFFER_CATALOG).toHaveLength(25);
    const mechanisms = OFFER_CATALOG.map((o) => o.mechanism).sort((a, b) => a - b);
    expect(mechanisms).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(new Set(OFFER_CATALOG.map((o) => o.id)).size).toBe(25);
  });

  it('resolves offers by id and by mechanism', () => {
    expect(offerById('launch_sprint').mechanism).toBe(1);
    expect(offerByMechanism(25).id).toBe('enterprise_pilot');
    expect(() => offerById('nope')).toThrow();
  });

  it('only the Enterprise Pilot is SEQUENCED', () => {
    const sequenced = OFFER_CATALOG.filter((o) => o.landing === 'SEQUENCED');
    expect(sequenced.map((o) => o.id)).toEqual(['enterprise_pilot']);
  });
});

describe('catalog <-> registry price sync (single source rule)', () => {
  it('every offer has a registry product at the same price', () => {
    for (const offer of OFFER_CATALOG) {
      const product = productById.get(offer.id);
      expect(product, `registry product for ${offer.id}`).toBeDefined();
      expect(
        Math.round(product!.price_usd * 100),
        `price drift on ${offer.id}`,
      ).toBe(offer.priceCents);
      expect(product!.notes ?? '').toContain(`monetization #${offer.mechanism}`);
    }
  });
});

describe('catalog copy guard', () => {
  it('every offer name and copy line is clean', () => {
    for (const offer of OFFER_CATALOG) {
      expect(() => assertCleanCopy(offer.copy, offer.id)).not.toThrow();
      expect(() => assertCleanCopy(offer.name, offer.id)).not.toThrow();
    }
  });

  it('the guard actually bites on guarantee language', () => {
    expect(() => assertCleanCopy('We guarantee earnings of $500 a week', 't')).toThrow();
    expect(() => assertCleanCopy('Guaranteed income, risk-free', 't')).toThrow();
    expect(() => assertCleanCopy('You will earn passive income', 't')).toThrow();
  });

  it('the guard permits honest negated disclosures', () => {
    expect(() => assertCleanCopy('No earnings guarantee -- this is work, delivered in full.', 't')).not.toThrow();
    expect(() => assertCleanCopy('It sells speed, not a guaranteed award.', 't')).not.toThrow();
  });
});
