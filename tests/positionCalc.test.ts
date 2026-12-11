import { describe, expect, it } from 'vitest';
import { contractsForRisk } from '../components/insights/EdgeWidgets2';

describe('contractsForRisk', () => {
  it('zaokrouhluje dolů, nikdy nepřekročí riziko', () => {
    expect(contractsForRisk(200, 20, 2)).toBe(5);
    expect(contractsForRisk(199, 20, 2)).toBe(4);
    expect(contractsForRisk(300, 7, 5)).toBe(8);
  });
  it('neplatné vstupy = 0', () => {
    expect(contractsForRisk(0, 20, 2)).toBe(0);
    expect(contractsForRisk(200, 0, 2)).toBe(0);
    expect(contractsForRisk(NaN, 20, 2)).toBe(0);
  });
});
