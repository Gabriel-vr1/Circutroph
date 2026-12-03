import { ENGINE_NAME, ENGINE_SCOPE, scopeLine } from '../src/engine/meta';

describe('engine metadata', () => {
  it('declares a combinational-only MVP scope', () => {
    expect(ENGINE_SCOPE.combinational).toBe(true);
    expect(ENGINE_SCOPE.sequential).toBe(false);
    expect(ENGINE_SCOPE.analogue).toBe(false);
  });

  it('reports an active scope line', () => {
    expect(scopeLine()).toBe('Combinational logic recovery — active');
    expect(ENGINE_NAME).toBe('circutroph-engine');
  });
});
