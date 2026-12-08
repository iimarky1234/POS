const RETAIL_BARCODE_LENGTHS = new Set([8, 12, 13, 14]);

/**
 * Validates standard GS1 retail barcode check digits (EAN-8, UPC-A, EAN-13, GTIN-14).
 */
export function hasValidGs1CheckDigit(code: string): boolean {
  if (!/^\d+$/.test(code) || !RETAIL_BARCODE_LENGTHS.has(code.length)) {
    return false;
  }

  let sum = 0;
  let weightThree = true;
  for (let i = code.length - 2; i >= 0; i--) {
    sum += Number(code[i]) * (weightThree ? 3 : 1);
    weightThree = !weightThree;
  }

  const expected = (10 - (sum % 10)) % 10;
  return expected === Number(code[code.length - 1]);
}

export function isValidRetailBarcode(raw: string): boolean {
  return hasValidGs1CheckDigit(raw.trim());
}

/**
 * Returns debounce delay (ms) before auto-submitting a valid barcode so longer
 * scans (e.g. 13/14-digit codes) do not fire prematurely at 8 or 12 digits.
 */
export function getBarcodeAutoSubmitDelayMs(raw: string): number {
  const len = raw.trim().length;
  if (len === 14) return 120;
  if (len === 13) return 180;
  if (len === 8 || len === 12) return 320;
  return 250;
}
