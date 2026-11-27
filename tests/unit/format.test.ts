import { describe, expect, it } from 'vitest';
import { titleCase } from '../../src/domain/format.ts';

describe('titleCase', () => {
  it('capitalizes each part of a joint ticket written with a slash', () => {
    expect(titleCase('Alpha/Beta-Gamma')).toBe('Alpha/Beta-Gamma');
    expect(titleCase('ALPHA / BETA')).toBe('Alpha / Beta');
  });

  it('still capitalizes after spaces, hyphens, apostrophes and periods', () => {
    expect(titleCase("MARY O'NEAL-SMITH J.R. DOE")).toBe("Mary O'Neal-Smith J.R. Doe");
  });
});
