import { officialPrices } from '../lib/prices.mjs';

export function GET() {
  return officialPrices();
}
