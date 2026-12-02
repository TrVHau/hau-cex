import { Decimal } from 'decimal.js';

export function decimalsFromStep(step: Decimal): number {
  return step.decimalPlaces();
}

export function quantizeToStep(
  value: Decimal,
  step: Decimal,
  mode: 'floor' | 'ceil' | 'round' = 'round',
): Decimal {
  if (step.lte(0)) return value;
  const rounding =
    mode === 'floor'
      ? Decimal.ROUND_DOWN
      : mode === 'ceil'
        ? Decimal.ROUND_UP
        : Decimal.ROUND_HALF_UP;
  return value.toNearest(step, rounding);
}

export function formatStepValue(value: Decimal, step: Decimal): string {
  return quantizeToStep(value, step, 'round').toFixed(step.decimalPlaces());
}
